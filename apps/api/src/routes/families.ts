import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { and, asc, eq, gt, isNull, or } from "drizzle-orm";
import { ulid } from "ulid";
import {
  familyMembers,
  families,
  invitations,
  settings as settingsTable,
  users
} from "@menu-today/db";
import {
  ApiErrorSchema,
  DEFAULT_SETTINGS,
  FamilyExitResponseSchema,
  FamilyInvitationCreateInputSchema,
  FamilyInvitationListResponseSchema,
  FamilyInvitationSchema,
  FamilyInvitePreviewSchema,
  FamilyJoinInputSchema,
  FamilyJoinResponseSchema,
  FamilyMeResponseSchema,
  FamilyNameInputSchema
} from "@menu-today/domain";
import {
  requireFamilyMember,
  requireMember,
  sendApiError,
  type AppRuntime
} from "../context.js";

function generateInvitationToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

function invitationIsValid(row: {
  expiresAt: string | null;
  revokedAt: string | null;
}): boolean {
  const now = new Date().toISOString();
  if (row.revokedAt !== null) return false;
  return row.expiresAt === null || row.expiresAt > now;
}

function isUniqueConstraintError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: string }).code === "SQLITE_CONSTRAINT_UNIQUE"
  );
}

export async function registerFamilyRoutes(
  app: FastifyInstance,
  runtime: AppRuntime
): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();

  const loadFamilyInfo = (familyId: string, role: "owner" | "member") => {
    const family = runtime.db
      .select()
      .from(families)
      .where(eq(families.id, familyId))
      .get();
    if (!family) return null;

    const memberRows = runtime.db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        avatarStyle: users.avatarStyle,
        avatarSeed: users.avatarSeed,
        createdAt: users.createdAt,
        role: familyMembers.role,
        joinedAt: familyMembers.joinedAt
      })
      .from(familyMembers)
      .innerJoin(users, eq(users.id, familyMembers.userId))
      .where(eq(familyMembers.familyId, familyId))
      .orderBy(asc(familyMembers.joinedAt), asc(users.id))
      .all();

    return {
      id: family.id,
      name: family.name,
      role,
      created_at: family.createdAt,
      members: memberRows.map((m) => ({
        id: m.id,
        name: m.name,
        email: m.email,
        avatar_style: m.avatarStyle,
        avatar_seed: m.avatarSeed,
        created_at: m.createdAt,
        role: m.role,
        joined_at: m.joinedAt
      }))
    };
  };

  r.get(
    "/api/families/me",
    {
      schema: {
        tags: ["families"],
        response: {
          200: FamilyMeResponseSchema,
          401: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const member = await requireMember(runtime.auth, req, reply);
      if (!member) return;

      const membership = runtime.db
        .select()
        .from(familyMembers)
        .where(eq(familyMembers.userId, member.id))
        .get();
      if (!membership) {
        return { family: null };
      }

      return {
        family: loadFamilyInfo(membership.familyId, membership.role)
      };
    }
  );

  r.post(
    "/api/families",
    {
      schema: {
        tags: ["families"],
        body: FamilyNameInputSchema,
        response: {
          201: FamilyJoinResponseSchema,
          401: ApiErrorSchema,
          409: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const member = await requireMember(runtime.auth, req, reply);
      if (!member) return;

      const existing = runtime.db
        .select({ familyId: familyMembers.familyId })
        .from(familyMembers)
        .where(eq(familyMembers.userId, member.id))
        .get();
      if (existing) {
        return sendApiError(
          reply,
          409,
          "ALREADY_IN_FAMILY",
          "Exit your current family before creating a new one."
        );
      }

      const now = new Date().toISOString();
      const familyId = ulid();

      try {
        runtime.sqlite.transaction(() => {
          runtime.db
            .insert(families)
            .values({
              id: familyId,
              name: req.body.name,
              createdBy: member.id,
              createdAt: now,
              updatedAt: now
            })
            .run();
          runtime.db
            .insert(familyMembers)
            .values({
              familyId,
              userId: member.id,
              role: "owner",
              joinedAt: now
            })
            .run();
          runtime.db
            .insert(settingsTable)
            .values({
              familyId,
              payload: JSON.stringify(DEFAULT_SETTINGS),
              updatedBy: null,
              updatedAt: now
            })
            .run();
        })();
      } catch (err) {
        if (isUniqueConstraintError(err)) {
          return sendApiError(
            reply,
            409,
            "ALREADY_IN_FAMILY",
            "Exit your current family before creating a new one."
          );
        }
        throw err;
      }

      const family = loadFamilyInfo(familyId, "owner");
      if (!family) {
        return sendApiError(reply, 500, "INTERNAL_ERROR", "Family creation failed.");
      }
      return reply.status(201).send({ family });
    }
  );

  r.put(
    "/api/families/me",
    {
      schema: {
        tags: ["families"],
        body: FamilyNameInputSchema,
        response: {
          200: FamilyJoinResponseSchema,
          401: ApiErrorSchema,
          403: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const ctx = await requireFamilyMember(runtime.auth, runtime.db, req, reply);
      if (!ctx) return;

      if (ctx.role !== "owner") {
        return sendApiError(
          reply,
          403,
          "FORBIDDEN",
          "Only the family owner can rename the family."
        );
      }

      const now = new Date().toISOString();
      runtime.db
        .update(families)
        .set({ name: req.body.name, updatedAt: now })
        .where(eq(families.id, ctx.familyId))
        .run();

      const family = loadFamilyInfo(ctx.familyId, ctx.role);
      if (!family) {
        return sendApiError(reply, 404, "NOT_FOUND", "Family not found.");
      }
      return { family };
    }
  );

  r.delete(
    "/api/families/me",
    {
      schema: {
        tags: ["families"],
        response: {
          200: FamilyExitResponseSchema,
          401: ApiErrorSchema,
          403: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const ctx = await requireFamilyMember(runtime.auth, runtime.db, req, reply);
      if (!ctx) return;

      const outcome = runtime.sqlite.transaction((): {
        family_deleted: boolean;
        new_owner_id: string | null;
      } => {
        const memberRows = runtime.db
          .select({ userId: familyMembers.userId, role: familyMembers.role, joinedAt: familyMembers.joinedAt })
          .from(familyMembers)
          .where(eq(familyMembers.familyId, ctx.familyId))
          .orderBy(asc(familyMembers.joinedAt), asc(familyMembers.userId))
          .all();

        if (memberRows.length <= 1) {
          runtime.db.delete(families).where(eq(families.id, ctx.familyId)).run();
          return { family_deleted: true, new_owner_id: null };
        }

        runtime.db
          .delete(familyMembers)
          .where(
            and(
              eq(familyMembers.familyId, ctx.familyId),
              eq(familyMembers.userId, ctx.member.id)
            )
          )
          .run();

        if (ctx.role === "owner") {
          const successor = memberRows.find((m) => m.userId !== ctx.member.id);
          if (successor) {
            runtime.db
              .update(familyMembers)
              .set({ role: "owner" })
              .where(
                and(
                  eq(familyMembers.familyId, ctx.familyId),
                  eq(familyMembers.userId, successor.userId)
                )
              )
              .run();
            return { family_deleted: false, new_owner_id: successor.userId };
          }
        }

        return { family_deleted: false, new_owner_id: null };
      });

      const result = outcome.immediate();
      return result;
    }
  );

  r.get(
    "/api/families/me/members",
    {
      schema: {
        tags: ["families"],
        response: {
          200: FamilyJoinResponseSchema,
          401: ApiErrorSchema,
          403: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const ctx = await requireFamilyMember(runtime.auth, runtime.db, req, reply);
      if (!ctx) return;

      const family = loadFamilyInfo(ctx.familyId, ctx.role);
      if (!family) {
        return sendApiError(reply, 404, "NOT_FOUND", "Family not found.");
      }
      return { family };
    }
  );

  r.post(
    "/api/families/invitations",
    {
      schema: {
        tags: ["families"],
        body: FamilyInvitationCreateInputSchema,
        response: {
          201: FamilyInvitationSchema,
          401: ApiErrorSchema,
          403: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const ctx = await requireFamilyMember(runtime.auth, runtime.db, req, reply);
      if (!ctx) return;

      const now = new Date().toISOString();
      const expiresAt =
        req.body.expires_in_hours != null
          ? new Date(
              Date.now() + req.body.expires_in_hours * 3600 * 1000
            ).toISOString()
          : null;
      const invitationId = ulid();

      runtime.db
        .insert(invitations)
        .values({
          id: invitationId,
          familyId: ctx.familyId,
          token: generateInvitationToken(),
          createdBy: ctx.member.id,
          expiresAt,
          revokedAt: null,
          createdAt: now
        })
        .run();

      const row = runtime.db
        .select()
        .from(invitations)
        .where(eq(invitations.id, invitationId))
        .get();

      return reply.status(201).send({
        id: row!.id,
        token: row!.token,
        created_by: row!.createdBy,
        created_at: row!.createdAt,
        expires_at: row!.expiresAt,
        revoked_at: row!.revokedAt
      });
    }
  );

  r.get(
    "/api/families/invitations",
    {
      schema: {
        tags: ["families"],
        response: {
          200: FamilyInvitationListResponseSchema,
          401: ApiErrorSchema,
          403: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const ctx = await requireFamilyMember(runtime.auth, runtime.db, req, reply);
      if (!ctx) return;

      const now = new Date().toISOString();
      const rows = runtime.db
        .select()
        .from(invitations)
        .where(
          and(
            eq(invitations.familyId, ctx.familyId),
            isNull(invitations.revokedAt),
            or(isNull(invitations.expiresAt), gt(invitations.expiresAt, now))
          )
        )
        .orderBy(asc(invitations.createdAt))
        .all();

      return {
        invitations: rows.map((row) => ({
          id: row.id,
          token: row.token,
          created_by: row.createdBy,
          created_at: row.createdAt,
          expires_at: row.expiresAt,
          revoked_at: row.revokedAt
        }))
      };
    }
  );

  r.delete(
    "/api/families/invitations/:id",
    {
      schema: {
        tags: ["families"],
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

      const row = runtime.db
        .select()
        .from(invitations)
        .where(
          and(eq(invitations.id, req.params.id), eq(invitations.familyId, ctx.familyId))
        )
        .get();
      if (!row) {
        return sendApiError(reply, 404, "NOT_FOUND", "Invitation not found.");
      }
      if (row.createdBy !== ctx.member.id && ctx.role !== "owner") {
        return sendApiError(
          reply,
          403,
          "FORBIDDEN",
          "Only the invitation creator or the family owner can revoke it."
        );
      }

      runtime.db
        .update(invitations)
        .set({ revokedAt: new Date().toISOString() })
        .where(eq(invitations.id, row.id))
        .run();
      return reply.status(204).send(null);
    }
  );

  r.post(
    "/api/families/join",
    {
      schema: {
        tags: ["families"],
        body: FamilyJoinInputSchema,
        response: {
          200: FamilyJoinResponseSchema,
          401: ApiErrorSchema,
          404: ApiErrorSchema,
          409: ApiErrorSchema,
          410: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const member = await requireMember(runtime.auth, req, reply);
      if (!member) return;

      const joinTxn = runtime.sqlite.transaction((): {
        status: "ok" | "not_found" | "expired" | "already";
        familyId?: string;
      } => {
        const invite = runtime.db
          .select()
          .from(invitations)
          .where(eq(invitations.token, req.body.token))
          .get();
        if (!invite) return { status: "not_found" };
        if (!invitationIsValid(invite)) return { status: "expired" };

        const existing = runtime.db
          .select({ familyId: familyMembers.familyId })
          .from(familyMembers)
          .where(eq(familyMembers.userId, member.id))
          .get();
        if (existing) return { status: "already" };

        try {
          runtime.db
            .insert(familyMembers)
            .values({
              familyId: invite.familyId,
              userId: member.id,
              role: "member",
              joinedAt: new Date().toISOString()
            })
            .run();
        } catch (err) {
          if (isUniqueConstraintError(err)) return { status: "already" };
          throw err;
        }

        return { status: "ok", familyId: invite.familyId };
      });

      const outcome = joinTxn.immediate();

      if (outcome.status === "not_found") {
        return sendApiError(reply, 404, "NOT_FOUND", "Invitation not found.");
      }
      if (outcome.status === "expired") {
        return sendApiError(
          reply,
          410,
          "INVITATION_EXPIRED",
          "This invitation link is no longer valid."
        );
      }
      if (outcome.status === "already") {
        return sendApiError(
          reply,
          409,
          "ALREADY_IN_FAMILY",
          "Exit your current family before joining another."
        );
      }

      const membership = runtime.db
        .select()
        .from(familyMembers)
        .where(
          and(eq(familyMembers.userId, member.id), eq(familyMembers.familyId, outcome.familyId!))
        )
        .get();
      const family = membership ? loadFamilyInfo(membership.familyId, membership.role) : null;
      if (!family) {
        return sendApiError(reply, 404, "NOT_FOUND", "Family not found.");
      }
      return { family };
    }
  );

  r.get(
    "/api/families/invite/:token",
    {
      schema: {
        tags: ["families"],
        params: z.object({ token: z.string().min(1) }),
        response: {
          200: FamilyInvitePreviewSchema,
          404: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const row = runtime.db
        .select({
          familyName: families.name,
          expiresAt: invitations.expiresAt,
          revokedAt: invitations.revokedAt
        })
        .from(invitations)
        .innerJoin(families, eq(families.id, invitations.familyId))
        .where(eq(invitations.token, req.params.token))
        .get();
      if (!row) {
        return sendApiError(reply, 404, "NOT_FOUND", "Invitation not found.");
      }

      return {
        family_name: row.familyName,
        expires_at: row.expiresAt,
        valid: invitationIsValid(row)
      };
    }
  );
}
