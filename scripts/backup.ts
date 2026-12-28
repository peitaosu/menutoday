import path from "node:path";
import { openDatabase } from "@menu-today/db";
import { acquireDatabaseLock, exportPortableArchive, restorePortableArchive } from "@menu-today/db/backup";
import { seedNutritionReference } from "./build-nutrition-reference.js";

const dbPath =
  process.env.DATABASE_PATH ?? path.resolve(process.cwd(), "data/menu_today.db");
const photosDir =
  process.env.PHOTOS_DIR ?? path.resolve(process.cwd(), "data/photos");

const args = process.argv.slice(2);
const [command, archive, confirmation] = args;

if (command === "restore") {
  if (args.length !== 3 || !archive || archive.startsWith("-") || confirmation !== "--service-stopped") {
    throw new Error("Stop the API and all database writers first. Usage: npm run backup -- restore <archive> --service-stopped");
  }
  const result = await restorePortableArchive(
    path.resolve(archive),
    dbPath,
    photosDir,
    path.resolve(path.dirname(dbPath), "backups"),
    seedNutritionReference
  );
  console.log(JSON.stringify({ dbPath, photosDir, ...result }, null, 2));
} else {
  if (args.length > 1 || command?.startsWith("-")) {
    throw new Error("Usage: npm run backup -- [output] or npm run backup -- restore <archive> --service-stopped");
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const outputPath = path.resolve(command || `data/backups/menutoday-${stamp}.tar.gz`);
  const lock = acquireDatabaseLock(dbPath, "service");
  try {
    const ctx = openDatabase(dbPath, { runMigrations: false });
    try {
      const manifest = await exportPortableArchive(ctx.sqlite, photosDir, outputPath, {
        refuseOverwrite: true
      });
      console.log(JSON.stringify({ outputPath, tables: manifest.table_counts, photos: manifest.photos.length }, null, 2));
    } finally {
      ctx.sqlite.close();
    }
  } finally {
    lock.close();
  }
}
