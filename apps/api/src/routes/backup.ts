import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import {
  exportPortableArchive,
  MAX_RESTORE_ARCHIVE_BYTES,
  restorePortableArchive
} from "@menu-today/db/backup";
import { ApiErrorSchema, BackupRestoreResponseSchema } from "@menu-today/domain";
import { requireMember, sendApiError, type AppRuntime } from "../context.js";

function formatFileStamp(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}-${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}`;
}

export async function registerBackupRoutes(
  app: FastifyInstance,
  runtime: AppRuntime
): Promise<void> {
  await app.register(async (scope) => {
    scope.addContentTypeParser(
      "application/octet-stream",
      { parseAs: "buffer", bodyLimit: MAX_RESTORE_ARCHIVE_BYTES },
      (_req, body, done) => {
        done(null, body);
      }
    );

    const r = scope.withTypeProvider<ZodTypeProvider>();

  r.post(
    "/api/backup/export",
    {
      schema: {
        tags: ["backup"],
        querystring: z.object({
          format: z.enum(["tar.zst", "zip"]).default("tar.zst")
        })
      }
    },
    async (req, reply) => {
      const member = await requireMember(runtime.auth, req, reply);
      if (!member) return;

      const format = req.query.format;
      const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "menu-today-http-bk-"));
      const stamp = formatFileStamp();
      const filename = `menutoday-${stamp}.${format}`;
      const outPath = path.join(tmpDir, filename);

      try {
        await exportPortableArchive(runtime.sqlite, runtime.photosDir, outPath, {
          format
        });
        const stream = fs.createReadStream(outPath);
        stream.once("close", () => {
          void fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
        });
        reply.header(
          "Content-Type",
          format === "zip" ? "application/zip" : "application/zstd"
        );
        reply.header("Content-Disposition", `attachment; filename="${filename}"`);
        return reply.send(stream);
      } catch (err) {
        await fsp.rm(tmpDir, { recursive: true, force: true });
        throw err;
      }
    }
  );

  r.post(
    "/api/backup/restore",
    {
      schema: {
        tags: ["backup"],
        response: {
          200: BackupRestoreResponseSchema,
          400: ApiErrorSchema,
          401: ApiErrorSchema,
          413: ApiErrorSchema
        }
      }
    },
    async (req, reply) => {
      const member = await requireMember(runtime.auth, req, reply);
      if (!member) return;

      const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "menu-today-http-rs-"));
      const archivePath = path.join(tmpDir, "upload.archive");

      try {
        if (req.isMultipart()) {
          const file = await req.file({
            limits: { files: 1, fileSize: MAX_RESTORE_ARCHIVE_BYTES }
          });
          if (!file) {
            return sendApiError(reply, 400, "BACKUP_INVALID", "No backup archive uploaded.");
          }
          await pipeline(file.file, fs.createWriteStream(archivePath));
          if (file.file.truncated) {
            return sendApiError(reply, 413, "PAYLOAD_TOO_LARGE", "Backup archive exceeds 500 MB.");
          }
        } else if (Buffer.isBuffer(req.body)) {
          if (req.body.byteLength > MAX_RESTORE_ARCHIVE_BYTES) {
            return sendApiError(reply, 413, "PAYLOAD_TOO_LARGE", "Backup archive exceeds 500 MB.");
          }
          await fsp.writeFile(archivePath, req.body);
        } else {
          return sendApiError(reply, 400, "BACKUP_INVALID", "Expected multipart or binary backup archive.");
        }

        const backupsDir = path.resolve(path.dirname(runtime.dbPath), "backups");
        const result = await restorePortableArchive(
          archivePath,
          runtime.dbPath,
          runtime.photosDir,
          backupsDir
        );
        return result;
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Backup restore failed.";
        if (msg.startsWith("PAYLOAD_TOO_LARGE")) {
          return sendApiError(reply, 413, "PAYLOAD_TOO_LARGE", msg);
        }
        return sendApiError(reply, 400, "BACKUP_INVALID", msg);
      } finally {
        if (fs.existsSync(tmpDir)) {
          await fsp.rm(tmpDir, { recursive: true, force: true });
        }
      }
    }
  );
  });
}
