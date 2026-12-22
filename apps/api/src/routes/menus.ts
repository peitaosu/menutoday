import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { and, eq, inArray } from "drizzle-orm";
import { ulid } from "ulid";
import {
  mealPlans,
  memories,
  menus,
  menuVersions,
  pantry,
  shoppingChecks
} from "@menu-today/db";
import {
  ApiErrorSchema,
  applyHardFilters,
  fetchOpenMeteoTemperature,
  getSeasonForDate,
  LocalDateSchema,
  MenuDetailSchema,
  MenuGenerateInputSchema,
  MenuGenerateResponseSchema,
  MenuGetResponseSchema,
  MenuPinInputSchema,
  MenuSwapInputSchema,
  MenuUpdateInputSchema,
  runAiMenuComposition,
  runAiSwapPick,
  ShoppingChecksSyncInputSchema,
  ShoppingChecksSyncResponseSchema,
  ShoppingListResponseSchema,
  shouldApplyShoppingCheck,
  type AiMenuPick,
  type MealSlot
} from "@menu-today/domain";
import {
  buildMenuVersionSnapshot,
  loadMenuDetailByDate,
  loadNutritionContext,
  loadRecentRecipeIds,
  loadRecommendationCandidates,
  loadRecipeSummaryMap,
  loadSettingsRow,
  loadShoppingForDate,
  requireFamilyMember,
  sendApiError,
  type AppRuntime
} from "../context.js";
import { readLlmConfig } from "../llm.js";

const ALL_SLOTS: MealSlot[] = ["breakfast", "lunch", "dinner"];

function aiReason(label: string) {
  return { code: "ai" as const, points: 0, label };
}

export async function registerMenuRoutes(
  app: FastifyInstance,
  runtime: AppRuntime
): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    "/api/menu/:date",
    {
      schema: {
        tags: ["menu"],
        params: z.object({ date: LocalDateSchema }),
        response: {
          200: MenuGetResponseSchema,
          401: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const ctx = await requireFamilyMember(runtime.auth, runtime.db, req, reply);
      if (!ctx) return;

      const { settings } = loadSettingsRow(runtime.db, ctx.familyId);
      const menu = loadMenuDetailByDate(runtime.db, req.params.date, settings, ctx.familyId, ctx.visibleUserIds);

      return {
        menu,
        active_constraints: {
          exclusions: settings.exclusions,
          allergens: settings.allergens,
          max_cook_minutes: settings.max_cook_minutes,
          avoid_days: settings.avoid_days
        }
      };
    }
  );

  r.post(
    "/api/menu/:date/generate",
    {
      schema: {
        tags: ["menu"],
        params: z.object({ date: LocalDateSchema }),
        body: MenuGenerateInputSchema,
        response: {
          200: MenuGenerateResponseSchema,
          401: ApiErrorSchema,
          409: ApiErrorSchema,
          502: ApiErrorSchema,
          503: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const ctx = await requireFamilyMember(runtime.auth, runtime.db, req, reply);
      if (!ctx) return;

      const llmConfig = readLlmConfig();
      if (!llmConfig) {
        return sendApiError(
          reply,
          503,
          "LLM_NOT_CONFIGURED",
          "AI 菜单生成未开启，需要管理员完成 LLM 配置后才能使用。"
        );
      }

      const { settings } = loadSettingsRow(runtime.db, ctx.familyId);
      const nutCtx = loadNutritionContext(runtime.db);
      const candidates = loadRecommendationCandidates(runtime.db, nutCtx, ctx.visibleUserIds);
      const recentIds = loadRecentRecipeIds(
        runtime.sqlite,
        req.params.date,
        settings.avoid_days,
        ctx.familyId,
        ctx.visibleUserIds
      );
      const pantryRows = runtime.db
        .select()
        .from(pantry)
        .where(inArray(pantry.ownerUserId, ctx.visibleUserIds))
        .all();
      const pantryFoodIds = new Set(
        pantryRows.map((p) => p.foodId).filter((id): id is string => id !== null)
      );
      const activeMemories = settings.memory_enabled
        ? runtime.db
            .select()
            .from(memories)
            .where(and(inArray(memories.ownerUserId, ctx.visibleUserIds), eq(memories.active, 1)))
            .all()
            .map((m) => m.content)
        : [];

      let weather = null;
      if (settings.location) {
        weather = await fetchOpenMeteoTemperature(
          settings.location.latitude,
          settings.location.longitude
        );
      }

      const targetSlots = req.body.slots ?? ALL_SLOTS;
      const scale = req.body.servings_scale ?? 1.0;

      const { eligible, unsatisfied } = applyHardFilters({
        candidates,
        foodsById: nutCtx.foodsById,
        recentRecipeIds: recentIds,
        settings,
        useUpFoodIds: req.body.use_up_food_ids,
        maxCookMinutesOverride: req.body.max_cook_minutes_override
      });

      let picks: Partial<Record<MealSlot, AiMenuPick[]>> = {};
      let rationale = "";
      if (eligible.length > 0) {
        try {
          const composition = await runAiMenuComposition({
            eligible,
            pantryFoodIds,
            context: {
              date: req.params.date,
              mode: req.body.mode,
              slots: targetSlots,
              season: getSeasonForDate(
                req.params.date,
                settings.location?.latitude ?? null
              ),
              weatherTempC: weather?.temperature_c ?? null,
              servingsScale: scale,
              kcalTarget: settings.kcal_target,
              adultEquivalentFactor: settings.adult_equivalent_factor,
              pantryNames: pantryRows.map((p) => p.name),
              useUpFoodNames: (req.body.use_up_food_ids ?? []).map(
                (id) => nutCtx.foodsById.get(id)?.name ?? id
              ),
              activeMemories,
              recentSummary: `avoid_days=${settings.avoid_days}, recent_count=${recentIds.size}`
            },
            llmConfig,
            fetchImpl: runtime.llmFetchImpl
          });
          picks = composition.slots;
          rationale = composition.rationale;
        } catch (err) {
          req.log.error(
            { err: err instanceof Error ? err.message : err },
            "menu generation LLM call failed"
          );
          return sendApiError(
            reply,
            502,
            "LLM_UNAVAILABLE",
            "AI 菜单生成暂时不可用，请稍后再试。"
          );
        }
      }

      const now = new Date().toISOString();
      let conflict = false;

      const txn = runtime.sqlite.transaction(() => {
        const existing = runtime.db
          .select()
          .from(menus)
          .where(and(eq(menus.familyId, ctx.familyId), eq(menus.date, req.params.date)))
          .get();

        if (existing) {
          if (req.body.updated_at && existing.updatedAt !== req.body.updated_at) {
            conflict = true;
            return;
          }
          const nextVersion =
            existing.status === "pinned"
              ? existing.currentVersion + 1
              : existing.currentVersion;
          runtime.db
            .update(menus)
            .set({
              currentVersion: nextVersion,
              servingsScale: req.body.servings_scale ?? existing.servingsScale,
              updatedBy: ctx.member.id,
              updatedAt: now
            })
            .where(eq(menus.id, existing.id))
            .run();

          for (const slot of targetSlots) {
            runtime.db
              .delete(mealPlans)
              .where(
                and(eq(mealPlans.menuId, existing.id), eq(mealPlans.slot, slot))
              )
              .run();

            const items = picks[slot] ?? [];
            for (let i = 0; i < items.length; i++) {
              const item = items[i];
              if (!item) continue;
              runtime.db
                .insert(mealPlans)
                .values({
                  id: ulid(),
                  menuId: existing.id,
                  slot,
                  recipeId: item.candidate.id,
                  sort: i,
                  servingsOverride: null,
                  reasons: JSON.stringify([aiReason(item.reason)])
                })
                .run();
            }
          }
        } else {
          const menuId = ulid();
          runtime.db
            .insert(menus)
            .values({
              id: menuId,
              familyId: ctx.familyId,
              date: req.params.date,
              status: "draft",
              currentVersion: 1,
              servingsScale: scale,
              pinnedAt: null,
              updatedBy: ctx.member.id,
              updatedAt: now
            })
            .run();

          for (const slot of targetSlots) {
            const items = picks[slot] ?? [];
            for (let i = 0; i < items.length; i++) {
              const item = items[i];
              if (!item) continue;
              runtime.db
                .insert(mealPlans)
                .values({
                  id: ulid(),
                  menuId,
                  slot,
                  recipeId: item.candidate.id,
                  sort: i,
                  servingsOverride: null,
                  reasons: JSON.stringify([aiReason(item.reason)])
                })
                .run();
            }
          }
        }
      });

      txn.immediate();

      if (conflict) {
        const current = loadMenuDetailByDate(
          runtime.db,
          req.params.date,
          settings,
          ctx.familyId,
          ctx.visibleUserIds,
          nutCtx
        );
        return sendApiError(
          reply,
          409,
          "VERSION_CONFLICT",
          "Menu was modified by another family member.",
          { field: "updated_at", current }
        );
      }

      const menu = loadMenuDetailByDate(
        runtime.db,
        req.params.date,
        settings,
        ctx.familyId,
        ctx.visibleUserIds,
        nutCtx
      )!;
      return {
        menu,
        unsatisfied_constraints: unsatisfied,
        rationale
      };
    }
  );

  r.put(
    "/api/menu/:date",
    {
      schema: {
        tags: ["menu"],
        params: z.object({ date: LocalDateSchema }),
        body: MenuUpdateInputSchema,
        response: {
          200: MenuDetailSchema,
          401: ApiErrorSchema,
          409: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const ctx = await requireFamilyMember(runtime.auth, runtime.db, req, reply);
      if (!ctx) return;

      const { settings } = loadSettingsRow(runtime.db, ctx.familyId);
      const now = new Date().toISOString();
      let conflict = false;

      const txn = runtime.sqlite.transaction(() => {
        const existing = runtime.db
          .select()
          .from(menus)
          .where(and(eq(menus.familyId, ctx.familyId), eq(menus.date, req.params.date)))
          .get();

        let menuId: string;
        if (existing) {
          if (req.body.updated_at && existing.updatedAt !== req.body.updated_at) {
            conflict = true;
            return;
          }
          menuId = existing.id;
          const nextVersion =
            existing.status === "pinned"
              ? existing.currentVersion + 1
              : existing.currentVersion;
          runtime.db
            .update(menus)
            .set({
              servingsScale: req.body.servings_scale ?? existing.servingsScale,
              currentVersion: nextVersion,
              updatedBy: ctx.member.id,
              updatedAt: now
            })
            .where(eq(menus.id, menuId))
            .run();
        } else {
          menuId = ulid();
          runtime.db
            .insert(menus)
            .values({
              id: menuId,
              familyId: ctx.familyId,
              date: req.params.date,
              status: "draft",
              currentVersion: 1,
              servingsScale: req.body.servings_scale ?? 1.0,
              pinnedAt: null,
              updatedBy: ctx.member.id,
              updatedAt: now
            })
            .run();
        }

        if (req.body.slots) {
          for (const slot of ALL_SLOTS) {
            const slotItems = req.body.slots[slot];
            if (!slotItems) continue;
            runtime.db
              .delete(mealPlans)
              .where(
                and(eq(mealPlans.menuId, menuId), eq(mealPlans.slot, slot))
              )
              .run();

            const seen = new Set<string>();
            for (let i = 0; i < slotItems.length; i++) {
              const item = slotItems[i];
              if (!item || seen.has(item.recipe_id)) continue;
              seen.add(item.recipe_id);
              runtime.db
                .insert(mealPlans)
                .values({
                  id: ulid(),
                  menuId,
                  slot,
                  recipeId: item.recipe_id,
                  sort: i,
                  servingsOverride: item.servings_override ?? null,
                  reasons: JSON.stringify(item.reasons ?? [])
                })
                .run();
            }
          }
        }
      });

      txn.immediate();

      if (conflict) {
        const current = loadMenuDetailByDate(
          runtime.db,
          req.params.date,
          settings,
          ctx.familyId,
          ctx.visibleUserIds
        );
        return sendApiError(
          reply,
          409,
          "VERSION_CONFLICT",
          "Menu was modified by another family member.",
          { field: "updated_at", current }
        );
      }

      return loadMenuDetailByDate(runtime.db, req.params.date, settings, ctx.familyId, ctx.visibleUserIds)!;
    }
  );

  r.post(
    "/api/menu/:date/pin",
    {
      schema: {
        tags: ["menu"],
        params: z.object({ date: LocalDateSchema }),
        body: MenuPinInputSchema,
        response: {
          200: MenuDetailSchema,
          401: ApiErrorSchema,
          404: ApiErrorSchema,
          409: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const ctx = await requireFamilyMember(runtime.auth, runtime.db, req, reply);
      if (!ctx) return;

      const { settings } = loadSettingsRow(runtime.db, ctx.familyId);
      const nutCtx = loadNutritionContext(runtime.db);
      const now = new Date().toISOString();

      const txn = runtime.sqlite.transaction((): "not_found" | "conflict" | "ok" => {
        const existing = runtime.db
          .select()
          .from(menus)
          .where(and(eq(menus.familyId, ctx.familyId), eq(menus.date, req.params.date)))
          .get();

        if (!existing) {
          return "not_found";
        }
        if (existing.updatedAt !== req.body.updated_at) {
          return "conflict";
        }

        const pinnedAt = existing.pinnedAt ?? now;
        runtime.db
          .update(menus)
          .set({
            status: "pinned",
            pinnedAt,
            updatedBy: ctx.member.id,
            updatedAt: now
          })
          .where(eq(menus.id, existing.id))
          .run();

        const detail = loadMenuDetailByDate(
          runtime.db,
          req.params.date,
          settings,
          ctx.familyId,
          ctx.visibleUserIds,
          nutCtx
        )!;
        const snapshot = buildMenuVersionSnapshot(runtime.db, detail, ctx.visibleUserIds, nutCtx);

        runtime.db
          .insert(menuVersions)
          .values({
            id: ulid(),
            menuId: existing.id,
            version: existing.currentVersion,
            snapshot: JSON.stringify(snapshot),
            createdBy: ctx.member.id,
            createdAt: now
          })
          .onConflictDoNothing()
          .run();
        return "ok";
      });

      const outcome = txn.immediate();

      if (outcome === "not_found") {
        return sendApiError(reply, 404, "NOT_FOUND", "Menu not found.");
      }
      if (outcome === "conflict") {
        const current = loadMenuDetailByDate(
          runtime.db,
          req.params.date,
          settings,
          ctx.familyId,
          ctx.visibleUserIds,
          nutCtx
        );
        return sendApiError(
          reply,
          409,
          "VERSION_CONFLICT",
          "Menu was modified by another family member.",
          { field: "updated_at", current }
        );
      }

      return loadMenuDetailByDate(runtime.db, req.params.date, settings, ctx.familyId, ctx.visibleUserIds, nutCtx)!;
    }
  );

  r.post(
    "/api/menu/:date/swap",
    {
      schema: {
        tags: ["menu"],
        params: z.object({ date: LocalDateSchema }),
        body: MenuSwapInputSchema,
        response: {
          200: MenuDetailSchema,
          401: ApiErrorSchema,
          404: ApiErrorSchema,
          409: ApiErrorSchema,
          422: ApiErrorSchema,
          502: ApiErrorSchema,
          503: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const ctx = await requireFamilyMember(runtime.auth, runtime.db, req, reply);
      if (!ctx) return;

      const { settings } = loadSettingsRow(runtime.db, ctx.familyId);
      const nutCtx = loadNutritionContext(runtime.db);
      const now = new Date().toISOString();
      const weather = settings.location
        ? await fetchOpenMeteoTemperature(
            settings.location.latitude,
            settings.location.longitude
          )
        : null;

      let replacementId = req.body.with_recipe_id;
      let replacementReasons: unknown[] = [];

      if (!replacementId) {
        const llmConfig = readLlmConfig();
        if (!llmConfig) {
          return sendApiError(
            reply,
            503,
            "LLM_NOT_CONFIGURED",
            "AI 换菜未开启，需要管理员完成 LLM 配置后才能使用。"
          );
        }

        const existing = runtime.db
          .select()
          .from(menus)
          .where(and(eq(menus.familyId, ctx.familyId), eq(menus.date, req.params.date)))
          .get();
        if (!existing) {
          return sendApiError(reply, 404, "NOT_FOUND", "Menu or slot dish not found.");
        }

        const slotPlans = runtime.db
          .select()
          .from(mealPlans)
          .where(eq(mealPlans.menuId, existing.id))
          .all();
        const targetPlan = slotPlans.find(
          (p) =>
            p.slot === req.body.slot &&
            p.recipeId === req.body.replace_recipe_id
        );
        if (!targetPlan) {
          return sendApiError(reply, 404, "NOT_FOUND", "Menu or slot dish not found.");
        }

        const allCurrentIds = new Set(slotPlans.map((p) => p.recipeId));
        const candidates = loadRecommendationCandidates(runtime.db, nutCtx, ctx.visibleUserIds);
        const recentIds = loadRecentRecipeIds(
          runtime.sqlite,
          req.params.date,
          settings.avoid_days,
          ctx.familyId,
          ctx.visibleUserIds
        );
        const { eligible } = applyHardFilters({
          candidates,
          foodsById: nutCtx.foodsById,
          recentRecipeIds: recentIds,
          settings
        });

        const pool = eligible.filter((c) => !allCurrentIds.has(c.id));
        if (pool.length === 0) {
          return sendApiError(
            reply,
            422,
            "VALIDATION_ERROR",
            "No eligible replacement dish satisfies active constraints."
          );
        }

        const pantryRows = runtime.db
          .select()
          .from(pantry)
          .where(inArray(pantry.ownerUserId, ctx.visibleUserIds))
          .all();
        const pantryFoodIds = new Set(
          pantryRows.map((p) => p.foodId).filter((id): id is string => id !== null)
        );
        const summaryMap = loadRecipeSummaryMap(
          runtime.db,
          slotPlans.map((p) => p.recipeId),
          ctx.visibleUserIds
        );
        const replacingName =
          summaryMap.get(req.body.replace_recipe_id)?.name ??
          req.body.replace_recipe_id;
        const otherDishNames = slotPlans
          .filter((p) => p.id !== targetPlan.id)
          .map((p) => summaryMap.get(p.recipeId)?.name ?? p.recipeId);

        try {
          const pick = await runAiSwapPick({
            pool,
            pantryFoodIds,
            slot: req.body.slot,
            replacingDishName: replacingName,
            otherDishNames,
            mode: req.body.mode,
            date: req.params.date,
            season: getSeasonForDate(
              req.params.date,
              settings.location?.latitude ?? null
            ),
            weatherTempC: weather?.temperature_c ?? null,
            llmConfig,
            fetchImpl: runtime.llmFetchImpl
          });
          replacementId = pick.candidate.id;
          replacementReasons = [aiReason(pick.reason)];
        } catch (err) {
          req.log.error(
            { err: err instanceof Error ? err.message : err },
            "menu swap LLM call failed"
          );
          return sendApiError(
            reply,
            502,
            "LLM_UNAVAILABLE",
            "AI 换菜暂时不可用，请稍后再试。"
          );
        }
      }

      const txn = runtime.sqlite.transaction((): "not_found" | "conflict" | "ok" => {
        const existing = runtime.db
          .select()
          .from(menus)
          .where(and(eq(menus.familyId, ctx.familyId), eq(menus.date, req.params.date)))
          .get();

        if (!existing) {
          return "not_found";
        }
        if (existing.updatedAt !== req.body.updated_at) {
          return "conflict";
        }

        const targetPlan = runtime.db
          .select()
          .from(mealPlans)
          .where(eq(mealPlans.menuId, existing.id))
          .all()
          .find(
            (p) =>
              p.slot === req.body.slot &&
              p.recipeId === req.body.replace_recipe_id
          );
        if (!targetPlan) {
          return "not_found";
        }

        runtime.db
          .update(mealPlans)
          .set({
            recipeId: replacementId,
            reasons: JSON.stringify(replacementReasons)
          })
          .where(eq(mealPlans.id, targetPlan.id))
          .run();

        const nextVersion =
          existing.status === "pinned"
            ? existing.currentVersion + 1
            : existing.currentVersion;

        runtime.db
          .update(menus)
          .set({
            currentVersion: nextVersion,
            updatedBy: ctx.member.id,
            updatedAt: now
          })
          .where(eq(menus.id, existing.id))
          .run();
        return "ok";
      });

      const outcome = txn.immediate();

      if (outcome === "not_found") {
        return sendApiError(reply, 404, "NOT_FOUND", "Menu or slot dish not found.");
      }
      if (outcome === "conflict") {
        const current = loadMenuDetailByDate(
          runtime.db,
          req.params.date,
          settings,
          ctx.familyId,
          ctx.visibleUserIds,
          nutCtx
        );
        return sendApiError(
          reply,
          409,
          "VERSION_CONFLICT",
          "Menu was modified by another family member.",
          { field: "updated_at", current }
        );
      }

      return loadMenuDetailByDate(runtime.db, req.params.date, settings, ctx.familyId, ctx.visibleUserIds, nutCtx)!;
    }
  );

  r.delete(
    "/api/menu/:date",
    {
      schema: {
        tags: ["menu"],
        params: z.object({ date: LocalDateSchema }),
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
        .select({ id: menus.id })
        .from(menus)
        .where(and(eq(menus.familyId, ctx.familyId), eq(menus.date, req.params.date)))
        .get();
      if (!existing) {
        return sendApiError(reply, 404, "NOT_FOUND", "Menu not found.");
      }

      runtime.sqlite.transaction(() => {
        runtime.db
          .delete(mealPlans)
          .where(eq(mealPlans.menuId, existing.id))
          .run();
        runtime.db.delete(menus).where(eq(menus.id, existing.id)).run();
      })();

      return reply.status(204).send(null);
    }
  );

  r.get(
    "/api/shopping/:date",
    {
      schema: {
        tags: ["shopping"],
        params: z.object({ date: LocalDateSchema }),
        response: {
          200: ShoppingListResponseSchema,
          401: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const ctx = await requireFamilyMember(runtime.auth, runtime.db, req, reply);
      if (!ctx) return;

      return loadShoppingForDate(runtime.db, req.params.date, ctx.familyId, ctx.visibleUserIds);
    }
  );

  r.put(
    "/api/shopping/:date/checks",
    {
      schema: {
        tags: ["shopping"],
        params: z.object({ date: LocalDateSchema }),
        body: ShoppingChecksSyncInputSchema,
        response: {
          200: ShoppingChecksSyncResponseSchema,
          401: ApiErrorSchema,
          403: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const ctx = await requireFamilyMember(runtime.auth, runtime.db, req, reply);
      if (!ctx) return;

      const now = new Date().toISOString();

      runtime.sqlite.transaction(() => {
        for (const item of req.body.checks) {
          const existing = runtime.db
            .select()
            .from(shoppingChecks)
            .where(
              and(
                eq(shoppingChecks.familyId, ctx.familyId),
                eq(shoppingChecks.date, req.params.date),
                eq(shoppingChecks.foodKey, item.food_key)
              )
            )
            .get();

          if (!existing) {
            runtime.db
              .insert(shoppingChecks)
              .values({
                familyId: ctx.familyId,
                date: req.params.date,
                foodKey: item.food_key,
                checked: item.checked ? 1 : 0,
                clientTs: item.client_ts,
                updatedBy: ctx.member.id,
                updatedAt: now
              })
              .run();
          } else if (shouldApplyShoppingCheck(existing.clientTs, item.client_ts)) {
            runtime.db
              .update(shoppingChecks)
              .set({
                checked: item.checked ? 1 : 0,
                clientTs: item.client_ts,
                updatedBy: ctx.member.id,
                updatedAt: now
              })
              .where(
                and(
                  eq(shoppingChecks.familyId, ctx.familyId),
                  eq(shoppingChecks.date, req.params.date),
                  eq(shoppingChecks.foodKey, item.food_key)
                )
              )
              .run();
          }
        }
      })();

      const rows = runtime.db
        .select()
        .from(shoppingChecks)
        .where(
          and(
            eq(shoppingChecks.familyId, ctx.familyId),
            eq(shoppingChecks.date, req.params.date)
          )
        )
        .all();

      return {
        date: req.params.date,
        checks: rows.map((row) => ({
          food_key: row.foodKey,
          checked: row.checked === 1,
          client_ts: row.clientTs,
          updated_by: row.updatedBy,
          updated_at: row.updatedAt
        }))
      };
    }
  );
}
