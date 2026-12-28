import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { and, desc, eq, inArray } from "drizzle-orm";
import { ulid } from "ulid";
import { memories, pantry } from "@menu-today/db";
import {
  ApiErrorSchema,
  applyHardFilters,
  AssistantChatInputSchema,
  AssistantChatResponseSchema,
  AssistantStatusResponseSchema,
  fetchOpenMeteoTemperature,
  getHouseholdDate,
  getSeasonForDate,
  MemoryCreateInputSchema,
  MemoryPatchInputSchema,
  MemorySchema,
  runAssistantTurn,
  type Memory
} from "@menu-today/domain";
import { readLlmConfig } from "../llm.js";
import { findMenuRow } from "../menu-write.js";
import {
  checkIdempotencyReplay,
  computePayloadFingerprint,
  loadNutritionContext,
  loadRecentRecipeIds,
  loadRecommendationCandidates,
  loadSettingsRow,
  requireFamilyMember,
  sendApiError,
  storeIdempotencyResult,
  type AppRuntime
} from "../context.js";

function toMemoryDto(row: typeof memories.$inferSelect): Memory {
  return {
    id: row.id,
    content: row.content,
    evidence_quote: row.evidenceQuote,
    active: row.active === 1,
    created_by: row.createdBy,
    created_at: row.createdAt,
    updated_at: row.updatedAt
  };
}

export async function registerAssistantRoutes(
  app: FastifyInstance,
  runtime: AppRuntime
): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    "/api/assistant/status",
    {
      schema: {
        tags: ["assistant"],
        response: {
          200: AssistantStatusResponseSchema,
          401: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const ctx = await requireFamilyMember(runtime.auth, runtime.db, req, reply);
      if (!ctx) return;

      const { settings } = loadSettingsRow(runtime.db, ctx.familyId);
      return {
        llm_configured: readLlmConfig() !== null,
        memory_enabled: settings.memory_enabled
      };
    }
  );

  r.post(
    "/api/assistant/chat",
    {
      schema: {
        tags: ["assistant"],
        body: AssistantChatInputSchema,
        response: {
          200: AssistantChatResponseSchema,
          401: ApiErrorSchema,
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
      const contextDate = req.body.context_date ?? getHouseholdDate(settings.timezone);
      const contextMenu = findMenuRow(runtime.db, ctx.familyId, contextDate);

      const allCandidates = loadRecommendationCandidates(runtime.db, nutCtx, ctx.visibleUserIds);
      const recentIds = loadRecentRecipeIds(
        runtime.sqlite,
        contextDate,
        settings.avoid_days,
        ctx.familyId,
        ctx.visibleUserIds
      );
      const { eligible } = applyHardFilters({
        candidates: allCandidates,
        foodsById: nutCtx.foodsById,
        recentRecipeIds: recentIds,
        settings
      });

      const activeMemories = settings.memory_enabled
        ? runtime.db
            .select()
            .from(memories)
            .where(and(inArray(memories.ownerUserId, ctx.visibleUserIds), eq(memories.active, 1)))
            .all()
            .map((m) => m.content)
        : [];

      const pantryNames = runtime.db
        .select({ name: pantry.name })
        .from(pantry)
        .where(inArray(pantry.ownerUserId, ctx.visibleUserIds))
        .all()
        .map((p) => p.name);

      const llmConfig = readLlmConfig();
      if (!llmConfig) {
        return sendApiError(
          reply,
          503,
          "LLM_NOT_CONFIGURED",
          "饭搭子暂未开启，需要管理员完成服务配置后才能使用。"
        );
      }

      const weather = settings.location
        ? await fetchOpenMeteoTemperature(
            settings.location.latitude,
            settings.location.longitude
          )
        : null;

      try {
        const turn = await runAssistantTurn({
          message: req.body.message,
          contextDate,
          joinPoint: req.body.join_point,
          activeMemories,
          recentSummary: `avoid_days=${settings.avoid_days}, recent_count=${recentIds.size}`,
          pantryNames,
          season: getSeasonForDate(
            contextDate,
            settings.location?.latitude ?? null
          ),
          weatherTempC: weather?.temperature_c ?? null,
          eligibleCandidates: eligible.slice(0, 20),
          allRecipeIds: new Set(allCandidates.map((c) => c.id)),
          llmConfig,
          fetchImpl: runtime.llmFetchImpl
        });
        const draft = turn.proposals.menu_draft;
        if (!draft) return turn;
        const menu = draft.date === contextDate ? contextMenu : findMenuRow(runtime.db, ctx.familyId, draft.date);
        return { ...turn, menu_updated_at: menu?.updatedAt };
      } catch (err) {
        req.log.error(
          { err: err instanceof Error ? err.message : err },
          "assistant LLM call failed"
        );
        return sendApiError(reply, 502, "LLM_UNAVAILABLE", "饭搭子暂时不可用，请稍后再试。");
      }
    }
  );

  r.get(
    "/api/memories",
    {
      schema: {
        tags: ["memories"],
        querystring: z.object({
          active: z
            .union([z.boolean(), z.enum(["true", "false"])])
            .transform((v) => (typeof v === "boolean" ? v : v === "true"))
            .optional()
        }),
        response: {
          200: z.object({ items: z.array(MemorySchema) }),
          401: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const ctx = await requireFamilyMember(runtime.auth, runtime.db, req, reply);
      if (!ctx) return;

      const familyCondition = inArray(memories.ownerUserId, ctx.visibleUserIds);
      const activeCondition = eq(memories.active, req.query.active ? 1 : 0);
      const rows = runtime.db
        .select()
        .from(memories)
        .where(
          req.query.active !== undefined
            ? and(familyCondition, activeCondition)
            : familyCondition
        )
        .orderBy(desc(memories.createdAt))
        .all();

      return { items: rows.map(toMemoryDto) };
    }
  );

  r.post(
    "/api/memories",
    {
      schema: {
        tags: ["memories"],
        body: MemoryCreateInputSchema,
        response: {
          200: MemorySchema,
          401: ApiErrorSchema,
          409: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const ctx = await requireFamilyMember(runtime.auth, runtime.db, req, reply);
      if (!ctx) return;

      const requestId = req.body.request_id;
      const fingerprint = computePayloadFingerprint(req.body);

      if (requestId) {
        const replay = checkIdempotencyReplay(
          runtime.sqlite,
          requestId,
          "memory_confirm",
          fingerprint
        );
        if (replay.status === "conflict") {
          return sendApiError(
            reply,
            409,
            "IDEMPOTENCY_CONFLICT",
            "request_id reused with different memory payload."
          );
        }
        if (replay.status === "replay") {
          return replay.body as Memory;
        }
      }

      const now = new Date().toISOString();
      const row = {
        id: ulid(),
        ownerUserId: ctx.member.id,
        content: req.body.content,
        evidenceQuote: req.body.evidence_quote,
        active: req.body.active ? 1 : 0,
        createdBy: ctx.member.id,
        createdAt: now,
        updatedAt: now
      };
      const dto = toMemoryDto(row);

      runtime.sqlite.transaction(() => {
        runtime.db.insert(memories).values(row).run();
        if (requestId) {
          storeIdempotencyResult(
            runtime.sqlite,
            requestId,
            "memory_confirm",
            fingerprint,
            dto
          );
        }
      })();

      return dto;
    }
  );

  r.patch(
    "/api/memories/:id",
    {
      schema: {
        tags: ["memories"],
        params: z.object({ id: z.string().min(1) }),
        body: MemoryPatchInputSchema,
        response: {
          200: MemorySchema,
          401: ApiErrorSchema,
          404: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const ctx = await requireFamilyMember(runtime.auth, runtime.db, req, reply);
      if (!ctx) return;

      const existing = runtime.db
        .select()
        .from(memories)
        .where(and(eq(memories.id, req.params.id), inArray(memories.ownerUserId, ctx.visibleUserIds)))
        .get();
      if (!existing) {
        return sendApiError(reply, 404, "NOT_FOUND", "Memory not found.");
      }

      const now = new Date().toISOString();
      runtime.db
        .update(memories)
        .set({
          content: req.body.content ?? existing.content,
          active:
            req.body.active !== undefined
              ? req.body.active
                ? 1
                : 0
              : existing.active,
          updatedAt: now
        })
        .where(eq(memories.id, existing.id))
        .run();

      const updated = runtime.db
        .select()
        .from(memories)
        .where(eq(memories.id, existing.id))
        .get()!;
      return toMemoryDto(updated);
    }
  );

  r.delete(
    "/api/memories/:id",
    {
      schema: {
        tags: ["memories"],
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
        .select({ id: memories.id })
        .from(memories)
        .where(and(eq(memories.id, req.params.id), inArray(memories.ownerUserId, ctx.visibleUserIds)))
        .get();
      if (!existing) {
        return sendApiError(reply, 404, "NOT_FOUND", "Memory not found.");
      }

      runtime.db.delete(memories).where(eq(memories.id, req.params.id)).run();
      return reply.status(204).send(null);
    }
  );
}
