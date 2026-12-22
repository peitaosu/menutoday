import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "./schema/index.js";

export type AppDb = BetterSQLite3Database<typeof schema>;

export interface DatabaseContext {
  sqlite: Database.Database;
  db: AppDb;
  dbPath: string;
}

const currentDir = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_MIGRATIONS_DIR = path.resolve(currentDir, "../drizzle");

export function applyConnectionPragmas(sqlite: Database.Database): void {
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("synchronous = NORMAL");
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("busy_timeout = 5000");
}

export function runBootMigrations(
  sqlite: Database.Database,
  db: AppDb,
  migrationsFolder: string = DEFAULT_MIGRATIONS_DIR
): void {
  sqlite.pragma("foreign_keys = OFF");
  try {
    migrate(db, { migrationsFolder });
  } finally {
    sqlite.pragma("foreign_keys = ON");
  }

  const fkViolations = sqlite.pragma("foreign_key_check") as unknown[];
  if (fkViolations.length > 0) {
    throw new Error(
      `SQLite foreign_key_check failed after migration with ${fkViolations.length} violations`
    );
  }
}

export function openDatabase(
  dbPath: string,
  options?: { migrationsFolder?: string; runMigrations?: boolean }
): DatabaseContext {
  if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const sqlite = new Database(dbPath);
  applyConnectionPragmas(sqlite);
  const db = drizzle(sqlite, { schema });

  if (options?.runMigrations !== false) {
    runBootMigrations(sqlite, db, options?.migrationsFolder);
  }

  return { sqlite, db, dbPath };
}
