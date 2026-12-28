import { z } from "zod";
import {
  AllergenGroupSchema,
  EntityIdSchema,
  LocalDateSchema,
  LogMealSlotSchema,
  MealSlotSchema,
  TimestampSchema
} from "./enums.js";
import { CapturePreviewSchema } from "./capture.js";
import { MealLogItemInputSchema } from "./log.js";

export function getHouseholdDate(timeZone: string, now = new Date()): string {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(now);
}

function isValidIanaTimezone(tz: string): boolean {
  try {
    Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export const LocationSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  label: z.string().trim().min(1).max(120)
});
export type Location = z.infer<typeof LocationSchema>;

export const SettingsPayloadSchema = z.object({
  exclusions: z.array(EntityIdSchema).default([]),
  allergens: z.array(AllergenGroupSchema).default([]),
  max_cook_minutes: z.int().min(1).max(360).nullable().default(45),
  avoid_days: z.int().min(0).max(60).default(14),
  kcal_target: z.int().min(800).max(15000).default(2000),
  adult_equivalent_factor: z.number().min(0.5).max(10).default(1.0),
  timezone: z
    .string()
    .refine(isValidIanaTimezone, "Invalid IANA timezone")
    .default("Asia/Shanghai"),
  location: LocationSchema.nullable().default(null),
  memory_enabled: z.boolean().default(false)
});
export type SettingsPayload = z.infer<typeof SettingsPayloadSchema>;

export const DEFAULT_SETTINGS: SettingsPayload = SettingsPayloadSchema.parse({});

export const AVATAR_STYLES = [
  "adventurer",
  "adventurer-neutral",
  "avataaars",
  "avataaars-neutral",
  "bears",
  "big-ears",
  "big-ears-neutral",
  "big-smile",
  "blobs",
  "bottts",
  "bottts-neutral",
  "cameo",
  "cats",
  "clay",
  "constellation",
  "critters",
  "croodles",
  "croodles-neutral",
  "cutouts",
  "disco",
  "dogs",
  "dylan",
  "fun-emoji",
  "gaze",
  "gaze-3d",
  "glass",
  "glyphs",
  "icons",
  "identicon",
  "initial-face",
  "initials",
  "jonna",
  "jonna-kids",
  "landscape",
  "line-face",
  "loops",
  "lorelei",
  "lorelei-neutral",
  "marbles",
  "micah",
  "miniavs",
  "moods",
  "notionists",
  "notionists-neutral",
  "open-peeps",
  "patchwork",
  "personas",
  "pixel-art",
  "pixel-art-neutral",
  "pixelbot",
  "planets",
  "rings",
  "shadows",
  "shape-face",
  "shape-grid",
  "shapes",
  "skyline",
  "slice",
  "sprouts",
  "squircles",
  "stack",
  "stripes",
  "thumbs",
  "toon-head",
  "triangles",
  "voxel-art",
  "voxel-bot",
  "waves",
  "weave"
] as const;
export type AvatarStyle = (typeof AVATAR_STYLES)[number];

export const AvatarChoiceSchema = z.object({
  avatar_style: z.enum(AVATAR_STYLES),
  avatar_seed: z.string().trim().min(1).max(100)
});
export type AvatarChoice = z.infer<typeof AvatarChoiceSchema>;

export const HouseholdMemberSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string().email(),
  avatar_style: z.enum(AVATAR_STYLES).nullable(),
  avatar_seed: z.string().max(100).nullable(),
  created_at: TimestampSchema
});
export type HouseholdMember = z.infer<typeof HouseholdMemberSchema>;

export const SettingsResponseSchema = z.object({
  settings: SettingsPayloadSchema,
  updated_at: TimestampSchema,
  members: z.array(HouseholdMemberSchema)
});
export type SettingsResponse = z.infer<typeof SettingsResponseSchema>;

export const SettingsUpdateInputSchema = SettingsPayloadSchema.extend({
  updated_at: TimestampSchema
});
export type SettingsUpdateInput = z.infer<typeof SettingsUpdateInputSchema>;

export const MemorySchema = z.object({
  id: EntityIdSchema,
  content: z.string().min(1),
  evidence_quote: z.string().min(1),
  active: z.boolean(),
  created_by: z.string().nullable(),
  created_at: TimestampSchema,
  updated_at: TimestampSchema
});
export type Memory = z.infer<typeof MemorySchema>;

export const MemoryCreateInputSchema = z.object({
  request_id: z.string().trim().min(1).max(128).optional(),
  content: z.string().trim().min(1).max(500),
  evidence_quote: z.string().trim().min(1).max(500),
  active: z.boolean().default(true)
});
export type MemoryCreateInput = z.infer<typeof MemoryCreateInputSchema>;

export const MemoryPatchInputSchema = z.object({
  content: z.string().trim().min(1).max(500).optional(),
  active: z.boolean().optional()
});
export type MemoryPatchInput = z.infer<typeof MemoryPatchInputSchema>;

export const AssistantMenuDraftSchema = z.object({
  date: LocalDateSchema,
  slots: z.object({
    breakfast: z.array(EntityIdSchema).max(4).default([]),
    lunch: z.array(EntityIdSchema).max(4).default([]),
    dinner: z.array(EntityIdSchema).max(4).default([])
  }),
  rationale: z.string()
});
export type AssistantMenuDraft = z.infer<typeof AssistantMenuDraftSchema>;

export const AssistantSwapDraftSchema = z.object({
  date: LocalDateSchema,
  slot: MealSlotSchema,
  replace_recipe_id: EntityIdSchema,
  with_recipe_id: EntityIdSchema,
  rationale: z.string()
});
export type AssistantSwapDraft = z.infer<typeof AssistantSwapDraftSchema>;

export const AssistantLogDraftSchema = z.object({
  date: LocalDateSchema,
  meal: LogMealSlotSchema,
  items: z.array(MealLogItemInputSchema).min(1)
});
export type AssistantLogDraft = z.infer<typeof AssistantLogDraftSchema>;

export const AssistantMemoryDraftSchema = z.object({
  content: z.string().trim().min(1).max(500),
  evidence_quote: z.string().trim().min(1).max(500)
});
export type AssistantMemoryDraft = z.infer<typeof AssistantMemoryDraftSchema>;

export const AssistantProposalSetSchema = z.object({
  menu_draft: AssistantMenuDraftSchema.optional(),
  swap_draft: AssistantSwapDraftSchema.optional(),
  capture_draft: CapturePreviewSchema.optional(),
  log_draft: AssistantLogDraftSchema.optional(),
  memory_drafts: z.array(AssistantMemoryDraftSchema).default([])
});
export type AssistantProposalSet = z.infer<typeof AssistantProposalSetSchema>;

export const AssistantJoinPointSchema = z.enum([
  "chat",
  "capture",
  "plan",
  "swap",
  "log",
  "review"
]);
export type AssistantJoinPoint = z.infer<typeof AssistantJoinPointSchema>;

export const AssistantChatInputSchema = z.object({
  message: z.string().trim().min(1).max(4000),
  context_date: LocalDateSchema.optional(),
  join_point: AssistantJoinPointSchema.default("chat")
});
export type AssistantChatInput = z.infer<typeof AssistantChatInputSchema>;

export const AssistantChatResponseSchema = z.object({
  reply: z.string(),
  menu_updated_at: TimestampSchema.optional(),
  proposals: AssistantProposalSetSchema,
  dropped_proposals_count: z.int().nonnegative()
});
export type AssistantChatResponse = z.infer<typeof AssistantChatResponseSchema>;

export const AssistantStatusResponseSchema = z.object({
  llm_configured: z.boolean(),
  memory_enabled: z.boolean()
});
export type AssistantStatusResponse = z.infer<typeof AssistantStatusResponseSchema>;

export const BackupPhotoEntrySchema = z.object({
  path: z.string().min(1),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  bytes: z.int().nonnegative()
});
export type BackupPhotoEntry = z.infer<typeof BackupPhotoEntrySchema>;

export const BackupManifestSchema = z.object({
  backup_format_version: z.literal(1),
  created_at: TimestampSchema,
  drizzle_migration_hash: z.string().min(1),
  included_tables: z.array(z.string().min(1)),
  table_counts: z.record(z.string(), z.int().nonnegative()),
  photos: z.array(BackupPhotoEntrySchema)
});
export type BackupManifest = z.infer<typeof BackupManifestSchema>;
