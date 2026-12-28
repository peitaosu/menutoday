import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ulid } from "ulid";
import { eq } from "drizzle-orm";
import type { DishRole, IngredientState, RecipeStep } from "@menu-today/domain/schemas";
import {
  canonicalFoods,
  foodAliases,
  openDatabase,
  recipeIngredients,
  recipePhotos,
  recipes,
  type AppDb
} from "@menu-today/db";
import { processAndStorePhoto } from "@menu-today/images";

export interface ParsedHtcIngredient {
  raw_name: string;
  raw_amount_text: string;
  raw_unit: string;
  grams: number | null;
  input_state: IngredientState;
  group_label: string | null;
  optional: boolean;
}

export interface ParsedHtcRecipe {
  seedKey: string;
  name: string;
  description: string;
  dishRole: DishRole;
  isAlcoholic: boolean;
  prepMinutes: number | null;
  cookMinutes: number | null;
  servings: number;
  difficulty: number | undefined;
  tags: string[];
  ingredients: ParsedHtcIngredient[];
  steps: RecipeStep[];
  notes: string | undefined;
  localImages: string[];
}

const ALCOHOL_KEYWORDS = ["白酒", "啤酒", "红酒", "伏特加", "威士忌", "朗姆酒", "金酒", "梅酒", "鸡尾酒", "清酒", "米酒", "黄酒", "酒精"];
const COLD_DISH_KEYWORDS = ["凉拌", "拍黄瓜", "糖拌", "皮蛋豆腐", "白灼", "口水鸡", "拌"];
const HOT_COOK_KEYWORDS = ["翻炒", "爆炒", "热锅", "油炸", "红烧", "炖"];

const DIR_DEFAULT_ROLE: Record<string, DishRole> = {
  meat_dish: "meat",
  aquatic: "meat",
  vegetable_dish: "vegetable",
  soup: "soup",
  staple: "staple",
  breakfast: "staple",
  "semi-finished": "staple",
  dessert: "dessert",
  drink: "drink",
  condiment: "condiment"
};

function parseNominalGrams(amountText: string, unit: string): number | null {
  const clean = amountText.replace(/,/g, "").trim();
  const rangeMatch = clean.match(/(\d+(?:\.\d+)?)\s*[-~～至]\s*(\d+(?:\.\d+)?)/);
  let value: number | null = null;
  if (rangeMatch?.[1] && rangeMatch[2]) {
    value = (Number(rangeMatch[1]) + Number(rangeMatch[2])) / 2;
  } else {
    const singleMatch = clean.match(/(\d+(?:\.\d+)?)/);
    if (singleMatch?.[1]) {
      value = Number(singleMatch[1]);
    }
  }
  if (value === null || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  const u = unit.toLowerCase();
  if (u === "g" || u === "克") return Math.round(value * 10) / 10;
  if (u === "kg" || u === "千克" || u === "公斤") return Math.round(value * 1000 * 10) / 10;
  if (u === "斤") return Math.round(value * 500 * 10) / 10;
  if (u === "两") return Math.round(value * 50 * 10) / 10;
  if (u === "ml" || u === "毫升") return Math.round(value * 10) / 10;
  if (u === "l" || u === "升") return Math.round(value * 1000 * 10) / 10;
  if (u === "勺" || u === "汤匙" || u === "tbsp") return Math.round(value * 15 * 10) / 10;
  if (u === "茶匙" || u === "小勺" || u === "tsp") return Math.round(value * 5 * 10) / 10;
  return null;
}

function parseTimerSeconds(text: string): number | undefined {
  const minMatch = text.match(/(\d+)\s*(?:分钟|min)/i);
  if (minMatch?.[1]) {
    const n = Number(minMatch[1]);
    if (n > 0 && n <= 240) return n * 60;
  }
  const secMatch = text.match(/(\d+)\s*(?:秒|sec)/i);
  if (secMatch?.[1]) {
    const n = Number(secMatch[1]);
    if (n > 0 && n <= 3600) return n;
  }
  return undefined;
}

function parseIngredientLine(
  line: string,
  groupLabel: string | null
): ParsedHtcIngredient | null {
  const stripped = line.replace(/^[-*+]\s+/, "").trim();
  if (!stripped || stripped.length > 160) return null;

  const optional = /可选|选配|根据口味|optional/i.test(stripped);
  const inputState: IngredientState = stripped.includes("泡发") || stripped.includes("水发")
    ? "soaked"
    : stripped.includes("干")
      ? "dry"
      : "raw";

  const eqSplit = stripped.split(/[=:：]/);
  let rawName = stripped;
  let amountPart = "";

  if (eqSplit.length >= 2 && eqSplit[0]) {
    rawName = eqSplit[0].trim();
    amountPart = eqSplit.slice(1).join(" ").trim();
  } else {
    const inlineMatch = stripped.match(
      /^(.+?)\s+(\d+(?:\.\d+)?(?:\s*[-~～]\s*\d+(?:\.\d+)?)?\s*(?:kg|g|ml|l|克|千克|公斤|斤|两|毫升|升|个|根|瓣|勺|汤匙|茶匙|小勺|片|块|把|颗|适量|少许).*)$/i
    );
    if (inlineMatch?.[1] && inlineMatch[2]) {
      rawName = inlineMatch[1].trim();
      amountPart = inlineMatch[2].trim();
    }
  }

  rawName = rawName
    .replace(/[（(][^）)]*可选[^）)]*[）)]/g, "")
    .replace(/\*\*/g, "")
    .trim();

  if (!rawName || /锅|铲|碗|盘|菜刀|砧板|工具|火/.test(rawName)) {
    return null;
  }

  const unitMatch = amountPart.match(
    /(kg|g|ml|l|tbsp|tsp|克|千克|公斤|斤|两|毫升|升|个|根|瓣|勺|汤匙|茶匙|小勺|片|块|把|颗|适量|少许)/i
  );
  const rawUnit = unitMatch?.[1] ?? "";
  const grams = parseNominalGrams(amountPart, rawUnit);

  return {
    raw_name: rawName,
    raw_amount_text: amountPart,
    raw_unit: rawUnit,
    grams,
    input_state: inputState,
    group_label: groupLabel,
    optional
  };
}

export function parseHowToCookMarkdown(
  markdown: string,
  relativePath: string
): ParsedHtcRecipe | null {
  const normalizedRel = relativePath.replace(/\\/g, "/");
  const dirMatch = normalizedRel.match(/^dishes\/([^/]+)\//);
  const categoryDir = dirMatch?.[1] ?? "";
  const baseRole = DIR_DEFAULT_ROLE[categoryDir];
  if (!baseRole) return null;

  const lines = markdown.split(/\r?\n/);
  const titleLine = lines.find((l) => l.startsWith("# "));
  const fallbackName = path.basename(normalizedRel, ".md");
  const name = (titleLine ? titleLine.slice(2) : fallbackName)
    .replace(/的做法$/, "")
    .trim();

  if (!name) return null;

  const diffLine = lines.find((l) => l.includes("预估烹饪难度"));
  const stars = diffLine ? (diffLine.match(/★/g) ?? []).length : 0;
  const difficulty = stars >= 1 && stars <= 5 ? stars : undefined;

  let section = "intro";
  let currentGroup: string | null = null;
  const introLines: string[] = [];
  const calcIngredients: ParsedHtcIngredient[] = [];
  const requiredIngredients: ParsedHtcIngredient[] = [];
  const steps: RecipeStep[] = [];
  const notesLines: string[] = [];
  const imagePaths: string[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    const imgMatch = line.match(/!\[[^\]]*\]\(([^)]+)\)/);
    if (imgMatch?.[1] && !imgMatch[1].startsWith("http")) {
      imagePaths.push(imgMatch[1]);
    }

    if (line.startsWith("## ")) {
      const heading = line.slice(3).trim();
      currentGroup = null;
      if (heading.includes("原料") || heading.includes("材料")) {
        section = "ingredients";
      } else if (heading.includes("计算")) {
        section = "calc";
      } else if (heading.includes("操作") || heading.includes("步骤")) {
        section = "steps";
      } else if (heading.includes("附加")) {
        section = "notes";
      } else {
        section = "other";
      }
      continue;
    }

    if (line.startsWith("### ")) {
      currentGroup = line.slice(4).trim();
      continue;
    }

    if (section === "intro") {
      if (
        line &&
        !line.startsWith("#") &&
        !line.startsWith("!") &&
        !line.includes("预估烹饪难度") &&
        !line.includes("预估卡路里")
      ) {
        introLines.push(line);
      }
    } else if (section === "calc" && /^[-*+]\s+/.test(line)) {
      const parsed = parseIngredientLine(line, currentGroup);
      if (parsed) calcIngredients.push(parsed);
    } else if (section === "ingredients" && /^[-*+]\s+/.test(line)) {
      const parsed = parseIngredientLine(line, currentGroup);
      if (parsed) requiredIngredients.push(parsed);
    } else if (section === "steps") {
      const orderedMatch = line.match(/^\d+[.、]\s+(.+)$/);
      const bulletMatch = line.match(/^[-*+]\s+(.+)$/);
      const text = orderedMatch?.[1] ?? bulletMatch?.[1];
      if (text && !text.startsWith("![")) {
        const cleaned = text.replace(/`/g, "").replace(/\*\*/g, "").trim();
        if (cleaned) {
          steps.push({
            step_no: steps.length + 1,
            group_label: currentGroup ?? undefined,
            instruction: cleaned,
            timer_seconds: parseTimerSeconds(cleaned)
          });
        }
      }
    } else if (section === "notes" && line && !line.includes("Issue 或 Pull request")) {
      notesLines.push(line);
    }
  }

  if (steps.length === 0) {
    return null;
  }

  const ingredients =
    calcIngredients.length > 0 ? calcIngredients : requiredIngredients;

  const fullText = `${name} ${introLines.join(" ")} ${steps.map((s) => s.instruction).join(" ")}`;
  let dishRole: DishRole = baseRole;
  let isAlcoholic = false;

  if (
    baseRole === "vegetable" &&
    COLD_DISH_KEYWORDS.some((kw) => name.includes(kw)) &&
    !HOT_COOK_KEYWORDS.some((kw) => fullText.includes(kw))
  ) {
    dishRole = "cold_dish";
  }

  if (
    baseRole === "drink" &&
    ALCOHOL_KEYWORDS.some((kw) => fullText.includes(kw))
  ) {
    isAlcoholic = true;
  }

  const timeMatch = fullText.match(/(?:需要|耗时|约|只需)\s*(\d+)\s*分钟/);
  const cookMinutes = timeMatch?.[1] ? Math.min(Number(timeMatch[1]), 240) : 20;
  const soakMatch = fullText.match(/(?:浸泡|泡发|腌制)\s*(\d+)\s*(?:分钟|小时)/);
  let prepMinutes: number | null = null;
  if (soakMatch?.[1]) {
    const raw = Number(soakMatch[1]);
    prepMinutes = soakMatch[0].includes("小时") ? raw * 60 : raw;
  }

  return {
    seedKey: normalizedRel,
    name,
    description: introLines.slice(0, 2).join(" ").slice(0, 400),
    dishRole,
    isAlcoholic,
    prepMinutes,
    cookMinutes,
    servings: parseServings(markdown),
    difficulty,
    tags: [categoryDir, "家常菜"],
    ingredients,
    steps,
    notes: notesLines.length > 0 ? notesLines.join("\n").slice(0, 1000) : undefined,
    localImages: imagePaths
  };
}

function parseServings(text: string): number {
  const explicit = text.match(/按照\s*(\d+|[一两二三四五六七八九十]+)\s*个?\s*人的份量/);
  if (explicit?.[1]) {
    const n = Number(explicit[1]);
    if (Number.isFinite(n)) return Math.min(Math.max(n, 1), 20);
    if (explicit[1] === "一") return 1;
    if (explicit[1] === "两" || explicit[1] === "二") return 2;
    return 2;
  }
  const range = text.match(/(\d+)\s*[-~～]\s*\d+\s*人份/);
  if (range?.[1]) return Math.min(Math.max(Number(range[1]), 1), 20);
  const stated = text.match(/(\d+)\s*人份/);
  if (stated?.[1]) return Math.min(Math.max(Number(stated[1]), 1), 20);
  if (/一人份|一人的份量|一个人的份量|材料为一人/.test(text)) return 1;
  return 2;
}

function collectMarkdownFiles(rootDir: string): string[] {
  const results: string[] = [];
  const stack = [rootDir];
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) continue;
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (entry.isFile() && entry.name.endsWith(".md")) {
        results.push(fullPath);
      }
    }
  }
  return results.sort();
}

export async function importHowToCook(
  db: AppDb,
  options: {
    sourceRoot: string;
    photosRootDir: string;
    limit?: number;
    processPhotos?: boolean;
  }
): Promise<{ imported: number; skipped: number }> {
  const dishesDir = path.join(options.sourceRoot, "dishes");
  if (!fs.existsSync(dishesDir)) {
    return { imported: 0, skipped: 0 };
  }

  const allFoods = db.select().from(canonicalFoods).all();
  const allAliases = db.select().from(foodAliases).all();

  const aliasMap = new Map<string, { foodId: string; pagodaGroup: string }>();
  const foodGroupMap = new Map<string, string>();
  for (const f of allFoods) {
    foodGroupMap.set(f.id, f.pagodaGroup);
    aliasMap.set(f.name.toLowerCase(), { foodId: f.id, pagodaGroup: f.pagodaGroup });
  }
  for (const a of allAliases) {
    const pg = foodGroupMap.get(a.foodId) ?? "other";
    aliasMap.set(a.alias.toLowerCase(), { foodId: a.foodId, pagodaGroup: pg });
  }

  const aliasKeys = Array.from(aliasMap.keys()).sort((a, b) => b.length - a.length);

  function resolveFood(rawName: string): { foodId: string; pagodaGroup: string } | null {
    const lower = rawName.trim().toLowerCase();
    const exact = aliasMap.get(lower);
    if (exact) return exact;
    for (const key of aliasKeys) {
      if (key.length >= 2 && lower.includes(key)) {
        return aliasMap.get(key) ?? null;
      }
    }
    return null;
  }

  const files = collectMarkdownFiles(dishesDir);
  const selected = options.limit ? files.slice(0, options.limit) : files;

  let imported = 0;
  let skipped = 0;
  const now = new Date().toISOString();

  for (const filePath of selected) {
    const relPath = path.relative(options.sourceRoot, filePath).replace(/\\/g, "/");
    const markdown = fs.readFileSync(filePath, "utf8");
    const parsed = parseHowToCookMarkdown(markdown, relPath);
    if (!parsed) {
      skipped += 1;
      continue;
    }

    let plantWeight = 0;
    let totalSolidWeight = 0;
    const resolvedIngredients = parsed.ingredients.map((ing) => {
      const match = resolveFood(ing.raw_name);
      if (match && ing.grams && match.pagodaGroup !== "condiment_salt" && match.pagodaGroup !== "cooking_oil" && match.pagodaGroup !== "other") {
        totalSolidWeight += ing.grams;
        if (match.pagodaGroup === "vegetable" || match.pagodaGroup === "dark_vegetable" || match.pagodaGroup === "soy_nut") {
          plantWeight += ing.grams;
        }
      }
      return { ...ing, foodId: match?.foodId ?? null };
    });

    let dishRole = parsed.dishRole;
    if (
      dishRole === "meat" &&
      totalSolidWeight > 0 &&
      plantWeight / totalSolidWeight >= 0.35
    ) {
      dishRole = "mixed";
    }

    const existing = db
      .select({ id: recipes.id })
      .from(recipes)
      .where(eq(recipes.seedKey, parsed.seedKey))
      .get();

    const recipeId = existing?.id ?? ulid();
    const sourceUrl = `https://github.com/Anduin2017/HowToCook/blob/master/${encodeURI(parsed.seedKey)}`;
    const payload = JSON.stringify({
      steps: parsed.steps,
      notes: parsed.notes,
      difficulty: parsed.difficulty
    });

    if (existing) {
      db.update(recipes)
        .set({
          name: parsed.name,
          description: parsed.description,
          dishRole,
          isAlcoholic: parsed.isAlcoholic ? 1 : 0,
          prepMinutes: parsed.prepMinutes,
          cookMinutes: parsed.cookMinutes,
          servings: parsed.servings,
          tags: JSON.stringify(parsed.tags),
          payload,
          sourceName: "HowToCook",
          sourceUrl,
          sourceRaw: JSON.stringify({ markdown_path: parsed.seedKey }),
          updatedAt: now
        })
        .where(eq(recipes.id, recipeId))
        .run();

      db.delete(recipeIngredients)
        .where(eq(recipeIngredients.recipeId, recipeId))
        .run();
    } else {
      db.insert(recipes)
        .values({
          id: recipeId,
          name: parsed.name,
          description: parsed.description,
          dishRole,
          isAlcoholic: parsed.isAlcoholic ? 1 : 0,
          prepMinutes: parsed.prepMinutes,
          cookMinutes: parsed.cookMinutes,
          servings: parsed.servings,
          seasons: "[]",
          tags: JSON.stringify(parsed.tags),
          favorite: 0,
          payload,
          sourceName: "HowToCook",
          sourceUrl,
          sourceRaw: JSON.stringify({ markdown_path: parsed.seedKey }),
          seedKey: parsed.seedKey,
          createdBy: null,
          createdAt: now,
          updatedAt: now
        })
        .run();
    }

    for (let i = 0; i < resolvedIngredients.length; i++) {
      const ing = resolvedIngredients[i];
      if (!ing) continue;
      db.insert(recipeIngredients)
        .values({
          id: ulid(),
          recipeId,
          sort: i,
          foodId: ing.foodId,
          rawName: ing.raw_name,
          rawAmountText: ing.raw_amount_text,
          rawUnit: ing.raw_unit,
          grams: ing.grams,
          inputState: ing.input_state,
          kcalPer100gOverride: null,
          groupLabel: ing.group_label,
          optional: ing.optional ? 1 : 0
        })
        .run();
    }

    if (options.processPhotos !== false && parsed.localImages.length > 0) {
      const existingSha = new Set(
        db
          .select({ sha256: recipePhotos.sha256 })
          .from(recipePhotos)
          .where(eq(recipePhotos.recipeId, recipeId))
          .all()
          .map((p) => p.sha256)
      );
      const mdDir = path.dirname(filePath);
      let sortIdx = existingSha.size;
      for (const relImg of parsed.localImages) {
        const candidate = path.resolve(mdDir, decodeURIComponent(relImg));
        if (!candidate.startsWith(options.sourceRoot) || !fs.existsSync(candidate)) {
          continue;
        }
        try {
          const buf = fs.readFileSync(candidate);
          const processed = await processAndStorePhoto(buf, options.photosRootDir);
          if (existingSha.has(processed.sha256)) {
            continue;
          }
          existingSha.add(processed.sha256);
          db.insert(recipePhotos)
            .values({
              id: ulid(),
              recipeId,
              webpPath: processed.webp_path,
              thumbPath: processed.thumb_path,
              width: processed.width,
              height: processed.height,
              sha256: processed.sha256,
              sort: sortIdx++
            })
            .run();
        } catch {
          continue;
        }
      }
    }

    imported += 1;
  }

  return { imported, skipped };
}

const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const dbPath = process.env.DATABASE_PATH ?? path.resolve(process.cwd(), "data/menu_today.db");
  const photosDir = process.env.PHOTOS_DIR ?? path.resolve(process.cwd(), "data/photos");
  const sourceRoot = path.resolve(process.cwd(), "sources/HowToCook");
  const ctx = openDatabase(dbPath);
  const res = await importHowToCook(ctx.db, {
    sourceRoot,
    photosRootDir: photosDir
  });
  ctx.sqlite.close();
  console.log(`Imported ${res.imported} HowToCook recipes (skipped ${res.skipped})`);
}
