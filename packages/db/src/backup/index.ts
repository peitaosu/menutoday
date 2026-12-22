import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import zlib from "node:zlib";
import * as tar from "tar";
import { unzipSync, zipSync } from "fflate";
import type Database from "better-sqlite3";
import {
  BackupManifestSchema,
  type BackupManifest
} from "@menu-today/domain/schemas";
import { openDatabase } from "../client.js";

export type BackupArchiveFormat = "tar.zst" | "zip" | "tar.gz";

export const INCLUDED_BACKUP_TABLES = [
  "users",
  "accounts",
  "families",
  "family_members",
  "invitations",
  "canonical_foods",
  "food_aliases",
  "pantry",
  "recipes",
  "recipe_ingredients",
  "recipe_photos",
  "menus",
  "meal_plans",
  "menu_versions",
  "shares",
  "shopping_checks",
  "meal_logs",
  "drafts",
  "memories",
  "settings"
] as const;

export const MAX_RESTORE_ARCHIVE_BYTES = 500 * 1024 * 1024;
export const MAX_UNCOMPRESSED_BYTES = 1500 * 1024 * 1024;
export const MAX_ARCHIVE_ENTRIES = 50_000;

function formatTimestampSlug(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}-${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}`;
}

export async function createHotSqliteSnapshot(
  sqlite: Database.Database,
  backupsDir: string
): Promise<string> {
  await fsp.mkdir(backupsDir, { recursive: true });
  const targetPath = path.join(
    backupsDir,
    `menutoday-hot-${formatTimestampSlug()}.db`
  );
  await sqlite.backup(targetPath);
  return targetPath;
}

async function listFilesRecursive(rootDir: string): Promise<string[]> {
  if (!fs.existsSync(rootDir)) return [];
  const results: string[] = [];
  const entries = await fsp.readdir(rootDir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(rootDir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await listFilesRecursive(full)));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

function getLatestMigrationHash(sqlite: Database.Database): string {
  try {
    const row = sqlite
      .prepare(
        "SELECT hash FROM __drizzle_migrations ORDER BY created_at DESC LIMIT 1"
      )
      .get() as { hash: string } | undefined;
    return row?.hash ?? "unknown";
  } catch {
    return "unknown";
  }
}

function detectFormatFromPath(filePath: string): BackupArchiveFormat {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".zip")) return "zip";
  if (lower.endsWith(".tar.gz") || lower.endsWith(".tgz")) return "tar.gz";
  return "tar.zst";
}

function detectFormatFromMagic(buf: Buffer): BackupArchiveFormat {
  if (buf.byteLength >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) {
    return "zip";
  }
  if (buf.byteLength >= 4 && buf[0] === 0x28 && buf[1] === 0xb5 && buf[2] === 0x2f && buf[3] === 0xfd) {
    return "tar.zst";
  }
  return "tar.gz";
}

function assertSafeArchivePath(resolvedStage: string, entryPath: string): string {
  const normalized = entryPath.replace(/\\/g, "/");
  if (
    !normalized ||
    path.isAbsolute(normalized) ||
    normalized.startsWith("/") ||
    normalized.split("/").includes("..")
  ) {
    throw new Error(`BACKUP_INVALID: Rejected unsafe archive entry: ${entryPath}`);
  }
  const resolved = path.resolve(resolvedStage, normalized);
  if (
    resolved !== resolvedStage &&
    !resolved.startsWith(`${resolvedStage}${path.sep}`)
  ) {
    throw new Error(`BACKUP_INVALID: Archive path traversal detected: ${entryPath}`);
  }
  return resolved;
}

export async function exportPortableArchive(
  sqlite: Database.Database,
  photosDir: string,
  outputPath: string,
  options?: { refuseOverwrite?: boolean; format?: BackupArchiveFormat }
): Promise<BackupManifest> {
  if (options?.refuseOverwrite && fs.existsSync(outputPath)) {
    throw new Error(`Refusing to overwrite existing backup file: ${outputPath}`);
  }

  const format = options?.format ?? detectFormatFromPath(outputPath);
  const stageDir = await fsp.mkdtemp(path.join(os.tmpdir(), "menu-today-export-"));
  try {
    const tablesDir = path.join(stageDir, "tables");
    const stagedPhotosDir = path.join(stageDir, "photos");
    await fsp.mkdir(tablesDir, { recursive: true });
    await fsp.mkdir(stagedPhotosDir, { recursive: true });

    const tableCounts: Record<string, number> = {};
    const snapshotRead = sqlite.transaction(() => {
      const data: Array<{ table: string; json: string }> = [];
      for (const table of INCLUDED_BACKUP_TABLES) {
        const rows = sqlite.prepare(`SELECT * FROM "${table}"`).all();
        tableCounts[table] = rows.length;
        data.push({ table, json: JSON.stringify(rows) });
      }
      return data;
    });

    for (const item of snapshotRead()) {
      await fsp.writeFile(
        path.join(tablesDir, `${item.table}.json`),
        item.json,
        "utf8"
      );
    }

    const photoEntries: BackupManifest["photos"] = [];
    const photoFiles = await listFilesRecursive(photosDir);
    for (const filePath of photoFiles) {
      const rel = path.relative(photosDir, filePath).replace(/\\/g, "/");
      const buf = await fsp.readFile(filePath);
      const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
      const dest = path.join(stagedPhotosDir, rel);
      await fsp.mkdir(path.dirname(dest), { recursive: true });
      await fsp.writeFile(dest, buf);
      photoEntries.push({
        path: `photos/${rel}`,
        sha256,
        bytes: buf.byteLength
      });
    }

    const manifest: BackupManifest = BackupManifestSchema.parse({
      backup_format_version: 1,
      created_at: new Date().toISOString(),
      drizzle_migration_hash: getLatestMigrationHash(sqlite),
      included_tables: [...INCLUDED_BACKUP_TABLES],
      table_counts: tableCounts,
      photos: photoEntries
    });

    await fsp.writeFile(
      path.join(stageDir, "manifest.json"),
      JSON.stringify(manifest, null, 2),
      "utf8"
    );

    await fsp.mkdir(path.dirname(outputPath), { recursive: true });

    if (format === "zip") {
      const allFiles = await listFilesRecursive(stageDir);
      const zipInput: Record<string, Uint8Array> = {};
      for (const abs of allFiles) {
        const rel = path.relative(stageDir, abs).replace(/\\/g, "/");
        zipInput[rel] = new Uint8Array(await fsp.readFile(abs));
      }
      const zipped = zipSync(zipInput, { level: 6 });
      await fsp.writeFile(outputPath, zipped);
    } else if (format === "tar.zst") {
      const tarStream = tar.create(
        {
          gzip: false,
          cwd: stageDir,
          portable: true
        },
        ["manifest.json", "tables", "photos"]
      );
      await pipeline(
        tarStream as unknown as NodeJS.ReadableStream,
        zlib.createZstdCompress(),
        fs.createWriteStream(outputPath)
      );
    } else {
      await tar.create(
        {
          gzip: true,
          file: outputPath,
          cwd: stageDir,
          portable: true
        },
        ["manifest.json", "tables", "photos"]
      );
    }

    return manifest;
  } finally {
    await fsp.rm(stageDir, { recursive: true, force: true });
  }
}

async function extractTarSafe(tarFilePath: string, resolvedStage: string): Promise<void> {
  let entryCount = 0;
  let totalBytes = 0;
  let securityViolation: string | null = null;

  await tar.list({
    file: tarFilePath,
    onReadEntry: (entry) => {
      entryCount += 1;
      totalBytes += entry.size;
      if (entryCount > MAX_ARCHIVE_ENTRIES) {
        securityViolation = "Archive exceeds maximum entry count.";
        return;
      }
      if (totalBytes > MAX_UNCOMPRESSED_BYTES) {
        securityViolation = "Archive exceeds 1.5 GB uncompressed ceiling.";
        return;
      }
      if (entry.type === "SymbolicLink" || entry.type === "Link") {
        securityViolation = `Rejected symlink entry: ${entry.path}`;
        return;
      }
      try {
        assertSafeArchivePath(resolvedStage, entry.path);
      } catch (err) {
        securityViolation = err instanceof Error ? err.message : "Unsafe path";
      }
    }
  });

  if (securityViolation !== null) {
    const msg: string = securityViolation;
    throw new Error(
      msg.startsWith("BACKUP_INVALID:") ? msg : `BACKUP_INVALID: ${msg}`
    );
  }

  await tar.extract({
    file: tarFilePath,
    cwd: resolvedStage,
    strict: true
  });
}

async function extractArchiveToStage(
  archivePath: string,
  resolvedStage: string
): Promise<void> {
  const fd = await fsp.open(archivePath, "r");
  const magic = Buffer.alloc(4);
  try {
    await fd.read(magic, 0, 4, 0);
  } finally {
    await fd.close();
  }

  const format = detectFormatFromMagic(magic);

  if (format === "zip") {
    const raw = await fsp.readFile(archivePath);
    const entries = unzipSync(new Uint8Array(raw));
    let entryCount = 0;
    let totalBytes = 0;
    for (const [entryPath, data] of Object.entries(entries)) {
      entryCount += 1;
      totalBytes += data.byteLength;
      if (entryCount > MAX_ARCHIVE_ENTRIES) {
        throw new Error("BACKUP_INVALID: Archive exceeds maximum entry count.");
      }
      if (totalBytes > MAX_UNCOMPRESSED_BYTES) {
        throw new Error("BACKUP_INVALID: Archive exceeds 1.5 GB uncompressed ceiling.");
      }
      const dest = assertSafeArchivePath(resolvedStage, entryPath);
      if (entryPath.endsWith("/")) {
        await fsp.mkdir(dest, { recursive: true });
      } else {
        await fsp.mkdir(path.dirname(dest), { recursive: true });
        await fsp.writeFile(dest, data);
      }
    }
    return;
  }

  if (format === "tar.zst") {
    const decompressedTar = path.join(resolvedStage, "..", `decompressed-${Date.now()}.tar`);
    try {
      await pipeline(
        fs.createReadStream(archivePath),
        zlib.createZstdDecompress(),
        fs.createWriteStream(decompressedTar)
      );
      await extractTarSafe(decompressedTar, resolvedStage);
    } finally {
      if (fs.existsSync(decompressedTar)) {
        await fsp.rm(decompressedTar, { force: true });
      }
    }
    return;
  }

  await extractTarSafe(archivePath, resolvedStage);
}

export async function restorePortableArchive(
  archivePath: string,
  targetDbPath: string,
  targetPhotosDir: string,
  backupsDir: string
): Promise<{
  restored_tables: Record<string, number>;
  restored_photos: number;
}> {
  const stat = await fsp.stat(archivePath);
  if (stat.size > MAX_RESTORE_ARCHIVE_BYTES) {
    throw new Error("PAYLOAD_TOO_LARGE: Backup archive exceeds 500 MB limit.");
  }

  const stageDir = await fsp.mkdtemp(path.join(os.tmpdir(), "menu-today-restore-"));
  const resolvedStage = path.resolve(stageDir);

  try {
    await extractArchiveToStage(archivePath, resolvedStage);

    const manifestPath = path.join(resolvedStage, "manifest.json");
    if (!fs.existsSync(manifestPath)) {
      throw new Error("BACKUP_INVALID: manifest.json missing from archive.");
    }

    const rawManifest = JSON.parse(await fsp.readFile(manifestPath, "utf8"));
    const manifestParsed = BackupManifestSchema.safeParse(rawManifest);
    if (!manifestParsed.success) {
      throw new Error("BACKUP_INVALID: manifest.json failed schema validation.");
    }
    const manifest = manifestParsed.data;

    for (const photo of manifest.photos) {
      const fullPhoto = path.resolve(resolvedStage, photo.path);
      if (!fullPhoto.startsWith(`${resolvedStage}${path.sep}`) || !fs.existsSync(fullPhoto)) {
        throw new Error(`BACKUP_INVALID: Missing photo ${photo.path}`);
      }
      const buf = await fsp.readFile(fullPhoto);
      const actualSha = crypto.createHash("sha256").update(buf).digest("hex");
      if (actualSha !== photo.sha256) {
        throw new Error(`BACKUP_INVALID: SHA-256 mismatch for ${photo.path}`);
      }
    }

    const tempDbPath = path.join(resolvedStage, "verified.db");
    const tempCtx = openDatabase(tempDbPath);
    const restoredTables: Record<string, number> = {};

    try {
      tempCtx.sqlite.pragma("foreign_keys = OFF");
      tempCtx.sqlite.transaction(() => {
        tempCtx.sqlite.prepare("DELETE FROM settings").run();
        for (const table of INCLUDED_BACKUP_TABLES) {
          const tableFile = path.join(resolvedStage, "tables", `${table}.json`);
          if (!fs.existsSync(tableFile)) {
            restoredTables[table] = 0;
            continue;
          }
          const rows = JSON.parse(
            fs.readFileSync(tableFile, "utf8")
          ) as Array<Record<string, unknown>>;
          restoredTables[table] = rows.length;
          if (rows.length === 0) continue;

          const columns = Object.keys(rows[0]!);
          const colList = columns.map((c) => `"${c}"`).join(", ");
          const placeholders = columns.map(() => "?").join(", ");
          const stmt = tempCtx.sqlite.prepare(
            `INSERT INTO "${table}" (${colList}) VALUES (${placeholders})`
          );
          for (const row of rows) {
            stmt.run(...columns.map((c) => row[c]));
          }
        }
        tempCtx.sqlite.prepare("DELETE FROM sessions").run();
      })();

      tempCtx.sqlite.pragma("foreign_keys = ON");
      const fkErrors = tempCtx.sqlite.pragma("foreign_key_check") as unknown[];
      if (fkErrors.length > 0) {
        throw new Error(
          `BACKUP_INVALID: foreign_key_check failed with ${fkErrors.length} violations.`
        );
      }
    } finally {
      tempCtx.sqlite.close();
    }

    if (fs.existsSync(targetDbPath)) {
      const liveCtx = openDatabase(targetDbPath, { runMigrations: false });
      try {
        await createHotSqliteSnapshot(liveCtx.sqlite, backupsDir);
      } finally {
        liveCtx.sqlite.close();
      }
    }

    await fsp.mkdir(path.dirname(targetDbPath), { recursive: true });
    await fsp.copyFile(tempDbPath, targetDbPath);
    for (const suffix of ["-wal", "-shm"]) {
      const sidecar = `${targetDbPath}${suffix}`;
      if (fs.existsSync(sidecar)) {
        await fsp.rm(sidecar, { force: true });
      }
    }

    const stagedPhotos = path.join(resolvedStage, "photos");
    if (fs.existsSync(stagedPhotos)) {
      await fsp.mkdir(targetPhotosDir, { recursive: true });
      await fsp.cp(stagedPhotos, targetPhotosDir, { recursive: true, force: true });
    }

    return {
      restored_tables: restoredTables,
      restored_photos: manifest.photos.length
    };
  } finally {
    await fsp.rm(stageDir, { recursive: true, force: true });
  }
}
