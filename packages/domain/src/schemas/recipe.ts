import { z } from "zod";
import {
  DishRoleSchema,
  EntityIdSchema,
  IngredientStateSchema,
  SeasonSchema,
  TimestampSchema
} from "./enums.js";
import { PhotoDescriptorSchema } from "./common.js";
import { NutritionEstimateSchema } from "./food.js";

export const RecipeStepSchema = z.object({
  step_no: z.int().min(1),
  group_label: z.string().min(1).optional(),
  instruction: z.string().trim().min(1),
  timer_seconds: z.int().positive().optional()
});
export type RecipeStep = z.infer<typeof RecipeStepSchema>;

export const RecipePayloadSchema = z.object({
  steps: z.array(RecipeStepSchema).min(1),
  notes: z.string().optional(),
  difficulty: z.int().min(1).max(5).optional()
});
export type RecipePayload = z.infer<typeof RecipePayloadSchema>;

export const RecipeIngredientInputSchema = z.object({
  food_id: EntityIdSchema.nullable().optional(),
  raw_name: z.string().trim().min(1).max(160),
  raw_amount_text: z.string().max(120).default(""),
  raw_unit: z.string().max(40).default(""),
  grams: z.number().positive().nullable().optional(),
  input_state: IngredientStateSchema.default("raw"),
  kcal_per_100g_override: z.number().nonnegative().nullable().optional(),
  group_label: z.string().max(80).nullable().optional(),
  optional: z.boolean().default(false),
  sort: z.int().nonnegative().optional()
});
export type RecipeIngredientInput = z.infer<typeof RecipeIngredientInputSchema>;

export const RecipeIngredientSchema = z.object({
  id: EntityIdSchema,
  recipe_id: EntityIdSchema,
  sort: z.int().nonnegative(),
  food_id: EntityIdSchema.nullable(),
  food_name: z.string().nullable().optional(),
  raw_name: z.string(),
  raw_amount_text: z.string(),
  raw_unit: z.string(),
  grams: z.number().positive().nullable(),
  input_state: IngredientStateSchema,
  kcal_per_100g_override: z.number().nonnegative().nullable(),
  group_label: z.string().nullable(),
  optional: z.boolean()
});
export type RecipeIngredient = z.infer<typeof RecipeIngredientSchema>;

export const RecipePhotoSchema = PhotoDescriptorSchema.extend({
  id: EntityIdSchema,
  recipe_id: EntityIdSchema
});
export type RecipePhoto = z.infer<typeof RecipePhotoSchema>;

export const RecipeSummarySchema = z.object({
  id: EntityIdSchema,
  read_only: z.boolean(),
  name: z.string(),
  description: z.string(),
  dish_role: DishRoleSchema,
  is_alcoholic: z.boolean(),
  prep_minutes: z.int().nonnegative().nullable(),
  cook_minutes: z.int().nonnegative().nullable(),
  servings: z.int().min(1),
  seasons: z.array(SeasonSchema),
  tags: z.array(z.string()),
  favorite: z.boolean(),
  source_name: z.string().nullable(),
  source_url: z.string().nullable(),
  cover_thumb: z.string().nullable(),
  updated_at: TimestampSchema
});
export type RecipeSummary = z.infer<typeof RecipeSummarySchema>;

export const RecipeDetailSchema = RecipeSummarySchema.extend({
  payload: RecipePayloadSchema,
  ingredients: z.array(RecipeIngredientSchema),
  photos: z.array(RecipePhotoSchema),
  nutrition: NutritionEstimateSchema,
  created_by: z.string().nullable(),
  created_at: TimestampSchema
});
export type RecipeDetail = z.infer<typeof RecipeDetailSchema>;

export const RecipeCreateInputSchema = z.object({
  name: z.string().trim().min(1).max(160),
  description: z.string().max(1000).default(""),
  dish_role: DishRoleSchema,
  is_alcoholic: z.boolean().default(false),
  prep_minutes: z.int().nonnegative().nullable().optional(),
  cook_minutes: z.int().nonnegative().nullable().optional(),
  servings: z.int().min(1).max(50).default(2),
  seasons: z.array(SeasonSchema).default([]),
  tags: z.array(z.string().trim().min(1).max(40)).default([]),
  favorite: z.boolean().default(false),
  payload: RecipePayloadSchema,
  ingredients: z.array(RecipeIngredientInputSchema).default([]),
  photos: z.array(PhotoDescriptorSchema).default([]),
  source_name: z.string().max(120).nullable().optional(),
  source_url: z.string().max(1000).nullable().optional(),
  source_raw: z.unknown().nullable().optional()
});
export type RecipeCreateInput = z.infer<typeof RecipeCreateInputSchema>;

export const RecipeUpdateInputSchema = RecipeCreateInputSchema.extend({
  updated_at: TimestampSchema
});
export type RecipeUpdateInput = z.infer<typeof RecipeUpdateInputSchema>;

export const RecipeListQuerySchema = z.object({
  q: z.string().optional(),
  dish_role: DishRoleSchema.optional(),
  tag: z.string().optional(),
  season: SeasonSchema.optional(),
  max_cook_minutes: z.coerce.number().int().positive().optional(),
  favorite: z
    .union([z.boolean(), z.enum(["true", "false"])])
    .transform((v) => (typeof v === "boolean" ? v : v === "true"))
    .optional(),
  meal_eligible: z
    .union([z.boolean(), z.enum(["true", "false"])])
    .transform((v) => (typeof v === "boolean" ? v : v === "true"))
    .optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(24)
});
export type RecipeListQuery = z.infer<typeof RecipeListQuerySchema>;

export const RecipeListResponseSchema = z.object({
  items: z.array(RecipeSummarySchema),
  next_cursor: z.string().nullable()
});
export type RecipeListResponse = z.infer<typeof RecipeListResponseSchema>;

export const RecipeFavoritePatchSchema = z.object({
  favorite: z.boolean()
});
export type RecipeFavoritePatch = z.infer<typeof RecipeFavoritePatchSchema>;

export const RecipeFavoriteResponseSchema = z.object({
  id: EntityIdSchema,
  favorite: z.boolean(),
  updated_at: TimestampSchema
});
export type RecipeFavoriteResponse = z.infer<typeof RecipeFavoriteResponseSchema>;
