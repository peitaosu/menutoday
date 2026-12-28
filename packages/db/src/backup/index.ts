import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import zlib from "node:zlib";
import * as tar from "tar";
import { unzipSync, zipSync } from "fflate";
import Database from "better-sqlite3";
import {
  BackupManifestSchema,
  type BackupManifest
} from "@menu-today/domain/schemas";
import { openDatabase, type AppDb } from "../client.js";

export type BackupArchiveFormat = "tar.zst" | "zip" | "tar.gz";

export const INCLUDED_BACKUP_TABLES = [
  "users",
  "accounts",
  "families",
  "family_members",
  "invitations",
  "nutritions",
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

export function acquireDatabaseLock(dbPath: string, mode: "service" | "restore"): Database.Database {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const target = fs.existsSync(dbPath) ? fs.realpathSync(dbPath) : path.resolve(dbPath);
  const lock = new Database(`${target}.lock`, { timeout: 0 });
  try {
    lock.exec(mode === "restore" ? "BEGIN EXCLUSIVE" : "BEGIN; SELECT count(*) FROM sqlite_schema");
    if (fs.existsSync(`${target}.restore-pending`)) {
      throw new Error(`Incomplete restore. Check ${target}.restore-pending and recover the database and photos before restarting.`);
    }
    return lock;
  } catch (error) {
    lock.close();
    if (error instanceof Database.SqliteError && error.code === "SQLITE_BUSY") {
      throw new Error("Database in use. Stop the API and wait for any backup or restore to finish.", { cause: error });
    }
    throw error;
  }
}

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
      if (entry.type !== "File" && entry.type !== "Directory") {
        securityViolation = `Rejected unsupported archive entry: ${entry.path}`;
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
    const paths = new Set<string>();
    let totalBytes = 0;
    const entries = unzipSync(raw, {
      filter: ({ name, originalSize }) => {
        const dest = assertSafeArchivePath(resolvedStage, name);
        if (paths.has(dest)) throw new Error("BACKUP_INVALID: Duplicate archive entry.");
        paths.add(dest);
        if (paths.size > MAX_ARCHIVE_ENTRIES) {
          throw new Error("BACKUP_INVALID: Archive exceeds maximum entry count.");
        }
        totalBytes += originalSize;
        if (totalBytes > MAX_UNCOMPRESSED_BYTES) {
          throw new Error("BACKUP_INVALID: Archive exceeds 1.5 GB uncompressed ceiling.");
        }
        return true;
      }
    });
    totalBytes = 0;
    for (const [entryPath, data] of Object.entries(entries)) {
      totalBytes += data.byteLength;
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
    const decompressedTar = path.join(resolvedStage, "..", "archive.tar");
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

async function verifyPhotos(photosDir: string, manifest: BackupManifest): Promise<Map<string, string>> {
  const photos = new Map(manifest.photos.map((photo) => [photo.path, photo]));
  const files = await listFilesRecursive(photosDir);
  if (files.length !== manifest.photos.length || photos.size !== files.length) {
    throw new Error("BACKUP_INVALID: Photo files do not match the manifest.");
  }
  const hashes = new Map<string, string>();
  for (const file of files) {
    const photo = photos.get(`photos/${path.relative(photosDir, file).split(path.sep).join("/")}`);
    if (!photo) throw new Error("BACKUP_INVALID: Unlisted photo in archive.");
    const bytes = await fsp.readFile(file);
    if (bytes.length !== photo.bytes || crypto.createHash("sha256").update(bytes).digest("hex") !== photo.sha256) {
      throw new Error("BACKUP_INVALID: Photo size or SHA-256 mismatch.");
    }
    hashes.set(photo.path, photo.sha256);
  }
  return hashes;
}

function stageDatabase(
  dbPath: string,
  tablesDir: string,
  manifest: BackupManifest,
  photos: Map<string, string>,
  seedLegacyNutrition?: (db: AppDb) => void
): void {
  const legacy = !manifest.included_tables.includes("nutritions");
  const tables = INCLUDED_BACKUP_TABLES.filter((table) => !legacy || table !== "nutritions");
  if (
    tables.length !== manifest.included_tables.length ||
    tables.length !== Object.keys(manifest.table_counts).length ||
    tables.some((table) => !manifest.included_tables.includes(table) || !Object.hasOwn(manifest.table_counts, table))
  ) {
    throw new Error("BACKUP_INVALID: Incomplete or unsupported table manifest.");
  }

  const { sqlite, db } = openDatabase(dbPath);
  try {
    if (manifest.drizzle_migration_hash !== getLatestMigrationHash(sqlite)) {
      throw new Error("BACKUP_INVALID: Database migration does not match this release.");
    }
    sqlite.pragma("journal_mode = DELETE");
    sqlite.pragma("foreign_keys = OFF");
    sqlite.transaction(() => {
      if (legacy && seedLegacyNutrition) {
        seedLegacyNutrition(db);
        sqlite.exec("DELETE FROM food_aliases; DELETE FROM canonical_foods");
      }
      sqlite.exec("DELETE FROM settings");
      for (const table of tables) {
        const tableFile = path.join(tablesDir, `${table}.json`);
        if (!fs.existsSync(tableFile)) {
          throw new Error(`BACKUP_INVALID: Missing table ${table}.`);
        }
        const rows: unknown = JSON.parse(fs.readFileSync(tableFile, "utf8"));
        if (!Array.isArray(rows) || rows.length !== manifest.table_counts[table]) {
          throw new Error(`BACKUP_INVALID: Row count mismatch for ${table}.`);
        }
        if (!rows.length) continue;

        const info = sqlite.pragma(`table_info("${table}")`) as Array<{ name: string }>;
        const columns = info.map(({ name }) => name);
        const stmt = sqlite.prepare(`INSERT INTO "${table}" VALUES (${columns.map(() => "?").join(", ")})`);
        for (const row of rows) {
          if (
            !row || typeof row !== "object" || Object.keys(row).length !== columns.length ||
            columns.some((column) => !Object.hasOwn(row, column))
          ) {
            throw new Error(`BACKUP_INVALID: Unexpected columns in ${table}.`);
          }
          if (table === "recipe_photos" && (
            photos.get(`photos/${row.webp_path}`) !== row.sha256 || !photos.has(`photos/${row.thumb_path}`)
          )) {
            throw new Error("BACKUP_INVALID: Recipe photo or thumbnail does not match the archive.");
          }
          if (table === "meal_logs") row.request_id = null;
          stmt.run(...columns.map((column) => row[column]));
        }
      }
      sqlite.exec("DELETE FROM sessions");
    })();
    sqlite.pragma("foreign_keys = ON");
    if ((sqlite.pragma("foreign_key_check") as unknown[]).length > 0) {
      throw new Error("BACKUP_INVALID: foreign_key_check failed.");
    }
    if (sqlite.pragma("integrity_check", { simple: true }) !== "ok") {
      throw new Error("BACKUP_INVALID: integrity_check failed.");
    }
  } finally {
    sqlite.close();
  }
}

function installRestore(
  dbPath: string,
  photosDir: string,
  stagedDb: string,
  stagedPhotos: string,
  backupsDir: string
): string {
  fs.mkdirSync(path.dirname(photosDir), { recursive: true });
  fs.mkdirSync(backupsDir, { recursive: true });
  const backup = fs.mkdtempSync(path.join(backupsDir, `pre-restore-${formatTimestampSlug()}-`));
  const pending = `${dbPath}.restore-pending`;
  const moved: Array<[string, string]> = [];
  function move(from: string, to: string) {
    fs.renameSync(from, to);
    moved.push([from, to]);
  }
  fs.writeFileSync(pending, JSON.stringify({ dbPath, photosDir, backup }), { flag: "wx" });
  try {
    for (const suffix of ["", "-wal", "-shm", "-journal"]) {
      const file = `${dbPath}${suffix}`;
      const stat = fs.lstatSync(file, { throwIfNoEntry: false });
      if (stat) {
        if (!stat.isFile()) throw new Error(`Expected a regular SQLite file at ${file}.`);
        move(file, path.join(backup, `database.db${suffix}`));
      }
    }
    const photos = fs.lstatSync(photosDir, { throwIfNoEntry: false });
    if (photos) {
      if (!photos.isDirectory()) throw new Error(`Expected a photo directory at ${photosDir}.`);
      move(photosDir, path.join(backup, "photos"));
    }
    move(stagedDb, dbPath);
    move(stagedPhotos, photosDir);
    fs.unlinkSync(pending);
    return backup;
  } catch (error) {
    try {
      for (const [from, to] of moved.reverse()) fs.renameSync(to, from);
      fs.unlinkSync(pending);
    } catch (rollbackError) {
      throw new AggregateError([error, rollbackError], `Restore rollback failed. Keep the API stopped and recover from ${backup}.`);
    }
    throw error;
  }
}

export async function restorePortableArchive(
  archivePath: string,
  targetDbPath: string,
  targetPhotosDir: string,
  backupsDir: string,
  seedLegacyNutrition?: (db: AppDb) => void
) {
  const stat = await fsp.stat(archivePath);
  if (!stat.isFile()) throw new Error("BACKUP_INVALID: Expected an archive file.");
  if (stat.size > MAX_RESTORE_ARCHIVE_BYTES) {
    throw new Error("PAYLOAD_TOO_LARGE: Backup archive exceeds 500 MB limit.");
  }
  const dbPath = path.resolve(targetDbPath);
  const photosDir = path.resolve(targetPhotosDir);
  const backupRoot = path.resolve(backupsDir);
  if (
    !targetDbPath || targetDbPath === ":memory:" || !targetPhotosDir || photosDir === path.parse(photosDir).root ||
    [dbPath, backupRoot].some((target) => target === photosDir || target.startsWith(`${photosDir}${path.sep}`)) ||
    photosDir.startsWith(`${backupRoot}${path.sep}`) || ["-wal", "-shm", "-journal"].some((suffix) => photosDir === dbPath + suffix)
  ) {
    throw new Error("Restore requires a file database and separate photo and backup directories.");
  }
  const lock = acquireDatabaseLock(dbPath, "restore");
  let stage: string | undefined;
  try {
    stage = await fsp.mkdtemp(path.join(path.dirname(dbPath), ".restore-"));
    const extracted = path.join(stage, "archive");
    const stagedDb = path.join(stage, "verified.db");
    const stagedPhotos = path.join(extracted, "photos");
    await fsp.mkdir(extracted);
    await extractArchiveToStage(archivePath, extracted);
    const manifestPath = path.join(extracted, "manifest.json");
    if (!fs.existsSync(manifestPath)) {
      throw new Error("BACKUP_INVALID: manifest.json missing from archive.");
    }
    const parsed = BackupManifestSchema.safeParse(JSON.parse(await fsp.readFile(manifestPath, "utf8")));
    if (!parsed.success) throw new Error("BACKUP_INVALID: manifest.json failed schema validation.");
    const manifest = parsed.data;
    await fsp.mkdir(stagedPhotos, { recursive: true });
    const photos = await verifyPhotos(stagedPhotos, manifest);
    stageDatabase(stagedDb, path.join(extracted, "tables"), manifest, photos, seedLegacyNutrition);
    const backup = installRestore(dbPath, photosDir, stagedDb, stagedPhotos, backupRoot);
    return { restored_tables: manifest.table_counts, restored_photos: photos.size, backup };
  } finally {
    lock.close();
    if (stage) await fsp.rm(stage, { recursive: true, force: true });
  }
}
