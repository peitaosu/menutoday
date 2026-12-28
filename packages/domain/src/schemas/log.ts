import { z } from "zod";
import {
  DishRoleSchema,
  EntityIdSchema,
  LocalDateSchema,
  LogMealSlotSchema,
  PagodaGroupSchema,
  TimestampSchema
} from "./enums.js";
import { NutritionSnapshotSchema } from "./food.js";

export const MealLogItemInputSchema = z.object({
  name: z.string().trim().min(1).max(160),
  recipe_id: EntityIdSchema.nullable().optional(),
  servings_eaten: z.number().positive().max(50).default(1),
  rating: z.int().min(1).max(5).nullable().optional(),
  note: z.string().max(500).nullable().optional()
});
export type MealLogItemInput = z.infer<typeof MealLogItemInputSchema>;

export const MealLogCreateBatchInputSchema = z.object({
  request_id: z.string().trim().min(1).max(128),
  date: LocalDateSchema,
  meal: LogMealSlotSchema,
  member_id: EntityIdSchema.optional(),
  items: z.array(MealLogItemInputSchema).min(1).max(20)
});
export type MealLogCreateBatchInput = z.infer<typeof MealLogCreateBatchInputSchema>;

export const MealLogSchema = z.object({
  id: EntityIdSchema,
  request_id: z.string().nullable(),
  member_id: z.string().nullable(),
  member_name: z.string().nullable().optional(),
  name: z.string(),
  recipe_id: EntityIdSchema.nullable(),
  date: LocalDateSchema,
  meal: LogMealSlotSchema,
  servings_eaten: z.number().positive(),
  rating: z.int().min(1).max(5).nullable(),
  note: z.string().nullable(),
  nutrition_snapshot: NutritionSnapshotSchema.nullable(),
  created_at: TimestampSchema,
  updated_at: TimestampSchema
});
export type MealLog = z.infer<typeof MealLogSchema>;

export const MealLogUpdateInputSchema = z.object({
  date: LocalDateSchema.optional(),
  meal: LogMealSlotSchema.optional(),
  servings_eaten: z.number().positive().max(50).optional(),
  rating: z.int().min(1).max(5).nullable().optional(),
  note: z.string().max(500).nullable().optional(),
  updated_at: TimestampSchema
});
export type MealLogUpdateInput = z.infer<typeof MealLogUpdateInputSchema>;

export const MealLogListQuerySchema = z.object({
  from: LocalDateSchema.optional(),
  to: LocalDateSchema.optional(),
  meal: LogMealSlotSchema.optional(),
  member_id: EntityIdSchema.optional(),
  recipe_id: EntityIdSchema.optional()
});
export type MealLogListQuery = z.infer<typeof MealLogListQuerySchema>;

export const DailyReviewPointSchema = z.object({
  date: LocalDateSchema,
  kcal: z.number().nonnegative().nullable(),
  protein_g: z.number().nonnegative().nullable(),
  carbs_g: z.number().nonnegative().nullable(),
  fat_g: z.number().nonnegative().nullable(),
  sodium_mg: z.number().nonnegative().nullable(),
  kcal_target: z.number().positive(),
  sodium_limit_mg: z.number().positive(),
  logs_count: z.int().nonnegative(),
  uncosted_count: z.int().nonnegative()
});
export type DailyReviewPoint = z.infer<typeof DailyReviewPointSchema>;

export const PagodaCoverageSummarySchema = z.object({
  pagoda_group: PagodaGroupSchema,
  avg_daily_g: z.number().nonnegative(),
  target_min_g: z.number().nonnegative().nullable(),
  target_max_g: z.number().nonnegative().nullable(),
  status: z.enum(["low", "met", "high"])
});
export type PagodaCoverageSummary = z.infer<typeof PagodaCoverageSummarySchema>;

export const TopDishStatSchema = z.object({
  name: z.string(),
  recipe_id: EntityIdSchema.nullable(),
  count: z.int().positive(),
  avg_rating: z.number().min(1).max(5).nullable()
});
export type TopDishStat = z.infer<typeof TopDishStatSchema>;

export const RatingTrendPointSchema = z.object({
  date: LocalDateSchema,
  avg_rating: z.number().min(1).max(5),
  rated_count: z.int().positive()
});
export type RatingTrendPoint = z.infer<typeof RatingTrendPointSchema>;

export const ReviewQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(90).default(14),
  end_date: LocalDateSchema.optional()
});
export type ReviewQuery = z.infer<typeof ReviewQuerySchema>;

export const ReviewResponseSchema = z.object({
  start_date: LocalDateSchema,
  end_date: LocalDateSchema,
  daily_totals: z.array(DailyReviewPointSchema),
  pagoda_coverage: z.array(PagodaCoverageSummarySchema),
  missing_pagoda_logs_count: z.int().nonnegative(),
  dish_role_counts: z.record(DishRoleSchema, z.int().nonnegative()),
  missing_dish_role_logs_count: z.int().nonnegative(),
  unique_dishes_count: z.int().nonnegative(),
  uncosted_logs_count: z.int().nonnegative(),
  top_dishes: z.array(TopDishStatSchema),
  rating_trend: z.array(RatingTrendPointSchema)
});
export type ReviewResponse = z.infer<typeof ReviewResponseSchema>;
