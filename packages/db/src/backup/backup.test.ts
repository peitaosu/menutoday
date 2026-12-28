import { execFile } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { BackupManifest } from "@menu-today/domain/schemas";
import { unzipSync, zipSync } from "fflate";
import * as tar from "tar";
import { describe, expect, it, vi } from "vitest";
import { openDatabase, recipes } from "../index.js";
import {
  acquireDatabaseLock,
  createHotSqliteSnapshot,
  exportPortableArchive,
  restorePortableArchive
} from "./index.js";

describe("packages/db backup and restore", () => {
  it("reverses a failed photo install, then replaces the entire pair and retains the original files", async ({ onTestFinished }) => {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), "menu-today-install-"));
    onTestFinished(() => fsp.rm(root, { recursive: true, force: true }));
    const dbPath = path.join(root, "target.db");
    const photos = path.join(root, "photos");
    const archive = path.join(root, "empty.zip");
    const backups = path.join(root, "backups");
    const source = openDatabase(":memory:");
    try {
      await exportPortableArchive(source.sqlite, photos, archive);
    } finally {
      source.sqlite.close();
    }
    const target = openDatabase(dbPath);
    target.sqlite.pragma("user_version = 42");
    target.sqlite.close();
    const original = await fsp.readFile(dbPath);
    const suffixes = ["-wal", "-shm", "-journal"];
    for (const suffix of suffixes) await fsp.writeFile(`${dbPath}${suffix}`, suffix);
    await fsp.mkdir(photos);
    await fsp.writeFile(path.join(photos, "old.webp"), "previous");

    const rename = fs.renameSync;
    const fault = vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (to === photos && path.basename(path.dirname(String(from))) === "archive") {
        throw new Error("Photo install failed");
      }
      rename(from, to);
    });
    try {
      await expect(restorePortableArchive(archive, dbPath, photos, backups)).rejects.toThrow("Photo install failed");
    } finally {
      fault.mockRestore();
    }
    expect((await fsp.readFile(dbPath)).equals(original)).toBe(true);
    expect(await fsp.readFile(path.join(photos, "old.webp"), "utf8")).toBe("previous");
    for (const suffix of suffixes) expect(await fsp.readFile(`${dbPath}${suffix}`, "utf8")).toBe(suffix);

    const { backup } = await restorePortableArchive(archive, dbPath, photos, backups);
    expect(await fsp.readdir(photos)).toEqual([]);
    expect(await fsp.readFile(path.join(backup, "photos", "old.webp"), "utf8")).toBe("previous");
    expect((await fsp.readFile(path.join(backup, "database.db"))).equals(original)).toBe(true);
    for (const suffix of suffixes) {
      expect(fs.existsSync(`${dbPath}${suffix}`)).toBe(false);
      expect(await fsp.readFile(path.join(backup, `database.db${suffix}`), "utf8")).toBe(suffix);
    }
    const restored = openDatabase(dbPath);
    try {
      expect(restored.sqlite.pragma("user_version", { simple: true })).toBe(0);
    } finally {
      restored.sqlite.close();
    }
  });

  it("rejects incomplete tables, altered photos and undeclared files before installation", async ({ onTestFinished }) => {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), "menu-today-invalid-"));
    onTestFinished(() => fsp.rm(root, { recursive: true, force: true }));
    const dbPath = path.join(root, "target.db");
    const photos = path.join(root, "photos");
    const archive = path.join(root, "export.zip");
    const backups = path.join(root, "backups");
    await fsp.mkdir(photos);
    await fsp.writeFile(path.join(photos, "cover.webp"), "original");
    const ctx = openDatabase(dbPath);
    try {
      await exportPortableArchive(ctx.sqlite, photos, archive);
    } finally {
      ctx.sqlite.close();
    }
    const original = await fsp.readFile(dbPath);
    const entries = unzipSync(await fsp.readFile(archive));
    const missing = { ...entries };
    delete missing["tables/recipes.json"];
    for (const invalid of [
      missing,
      { ...entries, "tables/recipes.json": Buffer.from("[{}]") },
      { ...entries, "photos/cover.webp": Buffer.from("tampered") },
      { ...entries, "photos/unlisted.webp": Buffer.from("extra") }
    ]) {
      await fsp.writeFile(archive, zipSync(invalid));
      await expect(restorePortableArchive(archive, dbPath, photos, backups)).rejects.toThrow(/BACKUP_INVALID/);
    }
    expect(fs.existsSync(backups)).toBe(false);
    expect((await fsp.readFile(dbPath)).equals(original)).toBe(true);
    expect(await fsp.readFile(path.join(photos, "cover.webp"), "utf8")).toBe("original");
  });

  it("requires stopped-service confirmation and round-trips linked nutrition, logs and photos through the CLI", async ({ onTestFinished }) => {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), "menu-today-cli-"));
    onTestFinished(() => fsp.rm(root, { recursive: true, force: true }));
    const dbPath = path.join(root, "test.db");
    const photos = path.join(root, "photos");
    const archive = path.join(root, "backup.tar.gz");
    const cli = (...args: string[]) => promisify(execFile)(process.execPath, ["--import", "tsx", "scripts/backup.ts", ...args], {
      env: { ...process.env, DATABASE_PATH: dbPath, PHOTOS_DIR: photos }
    });
    await fsp.mkdir(photos);
    await fsp.writeFile(path.join(photos, "cover.webp"), "photo");
    const source = openDatabase(dbPath);
    try {
      source.sqlite.exec(`
        INSERT INTO nutritions (id, name, kcal, source_code, source_url) VALUES ('n', 'egg', 130, 'ref', 'https://example.org');
        INSERT INTO canonical_foods (id, name, pagoda_group, nutrition_id) VALUES ('f', 'egg', 'protein', 'n');
        INSERT INTO users (id, name, email, created_at, updated_at) VALUES ('u', 'Test', 'test@example.org', 'now', 'now');
        INSERT INTO log_batches VALUES ('batch', 'log', 'fingerprint', '{}', 'now');
        INSERT INTO meal_logs (id, owner_user_id, request_id, name, date, meal, created_at, updated_at)
        VALUES ('l', 'u', 'batch', 'egg', '2026-01-01', 'lunch', 'now', 'now');
      `);
    } finally {
      source.sqlite.close();
    }
    await cli(archive);
    await expect(cli("restore", archive)).rejects.toThrow(/Stop the API/);
    const lock = acquireDatabaseLock(dbPath, "service");
    try {
      await expect(cli("restore", archive, "--service-stopped")).rejects.toThrow(/Database in use/);
    } finally {
      lock.close();
    }
    await fsp.rm(dbPath);
    await fsp.writeFile(path.join(photos, "cover.webp"), "outdated");
    await cli("restore", archive, "--service-stopped");
    expect(await fsp.readFile(path.join(photos, "cover.webp"), "utf8")).toBe("photo");
    const restored = openDatabase(dbPath);
    try {
      expect(restored.sqlite.prepare("SELECT kcal FROM nutritions JOIN canonical_foods ON nutrition_id = nutritions.id").get()).toEqual({ kcal: 130 });
      expect(restored.sqlite.prepare("SELECT name, request_id FROM meal_logs").get()).toEqual({ name: "egg", request_id: null });
      expect(restored.sqlite.pragma("foreign_key_check")).toEqual([]);
    } finally {
      restored.sqlite.close();
    }

    const legacyArchive = path.join(root, "legacy.zip");
    await cli(legacyArchive);
    const entries = unzipSync(await fsp.readFile(legacyArchive));
    const manifest: BackupManifest = JSON.parse(new TextDecoder().decode(entries["manifest.json"]));
    manifest.included_tables = manifest.included_tables.filter((name) => name !== "nutritions");
    delete manifest.table_counts.nutritions;
    delete entries["tables/nutritions.json"];
    entries["manifest.json"] = Buffer.from(JSON.stringify(manifest));
    const foods = JSON.parse(new TextDecoder().decode(entries["tables/canonical_foods.json"]));
    foods[0].nutrition_id = "cfct:08-1-101";
    entries["tables/canonical_foods.json"] = Buffer.from(JSON.stringify(foods));
    await fsp.writeFile(legacyArchive, zipSync(entries));
    await cli("restore", legacyArchive, "--service-stopped");
    const legacy = openDatabase(dbPath);
    try {
      expect(legacy.sqlite.prepare("SELECT id FROM canonical_foods").all()).toEqual([{ id: "f" }]);
      expect(legacy.sqlite.pragma("foreign_key_check")).toEqual([]);
    } finally {
      legacy.sqlite.close();
    }
  });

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
