import fs from "node:fs/promises";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { and, desc, eq, inArray, isNull, or } from "drizzle-orm";
import { ulid } from "ulid";
import {
  canonicalFoods,
  drafts,
  foodAliases,
  recipeIngredients,
  recipePhotos,
  recipes,
  searchRecipeIds
} from "@menu-today/db";
import {
  ApiErrorSchema,
  CaptureClarifyInputSchema,
  CaptureExtractionSchema,
  CaptureExtractInputSchema,
  CaptureSaveInputSchema,
  CaptureSearchInputSchema,
  CaptureSearchResponseSchema,
  DraftCreateInputSchema,
  DraftKindSchema,
  DraftSchema,
  DraftUpdateInputSchema,
  GuardedFetchError,
  guardedFetchText,
  htmlToText,
  extractJsonLdPayloads,
  proposeCaptureSearch,
  generateKnowledgeDraft,
  summarizeRecipesFromSources,
  runCaptureExtraction,
  RecipeDetailSchema,
  type CanonicalFood,
  type CaptureIntake,
  type CaptureIntakePhoto,
  type CapturePreview,
  type Draft,
  type FetchedCapturePage,
  type FoodAlias,
  type PhotoDescriptor
} from "@menu-today/domain";
import type { CaptureSession } from "@menu-today/domain/capture";
import { resolveSafePhotoPath } from "@menu-today/images";
import {
  checkIdempotencyReplay,
  computePayloadFingerprint,
  loadRecipeDetail,
  loadRecipeSummaryMap,
  requireFamilyMember,
  resolveFoodIdForRawName,
  sendApiError,
  storeIdempotencyResult,
  type AppRuntime
} from "../context.js";
import { readLlmConfig, readVisionLlmConfig } from "../llm.js";

function toDraftDto(row: typeof drafts.$inferSelect): Draft {
  return {
    id: row.id,
    kind: row.kind as Draft["kind"],
    name: row.name,
    narration: row.narration,
    source_url: row.sourceUrl,
    payload: row.payload ? JSON.parse(row.payload) : null,
    created_by: row.createdBy,
    created_at: row.createdAt,
    updated_at: row.updatedAt
  };
}

function loadMatcherContext(runtime: AppRuntime): {
  foods: CanonicalFood[];
  aliases: FoodAlias[];
} {
  const foodRows = runtime.db.select().from(canonicalFoods).all();
  const aliasRows = runtime.db.select().from(foodAliases).all();

  const foods: CanonicalFood[] = foodRows.map((f) => ({
    id: f.id,
    name: f.name,
    pagoda_group: f.pagodaGroup as CanonicalFood["pagoda_group"],
    allergen_groups: JSON.parse(f.allergenGroups),
    nutrition_id: f.nutritionId,
    market_aisle: f.marketAisle as CanonicalFood["market_aisle"],
    default_state: f.defaultState as CanonicalFood["default_state"]
  }));

  const aliases: FoodAlias[] = aliasRows.map((a) => ({
    alias: a.alias,
    food_id: a.foodId,
    source: a.source as FoodAlias["source"],
    unit_name: a.unitName,
    grams_per_unit: a.gramsPerUnit,
    input_state: (a.inputState as FoodAlias["input_state"]) ?? null,
    created_by: a.createdBy,
    created_at: a.createdAt
  }));

  return { foods, aliases };
}

interface RawCaptureIntake {
  url?: string;
  text?: string;
  sourceUrl?: string;
  photoDescriptors: PhotoDescriptor[];
}

async function readRawIntake(
  req: FastifyRequest
): Promise<RawCaptureIntake | null> {
  const parsed = CaptureExtractInputSchema.safeParse(req.body ?? {});
  if (!parsed.success) return null;
  return {
    url: parsed.data.url,
    text: parsed.data.text,
    sourceUrl: parsed.data.source_url,
    photoDescriptors: parsed.data.photos
  };
}

async function readPhotoDataUrl(
  runtime: AppRuntime,
  ...candidates: string[]
): Promise<string> {
  for (const relative of candidates) {
    const [year, file] = relative.split("/");
    if (!year || !file) continue;
    const safe = resolveSafePhotoPath(runtime.photosDir, year, file);
    if (!safe) continue;
    try {
      const buf = await fs.readFile(safe);
      return `data:image/webp;base64,${buf.toString("base64")}`;
    } catch {
      continue;
    }
  }
  return "";
}

async function buildCaptureIntake(
  runtime: AppRuntime,
  raw: RawCaptureIntake
): Promise<CaptureIntake> {
  let pageText: string | null = null;
  let displayUrl: string | null = null;
  let sourceRaw: unknown = null;

  if (raw.url) {
    const fetched = await guardedFetchText(raw.url);
    displayUrl = raw.sourceUrl ?? fetched.displayUrl;
    const jsonLd = extractJsonLdPayloads(fetched.text);
    pageText = htmlToText(fetched.text);
    if (jsonLd.length > 0) {
      sourceRaw = { json_ld: jsonLd };
    } else if (pageText) {
      sourceRaw = { page_text: pageText.slice(0, 4000) };
    }
  }

  const photos: CaptureIntakePhoto[] = [];
  for (let i = 0; i < raw.photoDescriptors.length; i++) {
    const descriptor = raw.photoDescriptors[i]!;
    const dataUrl = await readPhotoDataUrl(
      runtime,
      descriptor.thumb_path,
      descriptor.webp_path
    );
    photos.push({ descriptor: { ...descriptor, sort: i }, data_url: dataUrl });
  }

  const text = raw.text?.trim() || null;

  if (!sourceRaw && text) {
    sourceRaw = { text };
  }

  return {
    url: raw.url ?? null,
    display_url: displayUrl ?? raw.sourceUrl ?? null,
    page_text: pageText,
    text,
    photos,
    source_raw: sourceRaw
  };
}

function intakeHasContent(intake: CaptureIntake): boolean {
  return Boolean(intake.page_text || intake.text || intake.photos.length > 0);
}

function attachPhotos(preview: CapturePreview, intake: CaptureIntake): void {
  if (intake.photos.length > 0) {
    preview.recipe.photos = intake.photos.map((p) => p.descriptor);
  }
}

export async function registerCaptureRoutes(
  app: FastifyInstance,
  runtime: AppRuntime
): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.post(
    "/api/capture/search",
    {
      schema: {
        tags: ["capture"],
        body: CaptureSearchInputSchema,
        response: {
          200: CaptureSearchResponseSchema,
          401: ApiErrorSchema,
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
          "AI 采集未开启，需要管理员完成 LLM 配置后才能使用。"
        );
      }

      const { ids } = searchRecipeIds(runtime.sqlite, {
        query: req.body.query,
        limit: 12,
        ownerUserIds: ctx.visibleUserIds
      });
      const summaryMap = loadRecipeSummaryMap(runtime.db, ids, ctx.visibleUserIds);
      const libraryMatches = ids
        .map((id) => summaryMap.get(id))
        .filter((item): item is NonNullable<typeof item> => item !== undefined);

      let proposal;
      try {
        proposal = await proposeCaptureSearch(
          req.body.query,
          llmConfig,
          runtime.llmFetchImpl
        );
      } catch (err) {
        req.log.error(
          { err: err instanceof Error ? err.message : err },
          "capture search proposal failed"
        );
        return sendApiError(reply, 502, "LLM_UNAVAILABLE", "AI 采集暂时不可用，请稍后再试。");
      }

      const matcherCtx = loadMatcherContext(runtime);
      const pages: FetchedCapturePage[] = [];
      const fetches = await Promise.allSettled(
        proposal.candidates.map(async (candidate) => {
          const fetched = await guardedFetchText(candidate.url);
          return { candidate, fetched };
        })
      );

      for (const outcome of fetches) {
        if (outcome.status !== "fulfilled") continue;
        const { candidate, fetched } = outcome.value;
        const jsonLd = extractJsonLdPayloads(fetched.text);
        const pageText = htmlToText(fetched.text);
        if (!pageText) continue;
        pages.push({
          title: candidate.title,
          url: fetched.finalUrl,
          display_url: fetched.displayUrl,
          page_text: pageText,
          source_raw: jsonLd.length > 0 ? { json_ld: jsonLd } : { page_text: pageText.slice(0, 4000) }
        });
      }

      let summarizedRecipes: CapturePreview[] = [];
      let webSources: Array<{ title: string; url: string; source_name: string }> = [];

      if (pages.length > 0) {
        try {
          summarizedRecipes = await summarizeRecipesFromSources({
            query: req.body.query,
            pages,
            matcherCtx,
            llmConfig,
            fetchImpl: runtime.llmFetchImpl
          });
          webSources = pages.map((p) => ({
            title: p.title,
            url: p.display_url,
            source_name: new URL(p.display_url).hostname
          }));
        } catch (err) {
          req.log.error(
            { err: err instanceof Error ? err.message : err },
            "capture recipe summary failed"
          );
          return sendApiError(reply, 502, "LLM_UNAVAILABLE", "AI 采集暂时不可用，请稍后再试。");
        }
      }

      if (summarizedRecipes.length === 0) {
        try {
          const draft = await generateKnowledgeDraft(
            req.body.query,
            matcherCtx,
            llmConfig,
            runtime.llmFetchImpl
          );
          if (draft.recipe.name.length > 0) {
            summarizedRecipes = [
              {
                ...draft,
                ai_completed_fields:
                  draft.ai_completed_fields.length > 0
                    ? draft.ai_completed_fields
                    : ["dish_role", "ingredients", "servings", "steps", "tags"]
              }
            ];
          }
        } catch (err) {
          req.log.error(
            { err: err instanceof Error ? err.message : err },
            "capture knowledge draft failed"
          );
          return sendApiError(reply, 502, "LLM_UNAVAILABLE", "AI 采集暂时不可用，请稍后再试。");
        }
      }

      return {
        library_matches: libraryMatches,
        summarized_recipes: summarizedRecipes,
        web_sources: webSources
      };
    }
  );

  r.post(
    "/api/capture/extract",
    {
      schema: {
        tags: ["capture"],
        body: CaptureExtractInputSchema.optional(),
        response: {
          200: CaptureExtractionSchema,
          400: ApiErrorSchema,
          401: ApiErrorSchema,
          422: ApiErrorSchema,
          502: ApiErrorSchema,
          503: ApiErrorSchema,
          504: ApiErrorSchema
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
          "AI 采集未开启，需要管理员完成 LLM 配置后才能使用。"
        );
      }

      let intake: CaptureIntake;
      try {
        const raw = await readRawIntake(req);
        if (!raw) {
          return sendApiError(
            reply,
            400,
            "VALIDATION_ERROR",
            "Invalid capture extract input."
          );
        }
        if (!raw.url && !raw.text && raw.photoDescriptors.length === 0) {
          return sendApiError(
            reply,
            400,
            "VALIDATION_ERROR",
            "Provide a url, text, or photos to extract."
          );
        }
        intake = await buildCaptureIntake(runtime, raw);
      } catch (err) {
        if (err instanceof GuardedFetchError) {
          if (err.code === "FETCH_TIMEOUT") {
            return sendApiError(reply, 504, "FETCH_TIMEOUT", err.message);
          }
          return sendApiError(reply, 422, "FETCH_BLOCKED", err.message);
        }
        throw err;
      }

      if (!intakeHasContent(intake)) {
        return sendApiError(
          reply,
          400,
          "VALIDATION_ERROR",
          "Capture input produced no extractable content."
        );
      }

      let extraction;
      try {
        const intakeLlmConfig =
          intake.photos.length > 0 ? (readVisionLlmConfig() ?? llmConfig) : llmConfig;
        extraction = await runCaptureExtraction({
          intake,
          prior: req.body?.prior,
          matcherCtx: loadMatcherContext(runtime),
          llmConfig: intakeLlmConfig,
          fetchImpl: runtime.llmFetchImpl
        });
      } catch (err) {
        req.log.error(
          { err: err instanceof Error ? err.message : err },
          "capture extraction failed"
        );
        return sendApiError(reply, 502, "LLM_UNAVAILABLE", "AI 提取失败，请稍后再试或改用草稿。");
      }

      if (!extraction.preview.recipe.name && extraction.questions.length === 0) {
        return sendApiError(
          reply,
          422,
          "EXTRACTION_FAILED",
          "未能从输入中识别出菜谱，请补充文字或照片后重试。"
        );
      }

      attachPhotos(extraction.preview, intake);
      const session = runtime.captureSessions.create(
        intake,
        extraction.preview,
        extraction.questions
      );

      return {
        extraction_id: session.extraction_id,
        preview: session.preview,
        questions: session.questions
      };
    }
  );

  r.post(
    "/api/capture/extract/:id/clarify",
    {
      schema: {
        tags: ["capture"],
        params: z.object({ id: z.string().min(1) }),
        body: CaptureClarifyInputSchema,
        response: {
          200: CaptureExtractionSchema,
          400: ApiErrorSchema,
          401: ApiErrorSchema,
          404: ApiErrorSchema,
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
          "AI 采集未开启，需要管理员完成 LLM 配置后才能使用。"
        );
      }

      const session = runtime.captureSessions.get(req.params.id);
      if (!session) {
        return sendApiError(
          reply,
          404,
          "NOT_FOUND",
          "Extraction session expired or not found; submit the intake again."
        );
      }

      const knownIds = new Set(session.questions.map((q) => q.id));
      const answers = req.body.answers.filter((a) => knownIds.has(a.id));
      if (answers.length === 0) {
        return sendApiError(
          reply,
          400,
          "VALIDATION_ERROR",
          "Answers did not match any open clarification questions."
        );
      }

      let extraction;
      try {
        extraction = await runCaptureExtraction({
          intake: session.intake,
          matcherCtx: loadMatcherContext(runtime),
          llmConfig,
          prior: { preview: session.preview, answers },
          fetchImpl: runtime.llmFetchImpl
        });
      } catch (err) {
        req.log.error(
          { err: err instanceof Error ? err.message : err },
          "capture clarification failed"
        );
        return sendApiError(reply, 502, "LLM_UNAVAILABLE", "AI 提取失败，请稍后再试或改用草稿。");
      }

      if (!extraction.preview.recipe.name && extraction.questions.length === 0) {
        return sendApiError(
          reply,
          422,
          "EXTRACTION_FAILED",
          "未能从输入中识别出菜谱，请补充文字或照片后重试。"
        );
      }

      attachPhotos(extraction.preview, session.intake);
      session.preview = extraction.preview;
      session.questions = extraction.questions;
      runtime.captureSessions.update(session);

      return {
        extraction_id: session.extraction_id,
        preview: session.preview,
        questions: session.questions
      };
    }
  );

  r.post(
    "/api/capture/save",
    {
      schema: {
        tags: ["capture"],
        body: CaptureSaveInputSchema,
        response: {
          200: RecipeDetailSchema,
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
        "capture_save",
        fingerprint
      );
      if (replay.status === "conflict") {
        return sendApiError(
          reply,
          409,
          "IDEMPOTENCY_CONFLICT",
          "request_id was already used with a different capture payload."
        );
      }
      if (replay.status === "replay") {
        return replay.body as z.infer<typeof RecipeDetailSchema>;
      }

      const now = new Date().toISOString();
      const recipeId = ulid();
      const body = req.body.recipe;
      const aiFields = req.body.ai_completed_fields;
      const sourceRawValue =
        body.source_raw === undefined || body.source_raw === null
          ? aiFields.length > 0
            ? { source: null, ai_completed_fields: aiFields }
            : null
          : aiFields.length > 0
            ? { source: body.source_raw, ai_completed_fields: aiFields }
            : body.source_raw;

      const saved = runtime.sqlite.transaction(() => {
        if (req.body.draft_id && req.body.draft_updated_at) {
          const draft = runtime.db
            .select({ updatedAt: drafts.updatedAt })
            .from(drafts)
            .where(and(eq(drafts.id, req.body.draft_id), inArray(drafts.ownerUserId, ctx.visibleUserIds)))
            .get();
          if (draft?.updatedAt !== req.body.draft_updated_at) return false;
        }

        for (const binding of req.body.alias_bindings) {
          runtime.db
            .insert(foodAliases)
            .values({
              alias: binding.alias.trim().toLowerCase(),
              foodId: binding.food_id,
              source: "user",
              unitName: binding.unit_name ?? null,
              gramsPerUnit: binding.grams_per_unit ?? null,
              inputState: binding.input_state ?? null,
              createdBy: ctx.member.id,
              createdAt: now
            })
            .onConflictDoUpdate({
              target: foodAliases.alias,
              set: {
                foodId: binding.food_id,
                source: "user",
                unitName: binding.unit_name ?? null,
                gramsPerUnit: binding.grams_per_unit ?? null,
                inputState: binding.input_state ?? null,
                createdBy: ctx.member.id
              }
            })
            .run();
        }

        runtime.db
          .insert(recipes)
          .values({
            id: recipeId,
            name: body.name,
            description: body.description,
            dishRole: body.dish_role,
            isAlcoholic: body.is_alcoholic ? 1 : 0,
            prepMinutes: body.prep_minutes ?? null,
            cookMinutes: body.cook_minutes ?? null,
            servings: body.servings,
            seasons: JSON.stringify(body.seasons),
            tags: JSON.stringify(body.tags),
            favorite: body.favorite ? 1 : 0,
            payload: JSON.stringify(body.payload),
            sourceName: body.source_name ?? null,
            sourceUrl: body.source_url ?? null,
            sourceRaw:
              sourceRawValue !== null ? JSON.stringify(sourceRawValue) : null,
            ownerUserId: ctx.member.id,
            seedKey: null,
            createdBy: ctx.member.id,
            createdAt: now,
            updatedAt: now
          })
          .run();

        for (let i = 0; i < body.ingredients.length; i++) {
          const ing = body.ingredients[i];
          if (!ing) continue;
          const foodId =
            ing.food_id !== undefined && ing.food_id !== null
              ? ing.food_id
              : resolveFoodIdForRawName(runtime.db, ing.raw_name);
          runtime.db
            .insert(recipeIngredients)
            .values({
              id: ulid(),
              recipeId,
              sort: ing.sort ?? i,
              foodId,
              rawName: ing.raw_name,
              rawAmountText: ing.raw_amount_text,
              rawUnit: ing.raw_unit,
              grams: ing.grams ?? null,
              inputState: ing.input_state,
              kcalPer100gOverride: ing.kcal_per_100g_override ?? null,
              groupLabel: ing.group_label ?? null,
              optional: ing.optional ? 1 : 0
            })
            .run();
        }

        for (let i = 0; i < body.photos.length; i++) {
          const photo = body.photos[i];
          if (!photo) continue;
          runtime.db
            .insert(recipePhotos)
            .values({
              id: ulid(),
              recipeId,
              webpPath: photo.webp_path,
              thumbPath: photo.thumb_path,
              width: photo.width,
              height: photo.height,
              sha256: photo.sha256,
              sort: photo.sort ?? i
            })
            .run();
        }

        if (req.body.draft_id) {
          runtime.db
            .delete(drafts)
            .where(and(eq(drafts.id, req.body.draft_id), inArray(drafts.ownerUserId, ctx.visibleUserIds)))
            .run();
        }

        const detail = loadRecipeDetail(runtime.db, recipeId, undefined, ctx.visibleUserIds)!;
        storeIdempotencyResult(
          runtime.sqlite,
          req.body.request_id,
          "capture_save",
          fingerprint,
          detail
        );
        return true;
      }).immediate();

      if (!saved) {
        return sendApiError(reply, 409, "VERSION_CONFLICT", "Draft changed or was deleted.", { field: "draft_updated_at" });
      }

      return loadRecipeDetail(runtime.db, recipeId, undefined, ctx.visibleUserIds)!;
    }
  );

  r.get(
    "/api/capture/drafts",
    {
      schema: {
        tags: ["capture"],
        querystring: z.object({ kind: DraftKindSchema.optional() }),
        response: {
          200: z.object({ items: z.array(DraftSchema) }),
          401: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const ctx = await requireFamilyMember(runtime.auth, runtime.db, req, reply);
      if (!ctx) return;

      const familyCondition = inArray(drafts.ownerUserId, ctx.visibleUserIds);
      const rows = req.query.kind
        ? runtime.db
            .select()
            .from(drafts)
            .where(and(familyCondition, eq(drafts.kind, req.query.kind)))
            .orderBy(desc(drafts.updatedAt))
            .all()
        : runtime.db
            .select()
            .from(drafts)
            .where(familyCondition)
            .orderBy(desc(drafts.updatedAt))
            .all();

      return { items: rows.map(toDraftDto) };
    }
  );

  r.post(
    "/api/capture/drafts",
    {
      schema: {
        tags: ["capture"],
        body: DraftCreateInputSchema,
        response: {
          200: DraftSchema,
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
          "capture_draft",
          fingerprint
        );
        if (replay.status === "conflict") {
          return sendApiError(
            reply,
            409,
            "IDEMPOTENCY_CONFLICT",
            "request_id reused with a different draft payload."
          );
        }
        if (replay.status === "replay") {
          return replay.body as Draft;
        }
      }

      const now = new Date().toISOString();
      const row = {
        id: ulid(),
        ownerUserId: ctx.member.id,
        kind: req.body.kind,
        name: req.body.name,
        narration: req.body.narration ?? null,
        sourceUrl: req.body.source_url ?? null,
        payload: req.body.payload ? JSON.stringify(req.body.payload) : null,
        createdBy: ctx.member.id,
        createdAt: now,
        updatedAt: now
      };

      const dto = toDraftDto(row);
      runtime.sqlite.transaction(() => {
        runtime.db.insert(drafts).values(row).run();
        if (requestId) {
          storeIdempotencyResult(
            runtime.sqlite,
            requestId,
            "capture_draft",
            fingerprint,
            dto
          );
        }
      })();

      return dto;
    }
  );

  r.get(
    "/api/capture/drafts/:id",
    {
      schema: {
        tags: ["capture"],
        params: z.object({ id: z.string().min(1) }),
        response: {
          200: DraftSchema,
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
        .from(drafts)
        .where(and(eq(drafts.id, req.params.id), inArray(drafts.ownerUserId, ctx.visibleUserIds)))
        .get();
      if (!row) {
        return sendApiError(reply, 404, "NOT_FOUND", "Draft not found.");
      }
      return toDraftDto(row);
    }
  );

  r.put(
    "/api/capture/drafts/:id",
    {
      schema: {
        tags: ["capture"],
        params: z.object({ id: z.string().min(1) }),
        body: DraftUpdateInputSchema,
        response: {
          200: DraftSchema,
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
          .from(drafts)
          .where(and(eq(drafts.id, req.params.id), inArray(drafts.ownerUserId, ctx.visibleUserIds)))
          .get();
        if (!existing) return "not_found";
        if (existing.updatedAt !== req.body.updated_at) return "conflict";

        runtime.db
          .update(drafts)
          .set({
            kind: req.body.kind ?? existing.kind,
            name: req.body.name ?? existing.name,
            narration:
              req.body.narration !== undefined
                ? req.body.narration
                : existing.narration,
            sourceUrl:
              req.body.source_url !== undefined
                ? req.body.source_url
                : existing.sourceUrl,
            payload:
              req.body.payload !== undefined
                ? req.body.payload
                  ? JSON.stringify(req.body.payload)
                  : null
                : existing.payload,
            updatedAt: now
          })
          .where(eq(drafts.id, existing.id))
          .run();
        return "ok";
      });

      const outcome = txn.immediate();
      if (outcome === "not_found") {
        return sendApiError(reply, 404, "NOT_FOUND", "Draft not found.");
      }
      if (outcome === "conflict") {
        const latest = runtime.db
          .select()
          .from(drafts)
          .where(and(eq(drafts.id, req.params.id), inArray(drafts.ownerUserId, ctx.visibleUserIds)))
          .get();
        return sendApiError(
          reply,
          409,
          "VERSION_CONFLICT",
          "Draft was modified by another family member.",
          { field: "updated_at", current: latest ? toDraftDto(latest) : null }
        );
      }

      const updated = runtime.db
        .select()
        .from(drafts)
        .where(and(eq(drafts.id, req.params.id), inArray(drafts.ownerUserId, ctx.visibleUserIds)))
        .get()!;
      return toDraftDto(updated);
    }
  );

  r.delete(
    "/api/capture/drafts/:id",
    {
      schema: {
        tags: ["capture"],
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
        .select({ id: drafts.id })
        .from(drafts)
        .where(and(eq(drafts.id, req.params.id), inArray(drafts.ownerUserId, ctx.visibleUserIds)))
        .get();
      if (!existing) {
        return sendApiError(reply, 404, "NOT_FOUND", "Draft not found.");
      }
      runtime.db.delete(drafts).where(eq(drafts.id, req.params.id)).run();
      return reply.status(204).send(null);
    }
  );
}
