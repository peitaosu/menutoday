import { z } from "zod";
import {
  DishRoleSchema,
  DraftKindSchema,
  EntityIdSchema,
  IngredientStateSchema,
  SeasonSchema,
  TimestampSchema
} from "./enums.js";
import { PhotoDescriptorSchema } from "./common.js";
import { FoodAliasUpsertInputSchema } from "./food.js";
import {
  RecipeCreateInputSchema,
  RecipeStepSchema,
  RecipeSummarySchema
} from "./recipe.js";

export const CandidateFoodHintSchema = z.object({
  id: EntityIdSchema,
  name: z.string()
});
export type CandidateFoodHint = z.infer<typeof CandidateFoodHintSchema>;

export const PreviewIngredientSchema = z.object({
  raw_name: z.string(),
  raw_amount_text: z.string().default(""),
  raw_unit: z.string().default(""),
  grams: z.number().positive().nullable().default(null),
  input_state: IngredientStateSchema.default("raw"),
  group_label: z.string().nullable().default(null),
  optional: z.boolean().default(false),
  matched_food_id: EntityIdSchema.nullable().default(null),
  matched_food_name: z.string().nullable().optional(),
  confidence: z.enum(["exact", "fuzzy", "unmatched"]),
  candidate_foods: z.array(CandidateFoodHintSchema).default([])
});
export type PreviewIngredient = z.infer<typeof PreviewIngredientSchema>;

const CapturePhotosSchema = z.array(PhotoDescriptorSchema).max(5);

export const PartialRecipeDraftSchema = z.object({
  name: z.string().default(""),
  description: z.string().default(""),
  dish_role: DishRoleSchema.nullable().default(null),
  prep_minutes: z.int().nonnegative().nullable().default(null),
  cook_minutes: z.int().nonnegative().nullable().default(null),
  servings: z.int().min(1).nullable().default(null),
  seasons: z.array(SeasonSchema).default([]),
  tags: z.array(z.string()).default([]),
  steps: z.array(RecipeStepSchema).default([]),
  notes: z.string().optional(),
  photos: CapturePhotosSchema.default([]),
  source_name: z.string().nullable().default(null),
  source_url: z.string().nullable().default(null),
  source_raw: z.unknown().nullable().default(null)
});
export type PartialRecipeDraft = z.infer<typeof PartialRecipeDraftSchema>;

export const CapturePreviewSchema = z.object({
  recipe: PartialRecipeDraftSchema,
  ingredients: z.array(PreviewIngredientSchema),
  ai_completed_fields: z.array(z.string().min(1)).default([]),
  can_save_recipe: z.boolean()
});
export type CapturePreview = z.infer<typeof CapturePreviewSchema>;

export const CaptureClarifyKindSchema = z.enum([
  "servings",
  "dish_role",
  "ingredient",
  "steps",
  "free_text"
]);
export type CaptureClarifyKind = z.infer<typeof CaptureClarifyKindSchema>;

export const CaptureClarifyQuestionSchema = z.object({
  id: z.string().min(1).max(64),
  kind: CaptureClarifyKindSchema,
  question: z.string().min(1).max(500),
  options: z.array(z.string().min(1).max(120)).max(12).optional()
});
export type CaptureClarifyQuestion = z.infer<typeof CaptureClarifyQuestionSchema>;

export const CaptureExtractionSchema = z.object({
  extraction_id: z.string().min(1).max(128),
  preview: CapturePreviewSchema,
  questions: z.array(CaptureClarifyQuestionSchema).max(3)
});
export type CaptureExtraction = z.infer<typeof CaptureExtractionSchema>;

export const CaptureSearchInputSchema = z.object({
  query: z.string().trim().min(1).max(160)
});
export type CaptureSearchInput = z.infer<typeof CaptureSearchInputSchema>;

export const CaptureWebSourceSchema = z.object({
  title: z.string(),
  url: z.string().url(),
  source_name: z.string()
});
export type CaptureWebSource = z.infer<typeof CaptureWebSourceSchema>;

export const CaptureSearchResponseSchema = z.object({
  library_matches: z.array(RecipeSummarySchema),
  summarized_recipes: z.array(CapturePreviewSchema),
  web_sources: z.array(CaptureWebSourceSchema).default([])
});
export type CaptureSearchResponse = z.infer<typeof CaptureSearchResponseSchema>;

export const CaptureClarifyAnswerSchema = z.object({
  id: z.string().min(1).max(64),
  answer: z.string().trim().min(1).max(500)
});
export type CaptureClarifyAnswer = z.infer<typeof CaptureClarifyAnswerSchema>;

export const CaptureClarifyInputSchema = z.object({
  answers: z.array(CaptureClarifyAnswerSchema).min(1).max(3)
});
export type CaptureClarifyInput = z.infer<typeof CaptureClarifyInputSchema>;

export const CaptureExtractInputSchema = z.object({
  url: z.string().trim().url().optional(),
  text: z.string().max(40000).optional(),
  source_url: z.string().trim().url().optional(),
  photos: CapturePhotosSchema.default([]),
  prior: CaptureClarifyInputSchema.extend({ preview: CapturePreviewSchema }).optional()
});
export type CaptureExtractInput = z.infer<typeof CaptureExtractInputSchema>;

export const CaptureSaveInputSchema = z.object({
  request_id: z.string().trim().min(1).max(128),
  draft_id: EntityIdSchema.optional(),
  draft_updated_at: TimestampSchema.optional(),
  recipe: RecipeCreateInputSchema,
  alias_bindings: z.array(FoodAliasUpsertInputSchema).default([]),
  ai_completed_fields: z.array(z.string().min(1).max(40)).default([])
});
export type CaptureSaveInput = z.infer<typeof CaptureSaveInputSchema>;

export const DraftPayloadSchema = CapturePreviewSchema.partial().extend({
  photos: CapturePhotosSchema.optional(),
  questions: CaptureExtractionSchema.shape.questions.optional(),
  answers: z.array(CaptureClarifyAnswerSchema).max(3).optional(),
  alias_bindings: z.array(z.object({
    alias: z.string().min(1).max(160),
    food_id: EntityIdSchema.nullable()
  })).max(80).optional()
});
export type DraftPayload = z.infer<typeof DraftPayloadSchema>;

export const DraftSchema = z.object({
  id: EntityIdSchema,
  kind: DraftKindSchema,
  name: z.string(),
  narration: z.string().nullable(),
  source_url: z.string().nullable(),
  payload: DraftPayloadSchema.nullable(),
  created_by: z.string().nullable(),
  created_at: TimestampSchema,
  updated_at: TimestampSchema
});
export type Draft = z.infer<typeof DraftSchema>;

export const DraftCreateInputSchema = z.object({
  request_id: z.string().trim().min(1).max(128).optional(),
  kind: DraftKindSchema.default("recipe_idea"),
  name: z.string().trim().min(1).max(160),
  narration: z.string().max(40000).nullable().optional(),
  source_url: z.string().max(1000).nullable().optional(),
  payload: DraftPayloadSchema.nullable().optional()
});
export type DraftCreateInput = z.infer<typeof DraftCreateInputSchema>;

export const DraftUpdateInputSchema = z.object({
  kind: DraftKindSchema.optional(),
  name: z.string().trim().min(1).max(160).optional(),
  narration: z.string().max(40000).nullable().optional(),
  source_url: z.string().max(1000).nullable().optional(),
  payload: DraftPayloadSchema.nullable().optional(),
  updated_at: TimestampSchema
});
export type DraftUpdateInput = z.infer<typeof DraftUpdateInputSchema>;
