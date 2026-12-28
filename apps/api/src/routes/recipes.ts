import fs from "node:fs";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { and, eq, inArray, isNull, or } from "drizzle-orm";
import { ulid } from "ulid";
import {
  recipeIngredients,
  recipePhotos,
  recipes,
  searchRecipeIds
} from "@menu-today/db";
import {
  ApiErrorSchema,
  estimateRecipeNutrition,
  NutritionEstimateResponseSchema,
  PhotoDescriptorSchema,
  RecipeCreateInputSchema,
  RecipeDetailSchema,
  RecipeFavoritePatchSchema,
  RecipeFavoriteResponseSchema,
  RecipeListQuerySchema,
  RecipeListResponseSchema,
  RecipeUpdateInputSchema
} from "@menu-today/domain";
import { processAndStorePhoto, resolveSafePhotoPath } from "@menu-today/images";
import {
  loadNutritionContext,
  loadRecipeDetail,
  loadRecipeSummaryMap,
  requireFamilyMember,
  requireMember,
  resolveFoodIdForRawName,
  sendApiError,
  type AppRuntime
} from "../context.js";

const ALLOWED_IMAGE_MIME = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/avif"
]);

export async function registerRecipeRoutes(
  app: FastifyInstance,
  runtime: AppRuntime
): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    "/api/recipes",
    {
      schema: {
        tags: ["recipes"],
        querystring: RecipeListQuerySchema,
        response: {
          200: RecipeListResponseSchema,
          401: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const ctx = await requireFamilyMember(runtime.auth, runtime.db, req, reply);
      if (!ctx) return;

      const { ids, nextCursor } = searchRecipeIds(runtime.sqlite, {
        query: req.query.q,
        dishRole: req.query.dish_role,
        tag: req.query.tag,
        season: req.query.season,
        maxCookMinutes: req.query.max_cook_minutes,
        favorite: req.query.favorite,
        mealEligible: req.query.meal_eligible,
        cursor: req.query.cursor,
        limit: req.query.limit,
        ownerUserIds: ctx.visibleUserIds
      });

      const summaryMap = loadRecipeSummaryMap(runtime.db, ids, ctx.visibleUserIds);
      const items = ids
        .map((id) => summaryMap.get(id))
        .filter((item): item is NonNullable<typeof item> => item !== undefined);

      return { items, next_cursor: nextCursor };
    }
  );

  r.post(
    "/api/recipes",
    {
      schema: {
        tags: ["recipes"],
        body: RecipeCreateInputSchema,
        response: {
          201: RecipeDetailSchema,
          401: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const ctx = await requireFamilyMember(runtime.auth, runtime.db, req, reply);
      if (!ctx) return;

      const body = req.body;
      const now = new Date().toISOString();
      const recipeId = ulid();

      runtime.sqlite.transaction(() => {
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
              body.source_raw !== undefined && body.source_raw !== null
                ? JSON.stringify(body.source_raw)
                : null,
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
      })();

      const detail = loadRecipeDetail(runtime.db, recipeId, undefined, ctx.visibleUserIds);
      return reply.status(201).send(detail!);
    }
  );

  r.get(
    "/api/recipes/:id",
    {
      schema: {
        tags: ["recipes"],
        params: z.object({ id: z.string().min(1) }),
        response: {
          200: RecipeDetailSchema,
          401: ApiErrorSchema,
          404: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const ctx = await requireFamilyMember(runtime.auth, runtime.db, req, reply);
      if (!ctx) return;

      const detail = loadRecipeDetail(runtime.db, req.params.id, undefined, ctx.visibleUserIds);
      if (!detail) {
        return sendApiError(reply, 404, "NOT_FOUND", "Recipe not found.");
      }
      return detail;
    }
  );

  r.put(
    "/api/recipes/:id",
    {
      schema: {
        tags: ["recipes"],
        params: z.object({ id: z.string().min(1) }),
        body: RecipeUpdateInputSchema,
        response: {
          200: RecipeDetailSchema,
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

      const body = req.body;
      const recipeId = req.params.id;
      const now = new Date().toISOString();

      const txn = runtime.sqlite.transaction(
        (): "not_found" | "protected" | "conflict" | "ok" => {
          const existing = runtime.db
            .select()
            .from(recipes)
            .where(
              and(
                eq(recipes.id, recipeId),
                or(
                  isNull(recipes.ownerUserId),
                  inArray(recipes.ownerUserId, ctx.visibleUserIds)
                )
              )
            )
            .get();

          if (!existing) {
            return "not_found";
          }
          if (existing.ownerUserId === null) {
            return "protected";
          }
          if (existing.updatedAt !== body.updated_at) {
            return "conflict";
          }

        runtime.db
          .update(recipes)
          .set({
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
              body.source_raw !== undefined
                ? body.source_raw !== null
                  ? JSON.stringify(body.source_raw)
                  : null
                : existing.sourceRaw,
            updatedAt: now
          })
          .where(eq(recipes.id, recipeId))
          .run();

        runtime.db
          .delete(recipeIngredients)
          .where(eq(recipeIngredients.recipeId, recipeId))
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

        runtime.db
          .delete(recipePhotos)
          .where(eq(recipePhotos.recipeId, recipeId))
          .run();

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
        return "ok";
      });

      const outcome = txn.immediate();

      if (outcome === "not_found") {
        return sendApiError(reply, 404, "NOT_FOUND", "Recipe not found.");
      }
      if (outcome === "protected") {
        return sendApiError(
          reply,
          400,
          "SEED_RECIPE_PROTECTED",
          "Seed recipes are read-only; duplicate it to make changes."
        );
      }
      if (outcome === "conflict") {
        const current = loadRecipeDetail(runtime.db, recipeId, undefined, ctx.visibleUserIds);
        return sendApiError(
          reply,
          409,
          "VERSION_CONFLICT",
          "Recipe was modified by another family member.",
          { field: "updated_at", current }
        );
      }

      return loadRecipeDetail(runtime.db, recipeId, undefined, ctx.visibleUserIds)!;
    }
  );

  r.delete(
    "/api/recipes/:id",
    {
      schema: {
        tags: ["recipes"],
        params: z.object({ id: z.string().min(1) }),
        response: {
          204: z.null(),
          400: ApiErrorSchema,
          401: ApiErrorSchema,
          404: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const ctx = await requireFamilyMember(runtime.auth, runtime.db, req, reply);
      if (!ctx) return;

      const existing = runtime.db
        .select({ id: recipes.id, ownerUserId: recipes.ownerUserId })
        .from(recipes)
        .where(
          and(
            eq(recipes.id, req.params.id),
            or(
              isNull(recipes.ownerUserId),
              inArray(recipes.ownerUserId, ctx.visibleUserIds)
            )
          )
        )
        .get();
      if (!existing) {
        return sendApiError(reply, 404, "NOT_FOUND", "Recipe not found.");
      }
      if (existing.ownerUserId === null) {
        return sendApiError(
          reply,
          400,
          "SEED_RECIPE_PROTECTED",
          "Seed recipes are read-only and cannot be deleted."
        );
      }

      runtime.db.delete(recipes).where(eq(recipes.id, req.params.id)).run();
      return reply.status(204).send(null);
    }
  );

  r.patch(
    "/api/recipes/:id/favorite",
    {
      schema: {
        tags: ["recipes"],
        params: z.object({ id: z.string().min(1) }),
        body: RecipeFavoritePatchSchema,
        response: {
          200: RecipeFavoriteResponseSchema,
          400: ApiErrorSchema,
          401: ApiErrorSchema,
          404: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const ctx = await requireFamilyMember(runtime.auth, runtime.db, req, reply);
      if (!ctx) return;

      const existing = runtime.db
        .select({ id: recipes.id, ownerUserId: recipes.ownerUserId })
        .from(recipes)
        .where(
          and(
            eq(recipes.id, req.params.id),
            or(
              isNull(recipes.ownerUserId),
              inArray(recipes.ownerUserId, ctx.visibleUserIds)
            )
          )
        )
        .get();
      if (!existing) {
        return sendApiError(reply, 404, "NOT_FOUND", "Recipe not found.");
      }
      if (existing.ownerUserId === null) {
        return sendApiError(
          reply,
          400,
          "SEED_RECIPE_PROTECTED",
          "Seed recipes are read-only; favorite your own copy instead."
        );
      }

      const now = new Date().toISOString();
      runtime.db
        .update(recipes)
        .set({ favorite: req.body.favorite ? 1 : 0, updatedAt: now })
        .where(eq(recipes.id, req.params.id))
        .run();

      return {
        id: req.params.id,
        favorite: req.body.favorite,
        updated_at: now
      };
    }
  );

  r.post(
    "/api/photos",
    {
      schema: {
        tags: ["recipes"],
        response: {
          201: z.object({ photos: z.array(PhotoDescriptorSchema) }),
          400: ApiErrorSchema,
          401: ApiErrorSchema,
          413: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const member = await requireMember(runtime.auth, req, reply);
      if (!member) return;

      const parts = req.files({ limits: { files: 20, fileSize: 15 * 1024 * 1024 } });
      const results = [];
      let idx = 0;

      for await (const part of parts) {
        if (!ALLOWED_IMAGE_MIME.has(part.mimetype)) {
          return sendApiError(
            reply,
            400,
            "VALIDATION_ERROR",
            `Unsupported image MIME type: ${part.mimetype}`
          );
        }
        const buffer = await part.toBuffer();
        const processed = await processAndStorePhoto(buffer, runtime.photosDir);
        results.push({ ...processed, sort: idx++ });
      }

      if (results.length === 0) {
        return sendApiError(reply, 400, "VALIDATION_ERROR", "No image files provided.");
      }

      return reply.status(201).send({ photos: results });
    }
  );

  r.get(
    "/api/photos/:year/:file",
    {
      schema: {
        tags: ["recipes"],
        params: z.object({
          year: z.string().regex(/^\d{4}$/),
          file: z.string().regex(/^[a-f0-9]{64}(_thumb)?\.webp$/)
        })
      }
    },
    async (req, reply) => {
      const resolved = resolveSafePhotoPath(
        runtime.photosDir,
        req.params.year,
        req.params.file
      );
      if (!resolved || !fs.existsSync(resolved)) {
        return sendApiError(reply, 404, "NOT_FOUND", "Photo not found.");
      }
      reply.header("Content-Type", "image/webp");
      reply.header("Cache-Control", "public, max-age=31536000, immutable");
      return reply.send(fs.createReadStream(resolved));
    }
  );

  r.get(
    "/api/nutrition/estimate",
    {
      schema: {
        tags: ["nutrition"],
        querystring: z.object({
          recipe_id: z.string().min(1),
          servings: z.coerce.number().positive().optional()
        }),
        response: {
          200: NutritionEstimateResponseSchema,
          401: ApiErrorSchema,
          404: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const ctx = await requireFamilyMember(runtime.auth, runtime.db, req, reply);
      if (!ctx) return;

      const nutCtx = loadNutritionContext(runtime.db);
      const detail = loadRecipeDetail(
        runtime.db,
        req.query.recipe_id,
        nutCtx,
        ctx.visibleUserIds
      );
      if (!detail) {
        return sendApiError(reply, 404, "NOT_FOUND", "Recipe not found.");
      }

      return estimateRecipeNutrition(
        detail.ingredients,
        detail.servings,
        req.query.servings ?? detail.servings,
        nutCtx
      );
    }
  );
}
