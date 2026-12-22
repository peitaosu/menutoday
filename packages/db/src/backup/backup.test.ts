import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import * as tar from "tar";
import { describe, expect, it } from "vitest";
import { openDatabase, recipes } from "../index.js";
import {
  createHotSqliteSnapshot,
  exportPortableArchive,
  restorePortableArchive
} from "./index.js";

describe("packages/db backup and restore", () => {
  it("creates hot snapshots, round-trips portable archives, refuses overwrite, and blocks zip-slip", async () => {
    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "menu-today-bk-"));
    try {
      const srcDbPath = path.join(tmpDir, "src.db");
      const srcPhotos = path.join(tmpDir, "src-photos");
      const backupsDir = path.join(tmpDir, "backups");
      const zstArchivePath = path.join(tmpDir, "export.tar.zst");
      const zipArchivePath = path.join(tmpDir, "export.zip");

      await fsp.mkdir(path.join(srcPhotos, "2026"), { recursive: true });
      await fsp.writeFile(path.join(srcPhotos, "2026", "sample.webp"), "webp-bytes");

      const ctx = openDatabase(srcDbPath);
      const now = new Date().toISOString();
      ctx.db
        .insert(recipes)
        .values({
          id: "rec_bk_1",
          name: "番茄鸡蛋汤",
          description: "",
          dishRole: "soup",
          servings: 2,
          payload: JSON.stringify({ steps: [{ step_no: 1, instruction: "水开下蛋花" }] }),
          createdAt: now,
          updatedAt: now
        })
        .run();

      const hotPath = await createHotSqliteSnapshot(ctx.sqlite, backupsDir);
      expect(fs.existsSync(hotPath)).toBe(true);

      const manifest = await exportPortableArchive(
        ctx.sqlite,
        srcPhotos,
        zstArchivePath,
        { refuseOverwrite: true, format: "tar.zst" }
      );
      expect(manifest.table_counts.recipes).toBe(1);
      expect(manifest.photos).toHaveLength(1);

      await exportPortableArchive(ctx.sqlite, srcPhotos, zipArchivePath, {
        format: "zip"
      });

      await expect(
        exportPortableArchive(ctx.sqlite, srcPhotos, zstArchivePath, {
          refuseOverwrite: true
        })
      ).rejects.toThrow(/Refusing to overwrite/);

      ctx.sqlite.close();

      const dstDbPath = path.join(tmpDir, "dst.db");
      const dstPhotos = path.join(tmpDir, "dst-photos");
      const restoredZst = await restorePortableArchive(
        zstArchivePath,
        dstDbPath,
        dstPhotos,
        backupsDir
      );
      expect(restoredZst.restored_tables.recipes).toBe(1);
      expect(restoredZst.restored_photos).toBe(1);

      const dstZipDbPath = path.join(tmpDir, "dst-zip.db");
      const dstZipPhotos = path.join(tmpDir, "dst-zip-photos");
      const restoredZip = await restorePortableArchive(
        zipArchivePath,
        dstZipDbPath,
        dstZipPhotos,
        backupsDir
      );
      expect(restoredZip.restored_tables.recipes).toBe(1);
      expect(restoredZip.restored_photos).toBe(1);

      const verifyCtx = openDatabase(dstDbPath);
      const rows = verifyCtx.db.select().from(recipes).all();
      expect(rows).toHaveLength(1);
      expect(rows[0]?.name).toBe("番茄鸡蛋汤");
      verifyCtx.sqlite.close();

      const evilStage = path.join(tmpDir, "evil");
      await fsp.mkdir(evilStage, { recursive: true });
      await fsp.symlink("/etc/hosts", path.join(evilStage, "badlink"));
      const evilArchive = path.join(tmpDir, "evil.tar.gz");
      await tar.create({ gzip: true, file: evilArchive, cwd: evilStage }, ["badlink"]);

      await expect(
        restorePortableArchive(evilArchive, dstDbPath, dstPhotos, backupsDir)
      ).rejects.toThrow(/BACKUP_INVALID/);
    } finally {
      await fsp.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
