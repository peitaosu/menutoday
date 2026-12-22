import path from "node:path";
import { openDatabase } from "@menu-today/db";
import { exportPortableArchive } from "@menu-today/db/backup";

const dbPath =
  process.env.DATABASE_PATH ?? path.resolve(process.cwd(), "data/menu_today.db");
const photosDir =
  process.env.PHOTOS_DIR ?? path.resolve(process.cwd(), "data/photos");

const outArg = process.argv[2];
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const outputPath = outArg
  ? path.resolve(process.cwd(), outArg)
  : path.resolve(process.cwd(), `data/backups/menutoday-${stamp}.tar.gz`);

const ctx = openDatabase(dbPath, { runMigrations: false });
try {
  const manifest = await exportPortableArchive(ctx.sqlite, photosDir, outputPath, {
    refuseOverwrite: true
  });
  console.log(
    JSON.stringify({ outputPath, tables: manifest.table_counts, photos: manifest.photos.length }, null, 2)
  );
} finally {
  ctx.sqlite.close();
}
