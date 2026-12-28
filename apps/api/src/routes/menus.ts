import type { FastifyInstance, FastifyReply } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { and, eq, inArray } from "drizzle-orm";
import {
  mealPlans,
  memories,
  pantry,
  shoppingChecks
} from "@menu-today/db";
import {
  ApiErrorSchema,
  applyHardFilters,
  fetchOpenMeteoTemperature,
  getSeasonForDate,
  LocalDateSchema,
  MenuDeleteQuerySchema,
  MenuDetailSchema,
  MenuGenerateConstraintErrorSchema,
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
  type MealSlot,
  type MenuUpdateInput,
  type RecommendationReason
} from "@menu-today/domain";
import {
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
import { checkMenuRevision, createMenuWriter, type MenuWriteError } from "../menu-write.js";

const ALL_SLOTS: MealSlot[] = ["breakfast", "lunch", "dinner"];

function aiReason(label: string) {
  return { code: "ai" as const, points: 0, label };
}

function sendMenuWriteError(reply: FastifyReply, result: MenuWriteError) {
  if (result.error === "not_found") {
    return sendApiError(reply, 404, "NOT_FOUND", "Menu or slot dish not found.");
  }
  return sendApiError(
    reply,
    409,
    "VERSION_CONFLICT",
    "Menu was modified by another family member.",
    { field: "updated_at", current: result.current }
  );
}

export async function registerMenuRoutes(
  app: FastifyInstance,
  runtime: AppRuntime
): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const writeMenu = createMenuWriter(runtime);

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
          422: MenuGenerateConstraintErrorSchema,
          502: ApiErrorSchema,
          503: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const ctx = await requireFamilyMember(runtime.auth, runtime.db, req, reply);
      if (!ctx) return;

      const change = { kind: "edit" as const, updated_at: req.body.updated_at, servings_scale: req.body.servings_scale };
      const state = checkMenuRevision(runtime.db, ctx, req.params.date, change);
      if ("error" in state) return sendMenuWriteError(reply, state);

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
      const { eligible, unsatisfied } = applyHardFilters({
        candidates,
        foodsById: nutCtx.foodsById,
        recentRecipeIds: recentIds,
        settings,
        useUpFoodIds: req.body.use_up_food_ids,
        maxCookMinutesOverride: req.body.max_cook_minutes_override
      });
      if (eligible.length === 0) {
        return reply.status(422).send({
          code: "VALIDATION_ERROR",
          field: "constraints",
          message: "No eligible recipes match the active constraints. Add recipes or relax the constraints.",
          unsatisfied_constraints: unsatisfied
        });
      }

      const llmConfig = readLlmConfig();
      if (!llmConfig) {
        return sendApiError(
          reply,
          503,
          "LLM_NOT_CONFIGURED",
          "AI 菜单生成未开启，需要管理员完成 LLM 配置后才能使用。"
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
      let composition;
      try {
        composition = await runAiMenuComposition({
          eligible,
          pantryFoodIds,
          context: {
            date: req.params.date,
            mode: req.body.mode,
            slots: targetSlots,
            season: getSeasonForDate(req.params.date, settings.location?.latitude ?? null),
            weatherTempC: weather?.temperature_c ?? null,
            servingsScale: req.body.servings_scale ?? state.row?.servingsScale ?? 1,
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

      const slots: MenuUpdateInput["slots"] = {};
      for (const slot of targetSlots) {
        slots[slot] = composition.slots[slot]!.map(({ candidate, reason }) => ({
          recipe_id: candidate.id,
          reasons: [aiReason(reason)]
        }));
      }
      const result = writeMenu(ctx, req.params.date, { ...change, slots }, nutCtx);
      if ("error" in result) return sendMenuWriteError(reply, result);
      return {
        menu: result.menu!,
        unsatisfied_constraints: unsatisfied,
        rationale: composition.rationale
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

      const result = writeMenu(ctx, req.params.date, { ...req.body, kind: "edit" }, loadNutritionContext(runtime.db));
      if ("error" in result) return sendMenuWriteError(reply, result);
      return result.menu!;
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

      const result = writeMenu(ctx, req.params.date, { ...req.body, kind: "pin" }, loadNutritionContext(runtime.db));
      if ("error" in result) return sendMenuWriteError(reply, result);
      return result.menu!;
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

      const nutCtx = loadNutritionContext(runtime.db);
      let replacementId = req.body.with_recipe_id;
      let replacementReasons: RecommendationReason[] = [];

      if (!replacementId) {
        const state = checkMenuRevision(runtime.db, ctx, req.params.date, {
          kind: "swap",
          updated_at: req.body.updated_at
        });
        if ("error" in state) return sendMenuWriteError(reply, state);
        const llmConfig = readLlmConfig();
        if (!llmConfig) {
          return sendApiError(
            reply,
            503,
            "LLM_NOT_CONFIGURED",
            "AI 换菜未开启，需要管理员完成 LLM 配置后才能使用。"
          );
        }

        const slotPlans = runtime.db
          .select()
          .from(mealPlans)
          .where(eq(mealPlans.menuId, state.row!.id))
          .all();
        const targetPlan = slotPlans.find(
          (p) =>
            p.slot === req.body.slot &&
            p.recipeId === req.body.replace_recipe_id
        );
        if (!targetPlan) {
          return sendApiError(reply, 404, "NOT_FOUND", "Menu or slot dish not found.");
        }

        const { settings } = loadSettingsRow(runtime.db, ctx.familyId);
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

        const weather = settings.location
          ? await fetchOpenMeteoTemperature(settings.location.latitude, settings.location.longitude)
          : null;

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

      const result = writeMenu(ctx, req.params.date, {
        ...req.body,
        kind: "swap",
        replacementId,
        reasons: replacementReasons
      }, nutCtx);
      if ("error" in result) return sendMenuWriteError(reply, result);
      return result.menu!;
    }
  );

  r.delete(
    "/api/menu/:date",
    {
      schema: {
        tags: ["menu"],
        params: z.object({ date: LocalDateSchema }),
        querystring: MenuDeleteQuerySchema,
        response: {
          204: z.null(),
          400: ApiErrorSchema,
          401: ApiErrorSchema,
          404: ApiErrorSchema,
          409: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const ctx = await requireFamilyMember(runtime.auth, runtime.db, req, reply);
      if (!ctx) return;

      const result = writeMenu(ctx, req.params.date, { ...req.query, kind: "delete" });
      if ("error" in result) return sendMenuWriteError(reply, result);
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
