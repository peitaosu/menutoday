import { z } from "zod";
import {
  AliasSourceSchema,
  AllergenGroupSchema,
  DishRoleSchema,
  EntityIdSchema,
  IngredientStateSchema,
  MarketAisleSchema,
  PagodaGroupSchema,
  TimestampSchema
} from "./enums.js";

export const NutritionRowSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  kcal: z.number().nonnegative(),
  protein: z.number().nonnegative().nullable(),
  carbs: z.number().nonnegative().nullable(),
  fat: z.number().nonnegative().nullable(),
  sodium_mg: z.number().nonnegative().nullable(),
  edible_ratio: z.number().gt(0).lte(1),
  rehydration_factor: z.number().gte(1),
  density_g_per_ml: z.number().positive().nullable(),
  per_piece_g: z.number().positive().nullable(),
  source_code: z.string().min(1),
  source_url: z.string().min(1)
});
export type NutritionRow = z.infer<typeof NutritionRowSchema>;

export const CanonicalFoodSchema = z.object({
  id: EntityIdSchema,
  name: z.string().min(1),
  pagoda_group: PagodaGroupSchema,
  allergen_groups: z.array(AllergenGroupSchema),
  nutrition_id: z.string().nullable(),
  market_aisle: MarketAisleSchema,
  default_state: IngredientStateSchema
});
export type CanonicalFood = z.infer<typeof CanonicalFoodSchema>;

export const FoodAliasSchema = z.object({
  alias: z.string().min(1),
  food_id: EntityIdSchema,
  food_name: z.string().optional(),
  source: AliasSourceSchema,
  unit_name: z.string().nullable(),
  grams_per_unit: z.number().positive().nullable(),
  input_state: IngredientStateSchema.nullable(),
  created_by: z.string().nullable(),
  created_at: TimestampSchema
});
export type FoodAlias = z.infer<typeof FoodAliasSchema>;

export const FoodAliasUpsertInputSchema = z.object({
  alias: z.string().trim().min(1).max(120),
  food_id: EntityIdSchema,
  unit_name: z.string().trim().min(1).max(40).nullable().optional(),
  grams_per_unit: z.number().positive().nullable().optional(),
  input_state: IngredientStateSchema.nullable().optional()
});
export type FoodAliasUpsertInput = z.infer<typeof FoodAliasUpsertInputSchema>;

export const PantryItemSchema = z.object({
  id: EntityIdSchema,
  food_id: EntityIdSchema.nullable(),
  food_name: z.string().nullable().optional(),
  pagoda_group: PagodaGroupSchema.nullable().optional(),
  market_aisle: MarketAisleSchema.nullable().optional(),
  name: z.string().min(1),
  grams: z.number().positive().nullable(),
  updated_at: TimestampSchema
});
export type PantryItem = z.infer<typeof PantryItemSchema>;

export const PantryCreateInputSchema = z.object({
  food_id: EntityIdSchema.nullable().optional(),
  name: z.string().trim().min(1).max(120),
  grams: z.number().positive().nullable().optional()
});
export type PantryCreateInput = z.infer<typeof PantryCreateInputSchema>;

export const PantryUpdateInputSchema = z.object({
  food_id: EntityIdSchema.nullable().optional(),
  name: z.string().trim().min(1).max(120).optional(),
  grams: z.number().positive().nullable().optional()
});
export type PantryUpdateInput = z.infer<typeof PantryUpdateInputSchema>;

export const NutritionSourceRefSchema = z.object({
  source_code: z.string().min(1),
  source_url: z.string().min(1)
});
export type NutritionSourceRef = z.infer<typeof NutritionSourceRefSchema>;

export const NutritionEstimateSchema = z.object({
  complete: z.boolean(),
  label: z.enum(["参考估算", "部分估算"]),
  coverage_ratio: z.number().min(0).max(1),
  servings_basis: z.number().positive(),
  kcal: z.number().nonnegative().nullable(),
  protein_g: z.number().nonnegative().nullable(),
  carbs_g: z.number().nonnegative().nullable(),
  fat_g: z.number().nonnegative().nullable(),
  sodium_mg: z.number().nonnegative().nullable(),
  missing_ingredients: z.array(z.string()),
  sources: z.array(NutritionSourceRefSchema)
});
export type NutritionEstimate = z.infer<typeof NutritionEstimateSchema>;

export const NutritionSnapshotSchema = NutritionEstimateSchema.extend({
  dish_role: DishRoleSchema.optional(),
  pagoda_grams: z.partialRecord(PagodaGroupSchema, z.number().nonnegative()).optional()
});
export type NutritionSnapshot = z.infer<typeof NutritionSnapshotSchema>;

export const IngredientNutritionTraceSchema = z.object({
  ingredient_id: z.string(),
  raw_name: z.string(),
  resolved_food_name: z.string().nullable(),
  edible_grams: z.number().nonnegative().nullable(),
  kcal: z.number().nonnegative().nullable(),
  protein_g: z.number().nonnegative().nullable(),
  carbs_g: z.number().nonnegative().nullable(),
  fat_g: z.number().nonnegative().nullable(),
  sodium_mg: z.number().nonnegative().nullable(),
  status: z.enum([
    "resolved",
    "kcal_override_only",
    "unmatched_food",
    "unconvertible_amount",
    "optional_skipped"
  ])
});
export type IngredientNutritionTrace = z.infer<typeof IngredientNutritionTraceSchema>;

export const NutritionEstimateResponseSchema = NutritionEstimateSchema.extend({
  ingredients: z.array(IngredientNutritionTraceSchema)
});
export type NutritionEstimateResponse = z.infer<typeof NutritionEstimateResponseSchema>;
