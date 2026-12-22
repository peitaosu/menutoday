import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { and, desc, eq, gte, inArray, isNull, lte, or } from "drizzle-orm";
import { ulid } from "ulid";
import { mealLogs, familyMembers, recipeIngredients, recipes, users } from "@menu-today/db";
import {
  ADULT_SODIUM_LIMIT_MG,
  ApiErrorSchema,
  estimateRecipeNutrition,
  MealLogCreateBatchInputSchema,
  MealLogListQuerySchema,
  MealLogSchema,
  MealLogUpdateInputSchema,
  PAGODA_ADULT_BASELINES,
  ReviewQuerySchema,
  ReviewResponseSchema,
  scaleNutritionSnapshot,
  type DishRole,
  type MealLog,
  type NutritionSnapshot,
  type PagodaGroup
} from "@menu-today/domain";
import {
  checkIdempotencyReplay,
  computePayloadFingerprint,
  loadNutritionContext,
  loadRecipeDetail,
  loadSettingsRow,
  requireFamilyMember,
  sendApiError,
  storeIdempotencyResult,
  type AppRuntime
} from "../context.js";

function toMealLogDto(
  row: typeof mealLogs.$inferSelect,
  memberName?: string | null
): MealLog {
  return {
    id: row.id,
    request_id: row.requestId,
    member_id: row.memberId,
    member_name: memberName ?? null,
    name: row.name,
    recipe_id: row.recipeId,
    date: row.date,
    meal: row.meal as MealLog["meal"],
    servings_eaten: row.servingsEaten,
    rating: row.rating,
    note: row.note,
    nutrition_snapshot: row.nutritionSnapshot
      ? (JSON.parse(row.nutritionSnapshot) as NutritionSnapshot)
      : null,
    created_at: row.createdAt,
    updated_at: row.updatedAt
  };
}

function getTodayInTimezone(tz: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === "year")?.value ?? "2026";
  const m = parts.find((p) => p.type === "month")?.value ?? "01";
  const d = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${y}-${m}-${d}`;
}

export async function registerLogRoutes(
  app: FastifyInstance,
  runtime: AppRuntime
): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    "/api/logs",
    {
      schema: {
        tags: ["logs"],
        querystring: MealLogListQuerySchema,
        response: {
          200: z.object({ items: z.array(MealLogSchema) }),
          401: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const ctx = await requireFamilyMember(runtime.auth, runtime.db, req, reply);
      if (!ctx) return;

      const conditions = [inArray(mealLogs.ownerUserId, ctx.visibleUserIds)];
      if (req.query.from) conditions.push(gte(mealLogs.date, req.query.from));
      if (req.query.to) conditions.push(lte(mealLogs.date, req.query.to));
      if (req.query.meal) conditions.push(eq(mealLogs.meal, req.query.meal));
      if (req.query.member_id) conditions.push(eq(mealLogs.memberId, req.query.member_id));
      if (req.query.recipe_id) conditions.push(eq(mealLogs.recipeId, req.query.recipe_id));

      const rows = runtime.db
        .select()
        .from(mealLogs)
        .where(and(...conditions))
        .orderBy(desc(mealLogs.date), desc(mealLogs.createdAt))
        .all();

      const userRows = runtime.db
        .select({ id: users.id, name: users.name })
        .from(familyMembers)
        .innerJoin(users, eq(users.id, familyMembers.userId))
        .where(eq(familyMembers.familyId, ctx.familyId))
        .all();
      const userMap = new Map(userRows.map((u) => [u.id, u.name]));

      return {
        items: rows.map((row) =>
          toMealLogDto(row, row.memberId ? userMap.get(row.memberId) : null)
        )
      };
    }
  );

  r.post(
    "/api/logs",
    {
      schema: {
        tags: ["logs"],
        body: MealLogCreateBatchInputSchema,
        response: {
          200: z.object({ items: z.array(MealLogSchema) }),
          401: ApiErrorSchema,
          409: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const ctx = await requireFamilyMember(runtime.auth, runtime.db, req, reply);
      if (!ctx) return;

      const fingerprint = computePayloadFingerprint(req.body);
      const replay = checkIdempotencyReplay(
        runtime.sqlite,
        req.body.request_id,
        "meal_log",
        fingerprint
      );
      if (replay.status === "conflict") {
        return sendApiError(
          reply,
          409,
          "IDEMPOTENCY_CONFLICT",
          "request_id was already used with a different payload."
        );
      }
      if (replay.status === "replay") {
        return replay.body as { items: MealLog[] };
      }

      if (req.body.member_id) {
        const memberInFamily = runtime.db
          .select({ userId: familyMembers.userId })
          .from(familyMembers)
          .where(
            and(
              eq(familyMembers.familyId, ctx.familyId),
              eq(familyMembers.userId, req.body.member_id)
            )
          )
          .get();
        if (!memberInFamily) {
          return sendApiError(
            reply,
            404,
            "NOT_FOUND",
            "Member is not part of this family."
          );
        }
      }

      const nutCtx = loadNutritionContext(runtime.db);
      const now = new Date().toISOString();
      const memberId = req.body.member_id ?? ctx.member.id;
      const created: MealLog[] = [];

      runtime.sqlite.transaction(() => {
        storeIdempotencyResult(
          runtime.sqlite,
          req.body.request_id,
          "meal_log",
          fingerprint,
          { items: [] }
        );

        for (const item of req.body.items) {
          let snapshot: NutritionSnapshot | null = null;
          if (item.recipe_id) {
            const detail = loadRecipeDetail(runtime.db, item.recipe_id, nutCtx, ctx.visibleUserIds);
            if (detail) {
              const est = estimateRecipeNutrition(
                detail.ingredients,
                detail.servings,
                item.servings_eaten,
                nutCtx
              );
              const mult = item.servings_eaten;
              snapshot = {
                complete: est.complete,
                label: est.label,
                coverage_ratio: est.coverage_ratio,
                servings_basis: item.servings_eaten,
                kcal: est.kcal !== null ? Math.round(est.kcal * mult * 10) / 10 : null,
                protein_g:
                  est.protein_g !== null
                    ? Math.round(est.protein_g * mult * 10) / 10
                    : null,
                carbs_g:
                  est.carbs_g !== null
                    ? Math.round(est.carbs_g * mult * 10) / 10
                    : null,
                fat_g:
                  est.fat_g !== null
                    ? Math.round(est.fat_g * mult * 10) / 10
                    : null,
                sodium_mg:
                  est.sodium_mg !== null
                    ? Math.round(est.sodium_mg * mult * 10) / 10
                    : null,
                missing_ingredients: est.missing_ingredients,
                sources: est.sources
              };
            }
          }

          const id = ulid();
          const record = {
            id,
            ownerUserId: memberId,
            requestId: req.body.request_id,
            memberId,
            name: item.name,
            recipeId: item.recipe_id ?? null,
            date: req.body.date,
            meal: req.body.meal,
            servingsEaten: item.servings_eaten,
            rating: item.rating ?? null,
            note: item.note ?? null,
            nutritionSnapshot: snapshot ? JSON.stringify(snapshot) : null,
            createdAt: now,
            updatedAt: now
          };

          runtime.db.insert(mealLogs).values(record).run();
          created.push(toMealLogDto(record, ctx.member.name));
        }

        runtime.sqlite
          .prepare("UPDATE log_batches SET response_body = ? WHERE request_id = ?")
          .run(JSON.stringify({ items: created }), req.body.request_id);
      })();

      return { items: created };
    }
  );

  r.get(
    "/api/logs/:id",
    {
      schema: {
        tags: ["logs"],
        params: z.object({ id: z.string().min(1) }),
        response: {
          200: MealLogSchema,
          401: ApiErrorSchema,
          404: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const ctx = await requireFamilyMember(runtime.auth, runtime.db, req, reply);
      if (!ctx) return;

      const row = runtime.db
        .select()
        .from(mealLogs)
        .where(and(eq(mealLogs.id, req.params.id), inArray(mealLogs.ownerUserId, ctx.visibleUserIds)))
        .get();
      if (!row) {
        return sendApiError(reply, 404, "NOT_FOUND", "Meal log not found.");
      }
      return toMealLogDto(row);
    }
  );

  r.put(
    "/api/logs/:id",
    {
      schema: {
        tags: ["logs"],
        params: z.object({ id: z.string().min(1) }),
        body: MealLogUpdateInputSchema,
        response: {
          200: MealLogSchema,
          401: ApiErrorSchema,
          404: ApiErrorSchema,
          409: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const ctx = await requireFamilyMember(runtime.auth, runtime.db, req, reply);
      if (!ctx) return;

      const now = new Date().toISOString();
      const txn = runtime.sqlite.transaction((): "not_found" | "conflict" | "ok" => {
        const existing = runtime.db
          .select()
          .from(mealLogs)
          .where(and(eq(mealLogs.id, req.params.id), inArray(mealLogs.ownerUserId, ctx.visibleUserIds)))
          .get();

        if (!existing) {
          return "not_found";
        }
        if (existing.updatedAt !== req.body.updated_at) {
          return "conflict";
        }

        const nextServings = req.body.servings_eaten ?? existing.servingsEaten;
        let nextSnapshotStr = existing.nutritionSnapshot;
        if (
          existing.nutritionSnapshot &&
          req.body.servings_eaten !== undefined &&
          req.body.servings_eaten !== existing.servingsEaten
        ) {
          const parsed = JSON.parse(existing.nutritionSnapshot) as NutritionSnapshot;
          nextSnapshotStr = JSON.stringify(
            scaleNutritionSnapshot(parsed, nextServings)
          );
        }

        runtime.db
          .update(mealLogs)
          .set({
            date: req.body.date ?? existing.date,
            meal: req.body.meal ?? existing.meal,
            servingsEaten: nextServings,
            rating:
              req.body.rating !== undefined ? req.body.rating : existing.rating,
            note: req.body.note !== undefined ? req.body.note : existing.note,
            nutritionSnapshot: nextSnapshotStr,
            updatedAt: now
          })
          .where(eq(mealLogs.id, existing.id))
          .run();
        return "ok";
      });

      const outcome = txn.immediate();

      if (outcome === "not_found") {
        return sendApiError(reply, 404, "NOT_FOUND", "Meal log not found.");
      }
      if (outcome === "conflict") {
        const latest = runtime.db
          .select()
          .from(mealLogs)
          .where(and(eq(mealLogs.id, req.params.id), inArray(mealLogs.ownerUserId, ctx.visibleUserIds)))
          .get();
        return sendApiError(
          reply,
          409,
          "VERSION_CONFLICT",
          "Meal log was modified by another family member.",
          { field: "updated_at", current: latest ? toMealLogDto(latest) : null }
        );
      }

      const updated = runtime.db
        .select()
        .from(mealLogs)
        .where(and(eq(mealLogs.id, req.params.id), inArray(mealLogs.ownerUserId, ctx.visibleUserIds)))
        .get()!;
      return toMealLogDto(updated);
    }
  );

  r.delete(
    "/api/logs/:id",
    {
      schema: {
        tags: ["logs"],
        params: z.object({ id: z.string().min(1) }),
        response: {
          204: z.null(),
          401: ApiErrorSchema,
          404: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const ctx = await requireFamilyMember(runtime.auth, runtime.db, req, reply);
      if (!ctx) return;

      const existing = runtime.db
        .select({ id: mealLogs.id })
        .from(mealLogs)
        .where(and(eq(mealLogs.id, req.params.id), inArray(mealLogs.ownerUserId, ctx.visibleUserIds)))
        .get();
      if (!existing) {
        return sendApiError(reply, 404, "NOT_FOUND", "Meal log not found.");
      }

      runtime.db.delete(mealLogs).where(eq(mealLogs.id, req.params.id)).run();
      return reply.status(204).send(null);
    }
  );

  r.get(
    "/api/review",
    {
      schema: {
        tags: ["logs"],
        querystring: ReviewQuerySchema,
        response: {
          200: ReviewResponseSchema,
          401: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const ctx = await requireFamilyMember(runtime.auth, runtime.db, req, reply);
      if (!ctx) return;

      const { settings } = loadSettingsRow(runtime.db, ctx.familyId);
      const endDate = req.query.end_date ?? getTodayInTimezone(settings.timezone);
      const days = req.query.days;
      const endMs = new Date(`${endDate}T00:00:00.000Z`).getTime();
      const startDate = new Date(endMs - (days - 1) * 86400000)
        .toISOString()
        .slice(0, 10);

      const logs = runtime.db
        .select()
        .from(mealLogs)
        .where(
          and(
            inArray(mealLogs.ownerUserId, ctx.visibleUserIds),
            gte(mealLogs.date, startDate),
            lte(mealLogs.date, endDate)
          )
        )
        .all();

      const nutCtx = loadNutritionContext(runtime.db);
      const recipeRows = runtime.db
        .select()
        .from(recipes)
        .where(
          or(
            isNull(recipes.ownerUserId),
            inArray(recipes.ownerUserId, ctx.visibleUserIds)
          )
        )
        .all();
      const recipeMap = new Map(recipeRows.map((rec) => [rec.id, rec]));
      const ingRows = runtime.db.select().from(recipeIngredients).all();
      const ingsByRecipe = new Map<string, typeof ingRows>();
      for (const ing of ingRows) {
        const list = ingsByRecipe.get(ing.recipeId) ?? [];
        list.push(ing);
        ingsByRecipe.set(ing.recipeId, list);
      }

      const sodiumLimit = Math.round(
        ADULT_SODIUM_LIMIT_MG * settings.adult_equivalent_factor
      );

      const dayBuckets = new Map<
        string,
        {
          kcal: number;
          hasKcal: boolean;
          protein: number;
          hasProtein: boolean;
          carbs: number;
          hasCarbs: boolean;
          fat: number;
          hasFat: boolean;
          sodium: number;
          hasSodium: boolean;
          logsCount: number;
          uncostedCount: number;
          ratingSum: number;
          ratedCount: number;
        }
      >();

      for (let i = 0; i < days; i++) {
        const d = new Date(endMs - (days - 1 - i) * 86400000)
          .toISOString()
          .slice(0, 10);
        dayBuckets.set(d, {
          kcal: 0,
          hasKcal: false,
          protein: 0,
          hasProtein: false,
          carbs: 0,
          hasCarbs: false,
          fat: 0,
          hasFat: false,
          sodium: 0,
          hasSodium: false,
          logsCount: 0,
          uncostedCount: 0,
          ratingSum: 0,
          ratedCount: 0
        });
      }

      const dishRoleCounts: Record<DishRole, number> = {
        meat: 0,
        vegetable: 0,
        mixed: 0,
        soup: 0,
        staple: 0,
        cold_dish: 0,
        dessert: 0,
        drink: 0,
        condiment: 0
      };

      const groupTotals: Record<PagodaGroup, number> = {
        grain_tuber: 0,
        vegetable: 0,
        dark_vegetable: 0,
        fruit: 0,
        animal_protein: 0,
        dairy: 0,
        soy_nut: 0,
        cooking_oil: 0,
        condiment_salt: 0,
        other: 0
      };

      const dishStats = new Map<
        string,
        { name: string; recipe_id: string | null; count: number; ratingSum: number; ratedCount: number }
      >();
      let uncostedLogsCount = 0;

      for (const log of logs) {
        const bucket = dayBuckets.get(log.date);
        if (bucket) {
          bucket.logsCount += 1;
          if (log.rating !== null) {
            bucket.ratingSum += log.rating;
            bucket.ratedCount += 1;
          }
          if (!log.nutritionSnapshot) {
            bucket.uncostedCount += 1;
            uncostedLogsCount += 1;
          } else {
            const snap = JSON.parse(log.nutritionSnapshot) as NutritionSnapshot;
            if (snap.kcal !== null) {
              bucket.kcal += snap.kcal;
              bucket.hasKcal = true;
            }
            if (snap.protein_g !== null) {
              bucket.protein += snap.protein_g;
              bucket.hasProtein = true;
            }
            if (snap.carbs_g !== null) {
              bucket.carbs += snap.carbs_g;
              bucket.hasCarbs = true;
            }
            if (snap.fat_g !== null) {
              bucket.fat += snap.fat_g;
              bucket.hasFat = true;
            }
            if (snap.sodium_mg !== null) {
              bucket.sodium += snap.sodium_mg;
              bucket.hasSodium = true;
            }
          }
        }

        const key = log.recipeId ?? `name:${log.name}`;
        const prev = dishStats.get(key) ?? {
          name: log.name,
          recipe_id: log.recipeId,
          count: 0,
          ratingSum: 0,
          ratedCount: 0
        };
        prev.count += 1;
        if (log.rating !== null) {
          prev.ratingSum += log.rating;
          prev.ratedCount += 1;
        }
        dishStats.set(key, prev);

        if (log.recipeId) {
          const rec = recipeMap.get(log.recipeId);
          if (rec) {
            const role = rec.dishRole as DishRole;
            dishRoleCounts[role] = (dishRoleCounts[role] ?? 0) + 1;
            const scale = rec.servings > 0 ? log.servingsEaten / rec.servings : 1;
            for (const ing of ingsByRecipe.get(rec.id) ?? []) {
              if (ing.foodId && ing.grams) {
                const food = nutCtx.foodsById.get(ing.foodId);
                if (food) {
                  groupTotals[food.pagoda_group] += ing.grams * scale;
                }
              }
            }
          }
        }
      }

      const dailyTotals = Array.from(dayBuckets.entries()).map(([date, b]) => ({
        date,
        kcal: b.hasKcal ? Math.round(b.kcal) : null,
        protein_g: b.hasProtein ? Math.round(b.protein * 10) / 10 : null,
        carbs_g: b.hasCarbs ? Math.round(b.carbs * 10) / 10 : null,
        fat_g: b.hasFat ? Math.round(b.fat * 10) / 10 : null,
        sodium_mg: b.hasSodium ? Math.round(b.sodium) : null,
        kcal_target: settings.kcal_target,
        sodium_limit_mg: sodiumLimit,
        logs_count: b.logsCount,
        uncosted_count: b.uncostedCount
      }));

      const ratingTrend = Array.from(dayBuckets.entries())
        .filter(([, b]) => b.ratedCount > 0)
        .map(([date, b]) => ({
          date,
          avg_rating: Math.round((b.ratingSum / b.ratedCount) * 10) / 10,
          rated_count: b.ratedCount
        }));

      const trackedGroups: Array<Exclude<PagodaGroup, "dark_vegetable" | "other">> = [
        "grain_tuber",
        "vegetable",
        "fruit",
        "animal_protein",
        "dairy",
        "soy_nut",
        "cooking_oil",
        "condiment_salt"
      ];

      const pagodaCoverage = trackedGroups.map((pg) => {
        const base = PAGODA_ADULT_BASELINES[pg];
        const total =
          pg === "vegetable"
            ? groupTotals.vegetable + groupTotals.dark_vegetable
            : groupTotals[pg];
        const avgDaily = Math.round((total / days) * 10) / 10;
        const minG =
          base.minG !== null
            ? Math.round(base.minG * settings.adult_equivalent_factor)
            : null;
        const maxG =
          base.maxG !== null
            ? Math.round(base.maxG * settings.adult_equivalent_factor)
            : null;
        let status: "low" | "met" | "high" = "met";
        if (minG !== null && avgDaily < minG) status = "low";
        else if (maxG !== null && avgDaily > maxG) status = "high";
        return {
          pagoda_group: pg,
          avg_daily_g: avgDaily,
          target_min_g: minG,
          target_max_g: maxG,
          status
        };
      });

      const topDishes = Array.from(dishStats.values())
        .sort((a, b) => b.count - a.count)
        .slice(0, 10)
        .map((d) => ({
          name: d.name,
          recipe_id: d.recipe_id,
          count: d.count,
          avg_rating:
            d.ratedCount > 0
              ? Math.round((d.ratingSum / d.ratedCount) * 10) / 10
              : null
        }));

      return {
        start_date: startDate,
        end_date: endDate,
        daily_totals: dailyTotals,
        pagoda_coverage: pagodaCoverage,
        dish_role_counts: dishRoleCounts,
        unique_dishes_count: dishStats.size,
        uncosted_logs_count: uncostedLogsCount,
        top_dishes: topDishes,
        rating_trend: ratingTrend
      };
    }
  );
}
