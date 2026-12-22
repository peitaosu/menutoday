import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { ulid } from "ulid";
import { menus, menuVersions, shares } from "@menu-today/db";
import {
  ApiErrorSchema,
  LocalDateSchema,
  PublicShareResponseSchema,
  ShareActionInputSchema,
  ShareManageResponseSchema,
  type MenuVersionSnapshot
} from "@menu-today/domain";
import {
  buildMenuVersionSnapshot,
  loadMenuDetailByDate,
  loadNutritionContext,
  loadSettingsRow,
  requireFamilyMember,
  sendApiError,
  type AppRuntime
} from "../context.js";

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

      const menuRow = runtime.db
        .select()
        .from(menus)
        .where(and(eq(menus.familyId, ctx.familyId), eq(menus.date, req.params.date)))
        .get();
      if (!menuRow) {
        return sendApiError(reply, 404, "NOT_FOUND", "Menu not found for date.");
      }

      const now = new Date().toISOString();
      const versions = runtime.db
        .select()
        .from(menuVersions)
        .where(eq(menuVersions.menuId, menuRow.id))
        .orderBy(desc(menuVersions.version))
        .all();

      if (req.body.action === "revoke") {
        if (versions.length > 0) {
          runtime.db
            .update(shares)
            .set({ revokedAt: now })
            .where(
              and(
                inArray(
                  shares.menuVersionId,
                  versions.map((v) => v.id)
                ),
                isNull(shares.revokedAt)
              )
            )
            .run();
        }
        return { share: null };
      }

      const { settings } = loadSettingsRow(runtime.db, ctx.familyId);
      const nutCtx = loadNutritionContext(runtime.db);
      const detail = loadMenuDetailByDate(
        runtime.db,
        req.params.date,
        settings,
        ctx.familyId,
        ctx.visibleUserIds,
        nutCtx
      )!;

      let versionId: string;
      const existingVersion = versions.find(
        (v) => v.version === menuRow.currentVersion
      );
      if (existingVersion) {
        versionId = existingVersion.id;
      } else {
        versionId = ulid();
        const snapshot = buildMenuVersionSnapshot(runtime.db, detail, ctx.visibleUserIds, nutCtx);
        runtime.db
          .insert(menuVersions)
          .values({
            id: versionId,
            menuId: menuRow.id,
            version: menuRow.currentVersion,
            snapshot: JSON.stringify(snapshot),
            createdBy: ctx.member.id,
            createdAt: now
          })
          .run();
      }

      if (req.body.action === "rotate" && versions.length > 0) {
        runtime.db
          .update(shares)
          .set({ revokedAt: now })
          .where(
            and(
              inArray(
                shares.menuVersionId,
                versions.map((v) => v.id)
              ),
              isNull(shares.revokedAt)
            )
          )
          .run();
      }

      const token = crypto.randomBytes(32).toString("base64url");
      const expiresAt =
        req.body.expires_in_hours !== undefined && req.body.expires_in_hours !== null
          ? new Date(Date.now() + req.body.expires_in_hours * 3600 * 1000).toISOString()
          : null;

      runtime.db
        .insert(shares)
        .values({
          token,
          menuVersionId: versionId,
          expiresAt,
          revokedAt: null,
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
