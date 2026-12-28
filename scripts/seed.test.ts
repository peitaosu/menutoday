import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { openDatabase, recipes } from "@menu-today/db";
import { seedNutritionReference } from "./build-nutrition-reference.js";
import { importHowToCook, parseHowToCookMarkdown } from "./build-htc.js";
import { checkDocParity } from "./check-docs.js";

describe("Phase 0 seed scripts and doc parity", () => {
  it("passes doc parity check between English and Chinese docs", () => {
    const result = checkDocParity(process.cwd());
    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
  });

  it("parses HowToCook markdown with formulas, ranges, optional flags, and timers", () => {
    const mdPath = path.resolve(
      process.cwd(),
      "sources/HowToCook/dishes/vegetable_dish/西红柿炒鸡蛋.md"
    );
    const md = fs.readFileSync(mdPath, "utf8");
    const parsed = parseHowToCookMarkdown(
      md,
      "dishes/vegetable_dish/西红柿炒鸡蛋.md"
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.name).toBe("西红柿炒鸡蛋");
    expect(parsed?.dishRole).toBe("vegetable");
    expect(parsed?.difficulty).toBe(2);
    expect(parsed?.steps.length).toBeGreaterThanOrEqual(8);
    expect(parsed?.ingredients.some((i) => i.raw_name === "西红柿")).toBe(true);
    expect(parsed?.ingredients.some((i) => i.raw_name === "盐" && i.grams === 1.8)).toBe(true);

    const multiImgMd = fs.readFileSync(
      path.resolve(
        process.cwd(),
        "sources/HowToCook/dishes/vegetable_dish/手撕包菜/手撕包菜.md"
      ),
      "utf8"
    );
    const multiImgParsed = parseHowToCookMarkdown(
      multiImgMd,
      "dishes/vegetable_dish/手撕包菜/手撕包菜.md"
    );
    expect(multiImgParsed?.localImages).toEqual([
      "./1.jpeg",
      "./2.jpeg",
      "./3.jpeg",
      "./4.jpeg"
    ]);
  });

  it("seeds nutrition reference and imports a batch of HowToCook recipes idempotently", async () => {
    const ctx = openDatabase(":memory:");
    const nutStats = seedNutritionReference(ctx.db);
    expect(nutStats.foodsCount).toBeGreaterThanOrEqual(30);

    const first = await importHowToCook(ctx.db, {
      sourceRoot: path.resolve(process.cwd(), "sources/HowToCook"),
      photosRootDir: path.resolve(process.cwd(), "data/test-photos"),
      limit: 12,
      processPhotos: false
    });
    expect(first.imported).toBeGreaterThan(0);

    const count1 = ctx.db.select().from(recipes).all().length;
    const second = await importHowToCook(ctx.db, {
      sourceRoot: path.resolve(process.cwd(), "sources/HowToCook"),
      photosRootDir: path.resolve(process.cwd(), "data/test-photos"),
      limit: 12,
      processPhotos: false
    });
    const count2 = ctx.db.select().from(recipes).all().length;
    expect(second.imported).toBe(first.imported);
    expect(count2).toBe(count1);

    ctx.sqlite.close();
  });
});
