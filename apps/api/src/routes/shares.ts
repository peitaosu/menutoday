import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { menuVersions, shares } from "@menu-today/db";
import {
  ApiErrorSchema,
  LocalDateSchema,
  PublicShareResponseSchema,
  ShareActionInputSchema,
  ShareManageResponseSchema,
  type MenuVersionSnapshot
} from "@menu-today/domain";
import {
  loadMenuDetailByDate,
  loadNutritionContext,
  loadSettingsRow,
  requireFamilyMember,
  sendApiError,
  type AppRuntime
} from "../context.js";
import { ensureMenuVersion, findMenuRow } from "../menu-write.js";

export async function registerShareRoutes(
  app: FastifyInstance,
  runtime: AppRuntime
): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    "/api/menu/:date/share",
    {
      schema: {
        tags: ["shares"],
        params: z.object({ date: LocalDateSchema }),
        response: {
          200: ShareManageResponseSchema,
          401: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const ctx = await requireFamilyMember(runtime.auth, runtime.db, req, reply);
      if (!ctx) return;

      const { settings } = loadSettingsRow(runtime.db, ctx.familyId);
      const menu = loadMenuDetailByDate(
        runtime.db,
        req.params.date,
        settings,
        ctx.familyId,
        ctx.visibleUserIds
      );
      return { share: menu?.active_share ?? null };
    }
  );

  r.put(
    "/api/menu/:date/share",
    {
      schema: {
        tags: ["shares"],
        params: z.object({ date: LocalDateSchema }),
        body: ShareActionInputSchema,
        response: {
          200: ShareManageResponseSchema,
          401: ApiErrorSchema,
          404: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const ctx = await requireFamilyMember(runtime.auth, runtime.db, req, reply);
      if (!ctx) return;

      const { action, expires_in_hours } = req.body;
      const nutCtx = action === "revoke" ? null : loadNutritionContext(runtime.db);
      const result = runtime.sqlite.transaction(() => {
        const menuRow = findMenuRow(runtime.db, ctx.familyId, req.params.date);
        if (!menuRow) return null;

        const now = new Date().toISOString();
        if (action === "revoke" || action === "rotate") {
          const versions = runtime.db
            .select({ id: menuVersions.id })
            .from(menuVersions)
            .where(eq(menuVersions.menuId, menuRow.id));
          runtime.db
            .update(shares)
            .set({ revokedAt: now })
            .where(and(inArray(shares.menuVersionId, versions), isNull(shares.revokedAt)))
            .run();
        }
        if (action === "revoke") return { share: null };

        const { settings } = loadSettingsRow(runtime.db, ctx.familyId);
        const detail = loadMenuDetailByDate(
          runtime.db,
          req.params.date,
          settings,
          ctx.familyId,
          ctx.visibleUserIds,
          nutCtx!
        )!;
        const versionId = ensureMenuVersion(runtime.db, ctx, detail, nutCtx!, now);
        const token = crypto.randomBytes(32).toString("base64url");
        const expiresAt = expires_in_hours
          ? new Date(Date.parse(now) + expires_in_hours * 3600 * 1000).toISOString()
          : null;
        runtime.db
          .insert(shares)
          .values({
            token,
            menuVersionId: versionId,
            expiresAt,
            createdBy: ctx.member.id,
            createdAt: now
          })
          .run();

        return {
          share: {
            token,
            menu_version: menuRow.currentVersion,
            expires_at: expiresAt,
            created_at: now
          }
        };
      }).immediate();
      if (!result) return sendApiError(reply, 404, "NOT_FOUND", "Menu not found for date.");
      return result;
    }
  );

  r.get(
    "/api/shares/:token",
    {
      schema: {
        tags: ["shares"],
        params: z.object({ token: z.string().min(16).max(128) }),
        response: {
          200: PublicShareResponseSchema,
          404: ApiErrorSchema,
          410: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const shareRow = runtime.db
        .select()
        .from(shares)
        .where(eq(shares.token, req.params.token))
        .get();
      if (!shareRow) {
        return sendApiError(reply, 404, "NOT_FOUND", "Share link not found.");
      }

      const nowIso = new Date().toISOString();
      if (
        shareRow.revokedAt !== null ||
        (shareRow.expiresAt !== null && shareRow.expiresAt <= nowIso)
      ) {
        return sendApiError(
          reply,
          410,
          "SHARE_EXPIRED",
          "This share link has expired or been revoked."
        );
      }

      const versionRow = runtime.db
        .select()
        .from(menuVersions)
        .where(eq(menuVersions.id, shareRow.menuVersionId))
        .get();
      if (!versionRow) {
        return sendApiError(reply, 404, "NOT_FOUND", "Menu snapshot not found.");
      }

      const snapshot = JSON.parse(versionRow.snapshot) as MenuVersionSnapshot;
      return {
        token: shareRow.token,
        expires_at: shareRow.expiresAt,
        snapshot
      };
    }
  );
}
