import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { exportPortableArchive } from "@menu-today/db/backup";
import { requireMember, type AppRuntime } from "../context.js";

function formatFileStamp(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}-${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}`;
}

export async function registerBackupRoutes(
  app: FastifyInstance,
  runtime: AppRuntime
): Promise<void> {
  app.withTypeProvider<ZodTypeProvider>().post(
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
}
