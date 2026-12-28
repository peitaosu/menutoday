import { describe, expect, it } from "vitest";
import type { CanonicalFood, FoodAlias, NutritionRow } from "../schemas/index.js";
import { estimateRecipeNutrition, resolveEdibleGrams, scaleNutritionSnapshot } from "./index.js";

const milk: NutritionRow = {
  id: "cfct:milk",
  name: "牛奶",
  kcal: 54,
  protein: 3,
  carbs: 3.4,
  fat: 3.2,
  sodium_mg: 37,
  edible_ratio: 1,
  rehydration_factor: 1,
  density_g_per_ml: 1.03,
  per_piece_g: null,
  source_code: "CFCT6",
  source_url: "https://example.org/cfct"
};

const egg: NutritionRow = {
  id: "cfct:egg",
  name: "鸡蛋",
  kcal: 139,
  protein: 13.1,
  carbs: 1.1,
  fat: 8.6,
  sodium_mg: 131.5,
  edible_ratio: 0.88,
  rehydration_factor: 1,
  density_g_per_ml: null,
  per_piece_g: 50,
  source_code: "CFCT6",
  source_url: "https://example.org/cfct"
};

const rice: NutritionRow = {
  id: "cfct:rice",
  name: "大米",
  kcal: 346,
  protein: 7.4,
  carbs: 77.2,
  fat: 0.8,
  sodium_mg: 3.8,
  edible_ratio: 1,
  rehydration_factor: 1,
  density_g_per_ml: null,
  per_piece_g: null,
  source_code: "CFCT6",
  source_url: "https://example.org/cfct"
};

const foodsById = new Map<string, CanonicalFood>([
  ["food_milk", { id: "food_milk", name: "牛奶", pagoda_group: "dairy", allergen_groups: ["dairy"], nutrition_id: "cfct:milk", market_aisle: "dairy_egg", default_state: "raw" }],
  ["food_egg", { id: "food_egg", name: "鸡蛋", pagoda_group: "animal_protein", allergen_groups: ["egg"], nutrition_id: "cfct:egg", market_aisle: "dairy_egg", default_state: "raw" }],
  ["food_rice", { id: "food_rice", name: "大米", pagoda_group: "grain_tuber", allergen_groups: [], nutrition_id: "cfct:rice", market_aisle: "staples", default_state: "raw" }]
]);

const nutritionsById = new Map([
  ["cfct:milk", milk],
  ["cfct:egg", egg],
  ["cfct:rice", rice]
]);

function ingredient(overrides: Partial<Parameters<typeof estimateRecipeNutrition>[0][number]> = {}) {
  return {
    id: "i1",
    food_id: "food_rice",
    raw_name: "大米",
    raw_amount_text: "100g",
    raw_unit: "g",
    grams: 100,
    input_state: "raw" as const,
    kcal_per_100g_override: null,
    optional: false,
    ...overrides
  };
}

describe("resolveEdibleGrams conversions", () => {
  it("converts volume units through the density table", () => {
    const grams = resolveEdibleGrams(
      ingredient({ grams: null, raw_amount_text: "200ml", raw_unit: "ml", food_id: "food_milk" }),
      milk
    );
    expect(grams).toBe(206);

    const spoon = resolveEdibleGrams(
      ingredient({ grams: null, raw_amount_text: "2汤匙", raw_unit: "汤匙", food_id: "food_milk" }),
      milk
    );
    expect(spoon).toBe(30.9);
  });

  it("converts count units through per_piece_g and applies edible_ratio", () => {
    const grams = resolveEdibleGrams(
      ingredient({ grams: null, raw_amount_text: "2个", raw_unit: "个", food_id: "food_egg" }),
      egg
    );
    expect(grams).toBe(88);
  });

  it("prefers the learned alias grams_per_unit factor over per_piece_g", () => {
    const alias: FoodAlias = {
      alias: "个",
      food_id: "food_egg",
      source: "user",
      unit_name: "个",
      grams_per_unit: 55,
      input_state: null,
      created_by: null,
      created_at: "2026-01-01T00:00:00.000Z"
    };
    const grams = resolveEdibleGrams(
      ingredient({ grams: null, raw_amount_text: "2个", raw_unit: "个", food_id: "food_egg" }),
      egg,
      alias
    );
    expect(grams).toBe(96.8);
  });

  it("returns null for missing density, range amounts, and unconvertible text", () => {
    expect(resolveEdibleGrams(ingredient({ grams: null, raw_amount_text: "100ml", raw_unit: "ml" }), rice)).toBeNull();
    expect(resolveEdibleGrams(ingredient({ grams: null, raw_amount_text: "15-30ml", raw_unit: "ml" }), milk)).toBeNull();
    expect(resolveEdibleGrams(ingredient({ grams: null, raw_amount_text: "1/2汤匙", raw_unit: "汤匙", food_id: "food_milk" }), milk)).toBe(7.7);
    expect(resolveEdibleGrams(ingredient({ grams: null, raw_amount_text: "适量", raw_unit: "" }), rice)).toBeNull();
  });
});

describe("estimateRecipeNutrition", () => {
  it("divides totals by the target servings basis", () => {
    const res = estimateRecipeNutrition(
      [ingredient({ grams: 200 })],
      2,
      4,
      { foodsById, nutritionsById }
    );
    expect(res.servings_basis).toBe(4);
    expect(res.kcal).toBe(346);
  });

  it("keeps the recipe servings basis when target servings is zero", () => {
    const res = estimateRecipeNutrition(
      [ingredient({ grams: 200 })],
      2,
      0,
      { foodsById, nutritionsById }
    );
    expect(res.servings_basis).toBe(2);
    expect(res.kcal).toBe(346);
  });

  it("marks optional ingredients as skipped without failing completeness", () => {
    const res = estimateRecipeNutrition(
      [
        ingredient({ grams: 100 }),
        ingredient({ id: "i2", food_id: null, raw_name: "葱花", grams: null, raw_amount_text: "适量", raw_unit: "", optional: true })
      ],
      2,
      2,
      { foodsById, nutritionsById }
    );
    expect(res.complete).toBe(true);
    expect(res.coverage_ratio).toBe(1);
    expect(res.missing_ingredients).toEqual([]);
    expect(res.ingredients[1]?.status).toBe("optional_skipped");
  });

  it("reports coverage ratio and missing names for unresolved non-optional rows", () => {
    const res = estimateRecipeNutrition(
      [
        ingredient({ grams: 100 }),
        ingredient({ id: "i2", food_id: null, raw_name: "神秘香料", grams: null, raw_amount_text: "适量", raw_unit: "" }),
        ingredient({ id: "i3", food_id: "food_rice", raw_name: "无换算大米", grams: null, raw_amount_text: "适量", raw_unit: "" })
      ],
      2,
      2,
      { foodsById, nutritionsById }
    );
    expect(res.complete).toBe(false);
    expect(res.coverage_ratio).toBe(0.33);
    expect(res.missing_ingredients).toEqual(["神秘香料", "无换算大米"]);
    expect(res.ingredients.map((t) => t.status)).toEqual([
      "resolved",
      "unmatched_food",
      "unconvertible_amount"
    ]);
    expect(res.protein_g).toBeNull();
  });

  it("reports complete false and zero coverage when nothing resolves", () => {
    const res = estimateRecipeNutrition([], 2, 2, { foodsById, nutritionsById });
    expect(res.complete).toBe(false);
    expect(res.coverage_ratio).toBe(0);
    expect(res.kcal).toBeNull();
  });
});

describe("scaleNutritionSnapshot", () => {
  it("scales known nutrients proportionally and preserves nulls", () => {
    const snapshot = {
      complete: true,
      label: "参考估算" as const,
      coverage_ratio: 1,
      servings_basis: 2,
      kcal: 300,
      protein_g: 10.5,
      carbs_g: null,
      fat_g: 8,
      sodium_mg: 900,
      missing_ingredients: [],
      sources: []
    };
    const scaled = scaleNutritionSnapshot(snapshot, 3);
    expect(scaled.servings_basis).toBe(3);
    expect(scaled.kcal).toBe(450);
    expect(scaled.protein_g).toBe(15.8);
    expect(scaled.carbs_g).toBeNull();
    expect(scaled.sodium_mg).toBe(1350);
  });
});
