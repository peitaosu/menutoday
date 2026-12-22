import { z } from "zod";

export const ErrorCodeSchema = z.enum([
  "VALIDATION_ERROR",
  "SEED_ALIAS_PROTECTED",
  "SEED_RECIPE_PROTECTED",
  "BACKUP_INVALID",
  "UNAUTHORIZED",
  "FAMILY_REQUIRED",
  "FORBIDDEN",
  "ALREADY_IN_FAMILY",
  "INVITATION_EXPIRED",
  "NOT_FOUND",
  "VERSION_CONFLICT",
  "IDEMPOTENCY_CONFLICT",
  "SHARE_EXPIRED",
  "PAYLOAD_TOO_LARGE",
  "FETCH_BLOCKED",
  "EXTRACTION_FAILED",
  "RATE_LIMITED",
  "FETCH_TIMEOUT",
  "LLM_NOT_CONFIGURED",
  "LLM_UNAVAILABLE",
  "INTERNAL_ERROR"
]);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

export const ApiErrorSchema = z.object({
  code: ErrorCodeSchema,
  message: z.string(),
  field: z.string().optional(),
  current: z.unknown().optional()
});
export type ApiError = z.infer<typeof ApiErrorSchema>;

export const PhotoDescriptorSchema = z.object({
  webp_path: z.string().min(1),
  thumb_path: z.string().min(1),
  width: z.int().min(1).max(1600),
  height: z.int().min(1).max(1600),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  sort: z.int().nonnegative().default(0)
});
export type PhotoDescriptor = z.infer<typeof PhotoDescriptorSchema>;

export const HealthResponseSchema = z.object({
  status: z.literal("ok"),
  db: z.literal("ok"),
  bootstrap_complete: z.boolean()
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;
