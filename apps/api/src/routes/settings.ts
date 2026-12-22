import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { asc, eq } from "drizzle-orm";
import { familyMembers, settings as settingsTable, users } from "@menu-today/db";
import {
  ApiErrorSchema,
  SettingsResponseSchema,
  SettingsUpdateInputSchema
} from "@menu-today/domain";
import {
  loadSettingsRow,
  requireFamilyMember,
  sendApiError,
  type AppRuntime
} from "../context.js";

export async function registerSettingsRoutes(
  app: FastifyInstance,
  runtime: AppRuntime,
  onSettingsUpdated?: (timezone: string) => void
): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();

  const familyMembersResponse = (familyId: string) => {
    const memberRows = runtime.db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        avatarStyle: users.avatarStyle,
        avatarSeed: users.avatarSeed,
        createdAt: users.createdAt
      })
      .from(familyMembers)
      .innerJoin(users, eq(users.id, familyMembers.userId))
      .where(eq(familyMembers.familyId, familyId))
      .orderBy(asc(familyMembers.joinedAt), asc(users.id))
      .all();
    return memberRows.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      avatar_style: u.avatarStyle,
      avatar_seed: u.avatarSeed,
      created_at: u.createdAt
    }));
  };

  r.get(
    "/api/settings",
    {
      schema: {
        tags: ["settings"],
        response: {
          200: SettingsResponseSchema,
          401: ApiErrorSchema,
          403: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const ctx = await requireFamilyMember(runtime.auth, runtime.db, req, reply);
      if (!ctx) return;

      const { settings, updatedAt } = loadSettingsRow(runtime.db, ctx.familyId);

      return {
        settings,
        updated_at: updatedAt,
        members: familyMembersResponse(ctx.familyId)
      };
    }
  );

  r.put(
    "/api/settings",
    {
      schema: {
        tags: ["settings"],
        body: SettingsUpdateInputSchema,
        response: {
          200: SettingsResponseSchema,
          401: ApiErrorSchema,
          403: ApiErrorSchema,
          409: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const ctx = await requireFamilyMember(runtime.auth, runtime.db, req, reply);
      if (!ctx) return;

      const { updated_at, ...nextPayload } = req.body;
      const now = new Date().toISOString();
      let conflict = false;

      const txn = runtime.sqlite.transaction(() => {
        const existing = runtime.db
          .select()
          .from(settingsTable)
          .where(eq(settingsTable.familyId, ctx.familyId))
          .get();

        if (existing && existing.updatedAt !== updated_at) {
          conflict = true;
          return;
        }

        if (existing) {
          runtime.db
            .update(settingsTable)
            .set({
              payload: JSON.stringify(nextPayload),
              updatedBy: ctx.member.id,
              updatedAt: now
            })
            .where(eq(settingsTable.familyId, ctx.familyId))
            .run();
        } else {
          runtime.db
            .insert(settingsTable)
            .values({
              familyId: ctx.familyId,
              payload: JSON.stringify(nextPayload),
              updatedBy: ctx.member.id,
              updatedAt: now
            })
            .run();
        }
      });

      txn.immediate();

      if (conflict) {
        const latest = loadSettingsRow(runtime.db, ctx.familyId);
        return sendApiError(
          reply,
          409,
          "VERSION_CONFLICT",
          "Settings were modified by another family member.",
          { field: "updated_at", current: latest }
        );
      }

      onSettingsUpdated?.(nextPayload.timezone);

      return {
        settings: nextPayload,
        updated_at: now,
        members: familyMembersResponse(ctx.familyId)
      };
    }
  );
}
