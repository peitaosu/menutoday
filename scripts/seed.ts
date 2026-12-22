import path from "node:path";
import { openDatabase } from "@menu-today/db";
import { seedNutritionReference } from "./build-nutrition-reference.js";
import { importHowToCook } from "./build-htc.js";

const dbPath =
  process.env.DATABASE_PATH ?? path.resolve(process.cwd(), "data/menu_today.db");
const photosRootDir =
  process.env.PHOTOS_DIR ?? path.resolve(process.cwd(), "data/photos");
const sourceRoot = path.resolve(process.cwd(), "sources/HowToCook");

const ctx = openDatabase(dbPath);
try {
  const nutStats = seedNutritionReference(ctx.db);
  const htcStats = await importHowToCook(ctx.db, {
    sourceRoot,
    photosRootDir
  });
  console.log(
    JSON.stringify(
      {
        dbPath,
        ...nutStats,
        htcImported: htcStats.imported,
        htcSkipped: htcStats.skipped
      },
      null,
      2
    )
  );
} finally {
  ctx.sqlite.close();
}
