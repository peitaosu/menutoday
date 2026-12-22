import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { eq } from "drizzle-orm";
import { users } from "@menu-today/db";
import {
  ApiErrorSchema,
  AvatarChoiceSchema,
  HouseholdMemberSchema
} from "@menu-today/domain";
import { requireMember, type AppRuntime } from "../context.js";

export async function registerMemberRoutes(
  app: FastifyInstance,
  runtime: AppRuntime
): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.put(
    "/api/members/me",
    {
      schema: {
        tags: ["members"],
        body: AvatarChoiceSchema,
        response: {
          200: HouseholdMemberSchema,
          401: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const member = await requireMember(runtime.auth, req, reply);
      if (!member) return;
      const now = new Date().toISOString();
      const row = runtime.db
        .update(users)
        .set({
          avatarStyle: req.body.avatar_style,
          avatarSeed: req.body.avatar_seed,
          updatedAt: now
        })
        .where(eq(users.id, member.id))
        .returning()
        .get();

      return {
        id: row.id,
        name: row.name,
        email: row.email,
        avatar_style: row.avatarStyle,
        avatar_seed: row.avatarSeed,
        created_at: row.createdAt
      };
    }
  );
}
