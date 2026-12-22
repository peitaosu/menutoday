import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { and, eq, inArray } from "drizzle-orm";
import { ulid } from "ulid";
import { canonicalFoods, foodAliases, pantry } from "@menu-today/db";
import {
  AliasSourceSchema,
  ApiErrorSchema,
  CanonicalFoodSchema,
  FoodAliasSchema,
  FoodAliasUpsertInputSchema,
  PagodaGroupSchema,
  PantryCreateInputSchema,
  PantryItemSchema,
  PantryUpdateInputSchema,
  type CanonicalFood,
  type IngredientState
} from "@menu-today/domain";
import {
  requireFamilyMember,
  requireMember,
  sendApiError,
  type AppRuntime
} from "../context.js";

export async function registerFoodRoutes(
  app: FastifyInstance,
  runtime: AppRuntime
): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    "/api/foods",
    {
      schema: {
        tags: ["foods"],
        querystring: z.object({
          q: z.string().optional(),
          pagoda_group: PagodaGroupSchema.optional(),
          limit: z.coerce.number().int().min(1).max(200).default(50)
        }),
        response: {
          200: z.object({ items: z.array(CanonicalFoodSchema) }),
          401: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const member = await requireMember(runtime.auth, req, reply);
      if (!member) return;

      const rows = runtime.db.select().from(canonicalFoods).all();
      const qLower = req.query.q?.trim().toLowerCase() ?? "";
      const filtered: CanonicalFood[] = [];

      for (const f of rows) {
        if (req.query.pagoda_group && f.pagodaGroup !== req.query.pagoda_group) {
          continue;
        }
        if (qLower && !f.name.toLowerCase().includes(qLower) && !f.id.includes(qLower)) {
          continue;
        }
        filtered.push({
          id: f.id,
          name: f.name,
          pagoda_group: f.pagodaGroup as CanonicalFood["pagoda_group"],
          allergen_groups: JSON.parse(f.allergenGroups),
          nutrition_id: f.nutritionId,
          market_aisle: f.marketAisle as CanonicalFood["market_aisle"],
          default_state: f.defaultState as IngredientState
        });
        if (filtered.length >= req.query.limit) break;
      }

      return { items: filtered };
    }
  );

  r.get(
    "/api/foods/aliases",
    {
      schema: {
        tags: ["foods"],
        querystring: z.object({
          source: AliasSourceSchema.optional(),
          q: z.string().optional()
        }),
        response: {
          200: z.object({ items: z.array(FoodAliasSchema) }),
          401: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const member = await requireMember(runtime.auth, req, reply);
      if (!member) return;

      const foods = runtime.db.select().from(canonicalFoods).all();
      const foodNames = new Map(foods.map((f) => [f.id, f.name]));
      const rows = runtime.db.select().from(foodAliases).all();
      const qLower = req.query.q?.trim().toLowerCase() ?? "";

      const items = rows
        .filter((row) => {
          if (req.query.source && row.source !== req.query.source) return false;
          if (qLower) {
            const fname = (foodNames.get(row.foodId) ?? "").toLowerCase();
            if (!row.alias.includes(qLower) && !fname.includes(qLower)) return false;
          }
          return true;
        })
        .map((row) => ({
          alias: row.alias,
          food_id: row.foodId,
          food_name: foodNames.get(row.foodId),
          source: row.source as "seed" | "user",
          unit_name: row.unitName,
          grams_per_unit: row.gramsPerUnit,
          input_state: (row.inputState as IngredientState | null) ?? null,
          created_by: row.createdBy,
          created_at: row.createdAt
        }));

      return { items };
    }
  );

  r.post(
    "/api/foods/aliases",
    {
      schema: {
        tags: ["foods"],
        body: FoodAliasUpsertInputSchema,
        response: {
          200: FoodAliasSchema,
          401: ApiErrorSchema,
          404: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const member = await requireMember(runtime.auth, req, reply);
      if (!member) return;

      const food = runtime.db
        .select()
        .from(canonicalFoods)
        .where(eq(canonicalFoods.id, req.body.food_id))
        .get();
      if (!food) {
        return sendApiError(reply, 404, "NOT_FOUND", "Canonical food not found.");
      }

      const normalizedAlias = req.body.alias.trim().toLowerCase();
      const now = new Date().toISOString();

      runtime.db
        .insert(foodAliases)
        .values({
          alias: normalizedAlias,
          foodId: food.id,
          source: "user",
          unitName: req.body.unit_name ?? null,
          gramsPerUnit: req.body.grams_per_unit ?? null,
          inputState: req.body.input_state ?? null,
          createdBy: member.id,
          createdAt: now
        })
        .onConflictDoUpdate({
          target: foodAliases.alias,
          set: {
            foodId: food.id,
            source: "user",
            unitName: req.body.unit_name ?? null,
            gramsPerUnit: req.body.grams_per_unit ?? null,
            inputState: req.body.input_state ?? null,
            createdBy: member.id
          }
        })
        .run();

      const saved = runtime.db
        .select()
        .from(foodAliases)
        .where(eq(foodAliases.alias, normalizedAlias))
        .get()!;

      return {
        alias: saved.alias,
        food_id: saved.foodId,
        food_name: food.name,
        source: saved.source as "seed" | "user",
        unit_name: saved.unitName,
        grams_per_unit: saved.gramsPerUnit,
        input_state: (saved.inputState as IngredientState | null) ?? null,
        created_by: saved.createdBy,
        created_at: saved.createdAt
      };
    }
  );

  r.delete(
    "/api/foods/aliases",
    {
      schema: {
        tags: ["foods"],
        querystring: z.object({ alias: z.string().min(1) }),
        response: {
          204: z.null(),
          400: ApiErrorSchema,
          401: ApiErrorSchema,
          404: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const member = await requireMember(runtime.auth, req, reply);
      if (!member) return;

      const normalizedAlias = req.query.alias.trim().toLowerCase();
      const existing = runtime.db
        .select()
        .from(foodAliases)
        .where(eq(foodAliases.alias, normalizedAlias))
        .get();

      if (!existing) {
        return sendApiError(reply, 404, "NOT_FOUND", "Alias not found.");
      }
      if (existing.source === "seed") {
        return sendApiError(
          reply,
          400,
          "SEED_ALIAS_PROTECTED",
          "Seed aliases cannot be deleted."
        );
      }

      runtime.db
        .delete(foodAliases)
        .where(eq(foodAliases.alias, normalizedAlias))
        .run();
      return reply.status(204).send(null);
    }
  );

  r.get(
    "/api/pantry",
    {
      schema: {
        tags: ["pantry"],
        response: {
          200: z.object({ items: z.array(PantryItemSchema) }),
          401: ApiErrorSchema,
          403: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const ctx = await requireFamilyMember(runtime.auth, runtime.db, req, reply);
      if (!ctx) return;

      const foods = runtime.db.select().from(canonicalFoods).all();
      const foodMap = new Map(foods.map((f) => [f.id, f]));
      const rows = runtime.db
        .select()
        .from(pantry)
        .where(inArray(pantry.ownerUserId, ctx.visibleUserIds))
        .all();

      return {
        items: rows.map((row) => {
          const food = row.foodId ? foodMap.get(row.foodId) : undefined;
          return {
            id: row.id,
            food_id: row.foodId,
            food_name: food?.name ?? null,
            pagoda_group: (food?.pagodaGroup as CanonicalFood["pagoda_group"]) ?? null,
            market_aisle: (food?.marketAisle as CanonicalFood["market_aisle"]) ?? null,
            name: row.name,
            grams: row.grams,
            updated_at: row.updatedAt
          };
        })
      };
    }
  );

  r.post(
    "/api/pantry",
    {
      schema: {
        tags: ["pantry"],
        body: PantryCreateInputSchema,
        response: {
          201: PantryItemSchema,
          401: ApiErrorSchema,
          403: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const ctx = await requireFamilyMember(runtime.auth, runtime.db, req, reply);
      if (!ctx) return;

      const now = new Date().toISOString();
      const foodId = req.body.food_id ?? null;

      if (foodId) {
        const existing = runtime.db
          .select()
          .from(pantry)
          .where(and(eq(pantry.ownerUserId, ctx.member.id), eq(pantry.foodId, foodId)))
          .get();
        if (existing) {
          runtime.db
            .update(pantry)
            .set({
              name: req.body.name,
              grams: req.body.grams ?? existing.grams,
              updatedAt: now
            })
            .where(eq(pantry.id, existing.id))
            .run();

          return reply.status(201).send({
            id: existing.id,
            food_id: existing.foodId,
            name: req.body.name,
            grams: req.body.grams ?? existing.grams,
            updated_at: now
          });
        }
      }

      const id = ulid();
      runtime.db
        .insert(pantry)
        .values({
          id,
          ownerUserId: ctx.member.id,
          foodId,
          name: req.body.name,
          grams: req.body.grams ?? null,
          updatedAt: now
        })
        .run();

      return reply.status(201).send({
        id,
        food_id: foodId,
        name: req.body.name,
        grams: req.body.grams ?? null,
        updated_at: now
      });
    }
  );

  r.put(
    "/api/pantry/:id",
    {
      schema: {
        tags: ["pantry"],
        params: z.object({ id: z.string().min(1) }),
        body: PantryUpdateInputSchema,
        response: {
          200: PantryItemSchema,
          401: ApiErrorSchema,
          403: ApiErrorSchema,
          404: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const ctx = await requireFamilyMember(runtime.auth, runtime.db, req, reply);
      if (!ctx) return;

      const existing = runtime.db
        .select()
        .from(pantry)
        .where(and(eq(pantry.id, req.params.id), eq(pantry.ownerUserId, ctx.member.id)))
        .get();
      if (!existing) {
        return sendApiError(reply, 404, "NOT_FOUND", "Pantry item not found.");
      }

      const now = new Date().toISOString();
      const nextFoodId =
        req.body.food_id !== undefined ? req.body.food_id : existing.foodId;
      const nextName = req.body.name ?? existing.name;
      const nextGrams =
        req.body.grams !== undefined ? req.body.grams : existing.grams;

      runtime.db
        .update(pantry)
        .set({
          foodId: nextFoodId,
          name: nextName,
          grams: nextGrams,
          updatedAt: now
        })
        .where(eq(pantry.id, existing.id))
        .run();

      return {
        id: existing.id,
        food_id: nextFoodId,
        name: nextName,
        grams: nextGrams,
        updated_at: now
      };
    }
  );

  r.delete(
    "/api/pantry/:id",
    {
      schema: {
        tags: ["pantry"],
        params: z.object({ id: z.string().min(1) }),
        response: {
          204: z.null(),
          401: ApiErrorSchema,
          403: ApiErrorSchema,
          404: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const ctx = await requireFamilyMember(runtime.auth, runtime.db, req, reply);
      if (!ctx) return;

      const existing = runtime.db
        .select({ id: pantry.id })
        .from(pantry)
        .where(and(eq(pantry.id, req.params.id), eq(pantry.ownerUserId, ctx.member.id)))
        .get();
      if (!existing) {
        return sendApiError(reply, 404, "NOT_FOUND", "Pantry item not found.");
      }

      runtime.db.delete(pantry).where(eq(pantry.id, req.params.id)).run();
      return reply.status(204).send(null);
    }
  );
}
