import { describe, expect, it } from "vitest";
import { openDatabase } from "./client.js";
import { searchRecipeIds } from "./search/index.js";
import { canonicalFoods, foodAliases, recipeIngredients, recipes } from "./schema/index.js";

describe("packages/db migrations and hybrid CJK search", () => {
    it("runs boot migrations with foreign_key_check on a fresh database", () => {
    const ctx = openDatabase(":memory:");
    const familyCount = ctx.sqlite
      .prepare("SELECT COUNT(*) AS count FROM families")
      .get() as { count: number };
    expect(familyCount.count).toBe(0);
    const fk = ctx.sqlite.pragma("foreign_key_check") as unknown[];
    expect(fk).toHaveLength(0);
    ctx.sqlite.close();
  });

  it("matches both 1-2 char CJK tokens and >=3 char FTS5 trigram queries", () => {
    const ctx = openDatabase(":memory:");
    const now = new Date().toISOString();

    ctx.db
      .insert(canonicalFoods)
      .values([
        {
          id: "food_beef",
          name: "牛肉",
          pagodaGroup: "animal_protein",
          allergenGroups: "[]",
          marketAisle: "meat_seafood",
          defaultState: "raw"
        },
        {
          id: "food_tofu",
          name: "豆腐",
          pagodaGroup: "soy_nut",
          allergenGroups: '["soy"]',
          marketAisle: "tofu_soy",
          defaultState: "raw"
        }
      ])
      .run();

    ctx.db
      .insert(foodAliases)
      .values({
        alias: "beef",
        foodId: "food_beef",
        source: "seed",
        createdAt: now
      })
      .run();

    ctx.db
      .insert(recipes)
      .values([
        {
          id: "rec_1",
          name: "番茄炖牛腩",
          description: "家常慢炖",
          dishRole: "meat",
          cookMinutes: 45,
          servings: 2,
          seasons: '["winter"]',
          tags: '["下饭"]',
          payload: JSON.stringify({
            steps: [{ step_no: 1, instruction: "牛腩焯水后加番茄小火慢炖" }]
          }),
          createdAt: now,
          updatedAt: now
        },
        {
          id: "rec_2",
          name: "麻婆豆腐",
          description: "川味经典",
          dishRole: "mixed",
          cookMinutes: 15,
          servings: 2,
          seasons: "[]",
          tags: '["川菜","快手"]',
          payload: JSON.stringify({
            steps: [{ step_no: 1, instruction: "豆腐切块加豆瓣酱烧制" }]
          }),
          createdAt: now,
          updatedAt: now
        }
      ])
      .run();

    ctx.db
      .insert(recipeIngredients)
      .values([
        {
          id: "ri_1",
          recipeId: "rec_1",
          sort: 0,
          foodId: "food_beef",
          rawName: "牛腩",
          rawAmountText: "500g",
          rawUnit: "g",
          grams: 500
        },
        {
          id: "ri_2",
          recipeId: "rec_2",
          sort: 0,
          foodId: "food_tofu",
          rawName: "嫩豆腐",
          rawAmountText: "300g",
          rawUnit: "g",
          grams: 300
        }
      ])
      .run();

    const shortCjk = searchRecipeIds(ctx.sqlite, { query: "牛肉" });
    expect(shortCjk.ids).toEqual(["rec_1"]);

    const shortAlias = searchRecipeIds(ctx.sqlite, { query: "豆腐" });
    expect(shortAlias.ids).toEqual(["rec_2"]);

    const trigram = searchRecipeIds(ctx.sqlite, { query: "麻婆豆腐" });
    expect(trigram.ids).toEqual(["rec_2"]);

    const multi = searchRecipeIds(ctx.sqlite, { query: "川菜 豆腐" });
    expect(multi.ids).toEqual(["rec_2"]);

    const pinyinInitials = searchRecipeIds(ctx.sqlite, { query: "fqdn" });
    expect(pinyinInitials.ids).toEqual(["rec_1"]);

    const fullPinyin = searchRecipeIds(ctx.sqlite, { query: "mapodoufu" });
    expect(fullPinyin.ids).toEqual(["rec_2"]);

    const mixedPinyin = searchRecipeIds(ctx.sqlite, { query: "fq牛腩" });
    expect(mixedPinyin.ids).toEqual(["rec_1"]);

    const fuzzySubseq = searchRecipeIds(ctx.sqlite, { query: "番茄牛腩" });
    expect(fuzzySubseq.ids).toEqual(["rec_1"]);

    const typoPinyin = searchRecipeIds(ctx.sqlite, { query: "fanqei" });
    expect(typoPinyin.ids).toEqual(["rec_1"]);

    const typoAlias = searchRecipeIds(ctx.sqlite, { query: "beaf" });
    expect(typoAlias.ids).toEqual(["rec_1"]);

    const paged = searchRecipeIds(ctx.sqlite, { query: "fanqie", limit: 1 });
    expect(paged.ids).toEqual(["rec_1"]);
    expect(paged.nextCursor).toBeNull();

    ctx.sqlite.close();
  });
});
