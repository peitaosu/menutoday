import { z } from "zod";
import {
  AllergenGroupSchema,
  ClientEpochMsSchema,
  DishRoleSchema,
  EntityIdSchema,
  GenerateModeSchema,
  LocalDateSchema,
  MarketAisleSchema,
  MealSlotSchema,
  MenuStatusSchema,
  PagodaGroupSchema,
  TimestampSchema
} from "./enums.js";
import { NutritionEstimateSchema } from "./food.js";
import { RecipeIngredientSchema, RecipeStepSchema } from "./recipe.js";
import { ApiErrorSchema, PhotoDescriptorSchema } from "./common.js";

export const RecommendationReasonCodeSchema = z.enum([
  "ai",
  "pantry_hit",
  "slot_balance",
  "seasonal",
  "favorite",
  "rating",
  "weather",
  "quick_cook"
]);
export type RecommendationReasonCode = z.infer<typeof RecommendationReasonCodeSchema>;

export const RecommendationReasonSchema = z.object({
  code: RecommendationReasonCodeSchema,
  points: z.number(),
  label: z.string()
});
export type RecommendationReason = z.infer<typeof RecommendationReasonSchema>;

export const PagodaGroupBalanceSchema = z.object({
  pagoda_group: PagodaGroupSchema,
  actual_g: z.number().nonnegative(),
  target_min_g: z.number().nonnegative().nullable(),
  target_max_g: z.number().nonnegative().nullable(),
  status: z.enum(["low", "met", "high"])
});
export type PagodaGroupBalance = z.infer<typeof PagodaGroupBalanceSchema>;

export const DayBalanceSummarySchema = z.object({
  adult_equivalent_factor: z.number().positive(),
  kcal_total: z.number().nonnegative().nullable(),
  kcal_target: z.number().positive(),
  protein_g: z.number().nonnegative().nullable(),
  carbs_g: z.number().nonnegative().nullable(),
  fat_g: z.number().nonnegative().nullable(),
  sodium_mg: z.number().nonnegative().nullable(),
  sodium_limit_mg: z.number().positive(),
  dark_vegetable_ratio: z.number().min(0).max(1).nullable(),
  complete: z.boolean(),
  groups: z.array(PagodaGroupBalanceSchema),
  plan_score: z.number().min(0).max(100)
});
export type DayBalanceSummary = z.infer<typeof DayBalanceSummarySchema>;

export const MealPlanItemSchema = z.object({
  id: EntityIdSchema,
  slot: MealSlotSchema,
  recipe_id: EntityIdSchema,
  recipe_name: z.string(),
  dish_role: DishRoleSchema,
  cook_minutes: z.int().nonnegative().nullable(),
  servings: z.int().min(1),
  servings_override: z.number().positive().nullable(),
  cover_thumb: z.string().nullable(),
  sort: z.int().nonnegative(),
  reasons: z.array(RecommendationReasonSchema),
  nutrition: NutritionEstimateSchema
});
export type MealPlanItem = z.infer<typeof MealPlanItemSchema>;

export const ShareSummarySchema = z.object({
  token: z.string(),
  menu_version: z.int().min(1),
  expires_at: TimestampSchema.nullable(),
  created_at: TimestampSchema
});
export type ShareSummary = z.infer<typeof ShareSummarySchema>;

export const MenuDetailSchema = z.object({
  id: EntityIdSchema,
  date: LocalDateSchema,
  status: MenuStatusSchema,
  current_version: z.int().min(1),
  servings_scale: z.number().positive(),
  pinned_at: TimestampSchema.nullable(),
  updated_by: z.string().nullable(),
  updated_at: TimestampSchema,
  slots: z.object({
    breakfast: z.array(MealPlanItemSchema),
    lunch: z.array(MealPlanItemSchema),
    dinner: z.array(MealPlanItemSchema)
  }),
  balance: DayBalanceSummarySchema,
  active_share: ShareSummarySchema.nullable()
});
export type MenuDetail = z.infer<typeof MenuDetailSchema>;

export const AppliedConstraintsSchema = z.object({
  exclusions: z.array(EntityIdSchema),
  allergens: z.array(AllergenGroupSchema),
  max_cook_minutes: z.int().positive().nullable(),
  avoid_days: z.int().nonnegative()
});
export type AppliedConstraints = z.infer<typeof AppliedConstraintsSchema>;

export const MenuGetResponseSchema = z.object({
  menu: MenuDetailSchema.nullable(),
  active_constraints: AppliedConstraintsSchema
});
export type MenuGetResponse = z.infer<typeof MenuGetResponseSchema>;

export const MenuGenerateInputSchema = z.object({
  mode: GenerateModeSchema.default("balanced"),
  slots: z.array(MealSlotSchema).min(1).max(3).optional(),
  servings_scale: z.number().positive().max(20).optional(),
  use_up_food_ids: z.array(EntityIdSchema).optional(),
  max_cook_minutes_override: z.int().positive().max(360).optional(),
  updated_at: TimestampSchema.optional()
});
export type MenuGenerateInput = z.infer<typeof MenuGenerateInputSchema>;

export const MenuGenerateResponseSchema = z.object({
  menu: MenuDetailSchema,
  unsatisfied_constraints: z.array(z.string()),
  rationale: z.string()
});
export type MenuGenerateResponse = z.infer<typeof MenuGenerateResponseSchema>;

export const MenuGenerateConstraintErrorSchema = ApiErrorSchema.extend({
  code: z.literal("VALIDATION_ERROR"),
  field: z.literal("constraints"),
  unsatisfied_constraints: MenuGenerateResponseSchema.shape.unsatisfied_constraints
});

export const MenuSlotAssignmentSchema = z.object({
  recipe_id: EntityIdSchema,
  servings_override: z.number().positive().max(50).nullable().optional(),
  reasons: z.array(RecommendationReasonSchema).optional()
});
export type MenuSlotAssignment = z.infer<typeof MenuSlotAssignmentSchema>;

export const MenuUpdateInputSchema = z.object({
  servings_scale: z.number().positive().max(20).optional(),
  slots: z
    .object({
      breakfast: z.array(MenuSlotAssignmentSchema).max(4).optional(),
      lunch: z.array(MenuSlotAssignmentSchema).max(4).optional(),
      dinner: z.array(MenuSlotAssignmentSchema).max(4).optional()
    })
    .optional(),
  updated_at: TimestampSchema.optional()
});
export type MenuUpdateInput = z.infer<typeof MenuUpdateInputSchema>;

export const MenuPinInputSchema = z.object({
  updated_at: TimestampSchema
});
export type MenuPinInput = z.infer<typeof MenuPinInputSchema>;

export const MenuDeleteQuerySchema = z.object({
  updated_at: TimestampSchema
});

export const MenuSwapInputSchema = z.object({
  slot: MealSlotSchema,
  replace_recipe_id: EntityIdSchema,
  mode: GenerateModeSchema.default("smart"),
  with_recipe_id: EntityIdSchema.optional(),
  updated_at: TimestampSchema
});
export type MenuSwapInput = z.infer<typeof MenuSwapInputSchema>;

export const UnconvertibleAmountSchema = z.object({
  raw_amount_text: z.string(),
  raw_unit: z.string(),
  recipe_name: z.string()
});
export type UnconvertibleAmount = z.infer<typeof UnconvertibleAmountSchema>;

export const ShoppingItemSchema = z.object({
  food_key: z.string(),
  food_id: EntityIdSchema.nullable(),
  name: z.string(),
  market_aisle: MarketAisleSchema,
  total_grams: z.number().positive().nullable(),
  unconvertible: z.array(UnconvertibleAmountSchema),
  in_pantry: z.boolean(),
  checked: z.boolean(),
  client_ts: ClientEpochMsSchema,
  recipes: z.array(z.string())
});
export type ShoppingItem = z.infer<typeof ShoppingItemSchema>;

export const ShoppingAisleGroupSchema = z.object({
  market_aisle: MarketAisleSchema,
  label: z.string(),
  items: z.array(ShoppingItemSchema)
});
export type ShoppingAisleGroup = z.infer<typeof ShoppingAisleGroupSchema>;

export const ShoppingListResponseSchema = z.object({
  date: LocalDateSchema,
  menu_id: EntityIdSchema.nullable(),
  servings_scale: z.number().positive(),
  groups: z.array(ShoppingAisleGroupSchema)
});
export type ShoppingListResponse = z.infer<typeof ShoppingListResponseSchema>;

export const ShoppingCheckInputSchema = z.object({
  food_key: z.string().min(1).max(200),
  checked: z.boolean(),
  client_ts: ClientEpochMsSchema
});
export type ShoppingCheckInput = z.infer<typeof ShoppingCheckInputSchema>;

export const ShoppingChecksSyncInputSchema = z.object({
  checks: z.array(ShoppingCheckInputSchema).min(1).max(200)
});
export type ShoppingChecksSyncInput = z.infer<typeof ShoppingChecksSyncInputSchema>;

export const ShoppingCheckStateSchema = z.object({
  food_key: z.string(),
  checked: z.boolean(),
  client_ts: ClientEpochMsSchema,
  updated_by: z.string().nullable(),
  updated_at: TimestampSchema
});
export type ShoppingCheckState = z.infer<typeof ShoppingCheckStateSchema>;

export const ShoppingChecksSyncResponseSchema = z.object({
  date: LocalDateSchema,
  checks: z.array(ShoppingCheckStateSchema)
});
export type ShoppingChecksSyncResponse = z.infer<typeof ShoppingChecksSyncResponseSchema>;

export const SnapshotDishSchema = z.object({
  recipe_id: EntityIdSchema,
  name: z.string(),
  dish_role: DishRoleSchema,
  prep_minutes: z.int().nonnegative().nullable(),
  cook_minutes: z.int().nonnegative().nullable(),
  servings: z.number().positive(),
  ingredients: z.array(RecipeIngredientSchema),
  steps: z.array(RecipeStepSchema),
  photos: z.array(PhotoDescriptorSchema),
  source_name: z.string().nullable(),
  source_url: z.string().nullable(),
  nutrition: NutritionEstimateSchema
});
export type SnapshotDish = z.infer<typeof SnapshotDishSchema>;

export const MenuVersionSnapshotSchema = z.object({
  menu_id: EntityIdSchema,
  date: LocalDateSchema,
  version: z.int().min(1),
  servings_scale: z.number().positive(),
  pinned_at: TimestampSchema,
  balance: DayBalanceSummarySchema,
  slots: z.object({
    breakfast: z.array(SnapshotDishSchema),
    lunch: z.array(SnapshotDishSchema),
    dinner: z.array(SnapshotDishSchema)
  }),
  shopping_groups: z.array(ShoppingAisleGroupSchema)
});
export type MenuVersionSnapshot = z.infer<typeof MenuVersionSnapshotSchema>;

export const ShareActionInputSchema = z.object({
  action: z.enum(["create", "rotate", "revoke"]),
  expires_in_hours: z.int().min(1).max(8760).nullable().optional()
});
export type ShareActionInput = z.infer<typeof ShareActionInputSchema>;

export const ShareManageResponseSchema = z.object({
  share: ShareSummarySchema.nullable()
});
export type ShareManageResponse = z.infer<typeof ShareManageResponseSchema>;

export const PublicShareResponseSchema = z.object({
  token: z.string(),
  expires_at: TimestampSchema.nullable(),
  snapshot: MenuVersionSnapshotSchema
});
export type PublicShareResponse = z.infer<typeof PublicShareResponseSchema>;
