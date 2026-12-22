import { z } from "zod";
import { EntityIdSchema, TimestampSchema } from "./enums.js";
import { HouseholdMemberSchema } from "./settings.js";

export const FamilyRoleSchema = z.enum(["owner", "member"]);
export type FamilyRole = z.infer<typeof FamilyRoleSchema>;

export const FamilyNameInputSchema = z.object({
  name: z.string().trim().min(1).max(60)
});
export type FamilyNameInput = z.infer<typeof FamilyNameInputSchema>;

export const FamilyJoinInputSchema = z.object({
  token: z.string().trim().min(10).max(200)
});
export type FamilyJoinInput = z.infer<typeof FamilyJoinInputSchema>;

export const FamilyInvitationCreateInputSchema = z.object({
  expires_in_hours: z.int().min(1).max(8760).nullable().optional()
});
export type FamilyInvitationCreateInput = z.infer<
  typeof FamilyInvitationCreateInputSchema
>;

export const FamilyMemberSchema = HouseholdMemberSchema.extend({
  role: FamilyRoleSchema,
  joined_at: TimestampSchema
});
export type FamilyMember = z.infer<typeof FamilyMemberSchema>;

export const FamilyInfoSchema = z.object({
  id: EntityIdSchema,
  name: z.string().min(1),
  role: FamilyRoleSchema,
  created_at: TimestampSchema,
  members: z.array(FamilyMemberSchema)
});
export type FamilyInfo = z.infer<typeof FamilyInfoSchema>;

export const FamilyMeResponseSchema = z.object({
  family: FamilyInfoSchema.nullable()
});
export type FamilyMeResponse = z.infer<typeof FamilyMeResponseSchema>;

export const FamilyJoinResponseSchema = z.object({
  family: FamilyInfoSchema
});
export type FamilyJoinResponse = z.infer<typeof FamilyJoinResponseSchema>;

export const FamilyExitResponseSchema = z.object({
  family_deleted: z.boolean(),
  new_owner_id: z.string().nullable()
});
export type FamilyExitResponse = z.infer<typeof FamilyExitResponseSchema>;

export const FamilyInvitationSchema = z.object({
  id: EntityIdSchema,
  token: z.string().min(1),
  created_by: z.string().nullable(),
  created_at: TimestampSchema,
  expires_at: TimestampSchema.nullable(),
  revoked_at: TimestampSchema.nullable()
});
export type FamilyInvitation = z.infer<typeof FamilyInvitationSchema>;

export const FamilyInvitationListResponseSchema = z.object({
  invitations: z.array(FamilyInvitationSchema)
});
export type FamilyInvitationListResponse = z.infer<
  typeof FamilyInvitationListResponseSchema
>;

export const FamilyInvitePreviewSchema = z.object({
  family_name: z.string().min(1),
  expires_at: TimestampSchema.nullable(),
  valid: z.boolean()
});
export type FamilyInvitePreview = z.infer<typeof FamilyInvitePreviewSchema>;
