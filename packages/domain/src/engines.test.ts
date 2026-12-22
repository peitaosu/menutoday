import { describe, expect, it } from "vitest";
import {
  DEFAULT_SETTINGS,
  type CanonicalFood,
  type NutritionRow
} from "./schemas/index.js";
import { estimateRecipeNutrition, scaleNutritionSnapshot } from "./nutrition/index.js";
import {
  applyHardFilters,
  computeDayBalanceSummary,
  getSeasonForDate,
  type RecommendationCandidate
} from "./recommendation/index.js";
import { buildShoppingGroups, shouldApplyShoppingCheck } from "./shopping/index.js";

const foodsById = new Map<string, CanonicalFood>([
  [
    "food_wood_ear",
    {
      id: "food_wood_ear",
      name: "木耳",
      pagoda_group: "vegetable",
      allergen_groups: [],
      nutrition_id: "cfct:wood_ear",
      market_aisle: "dry_goods",
      default_state: "dry"
    }
  ],
  [
    "food_shrimp",
    {
      id: "food_shrimp",
      name: "虾",
      pagoda_group: "animal_protein",
      allergen_groups: ["seafood"],
      nutrition_id: "cfct:shrimp",
      market_aisle: "meat_seafood",
      default_state: "raw"
    }
  ],
  [
    "food_spinach",
    {
      id: "food_spinach",
      name: "菠菜",
      pagoda_group: "dark_vegetable",
      allergen_groups: [],
      nutrition_id: "cfct:spinach",
      market_aisle: "produce",
      default_state: "raw"
    }
  ],
  [
    "food_soy_sauce",
    {
      id: "food_soy_sauce",
      name: "生抽",
      pagoda_group: "condiment_salt",
      allergen_groups: ["soy"],
      nutrition_id: "cfct:soy_sauce",
      market_aisle: "condiments",
      default_state: "raw"
    }
  ]
]);

const nutritionsById = new Map<string, NutritionRow>([
  [
    "cfct:wood_ear",
    {
      id: "cfct:wood_ear",
      name: "木耳",
      kcal: 265,
      protein: 12.1,
      carbs: 65.5,
      fat: 1.5,
      sodium_mg: 48.5,
      edible_ratio: 1,
      rehydration_factor: 10,
      density_g_per_ml: null,
      per_piece_g: null,
      source_code: "CFCT6:05-1-112",
      source_url: "https://www.chinacdc.cn/en/"
    }
  ],
  [
    "cfct:shrimp",
    {
      id: "cfct:shrimp",
      name: "虾",
      kcal: 93,
      protein: 18.6,
      carbs: 2.8,
      fat: 0.8,
      sodium_mg: 165,
      edible_ratio: 0.65,
      rehydration_factor: 1,
      density_g_per_ml: null,
      per_piece_g: 15,
      source_code: "CFCT6:12-2-101",
      source_url: "https://www.chinacdc.cn/en/"
    }
  ],
  [
    "cfct:spinach",
    {
      id: "cfct:spinach",
      name: "菠菜",
      kcal: 28,
      protein: 2.6,
      carbs: 4.5,
      fat: 0.3,
      sodium_mg: 85,
      edible_ratio: 0.89,
      rehydration_factor: 1,
      density_g_per_ml: null,
      per_piece_g: null,
      source_code: "CFCT6:04-3-101",
      source_url: "https://www.chinacdc.cn/en/"
    }
  ],
  [
    "cfct:soy_sauce",
    {
      id: "cfct:soy_sauce",
      name: "生抽",
      kcal: 63,
      protein: 5.6,
      carbs: 9.9,
      fat: 0.1,
      sodium_mg: 5757,
      edible_ratio: 1,
      rehydration_factor: 1,
      density_g_per_ml: 1.15,
      per_piece_g: null,
      source_code: "CFCT6:20-2-101",
      source_url: "https://www.chinacdc.cn/en/"
    }
  ]
]);

describe("nutrition engine", () => {
  it("applies rehydration_factor for soaked dry goods and edible_ratio for shell-on seafood", () => {
    const res = estimateRecipeNutrition(
      [
        {
          id: "i1",
          food_id: "food_wood_ear",
          raw_name: "泡发木耳",
          raw_amount_text: "100g",
          raw_unit: "g",
          grams: 100,
          input_state: "soaked",
          kcal_per_100g_override: null,
          optional: false
        },
        {
          id: "i2",
          food_id: "food_shrimp",
          raw_name: "鲜虾",
          raw_amount_text: "200g",
          raw_unit: "g",
          grams: 200,
          input_state: "raw",
          kcal_per_100g_override: null,
          optional: false
        }
      ],
      2,
      2,
      { foodsById, nutritionsById }
    );

    expect(res.complete).toBe(true);
    expect(res.label).toBe("参考估算");
    expect(res.ingredients[0]?.edible_grams).toBe(10);
    expect(res.ingredients[1]?.edible_grams).toBe(130);
    expect(res.kcal).toBeGreaterThan(0);

    const scaled = scaleNutritionSnapshot(res, 4);
    expect(scaled.kcal).toBe(Math.round((res.kcal ?? 0) * 2 * 10) / 10);
  });

  it("keeps macros null on kcal_per_100g_override and never coerces unknown ingredients to 0", () => {
    const res = estimateRecipeNutrition(
      [
        {
          id: "i1",
          food_id: null,
          raw_name: "包装酱料",
          raw_amount_text: "50g",
          raw_unit: "g",
          grams: 50,
          input_state: "raw",
          kcal_per_100g_override: 200,
          optional: false
        },
        {
          id: "i2",
          food_id: null,
          raw_name: "神秘香料",
          raw_amount_text: "适量",
          raw_unit: "",
          grams: null,
          input_state: "raw",
          kcal_per_100g_override: null,
          optional: false
        }
      ],
      1,
      1,
      { foodsById, nutritionsById }
    );

    expect(res.complete).toBe(false);
    expect(res.label).toBe("部分估算");
    expect(res.kcal).toBe(100);
    expect(res.protein_g).toBeNull();
    expect(res.sodium_mg).toBeNull();
    expect(res.missing_ingredients).toEqual(["神秘香料"]);
  });
});

describe("recommendation engine", () => {
  const shrimpDish: RecommendationCandidate = {
    id: "r_shrimp",
    name: "白灼虾",
    description: "白灼保留鲜味。",
    dish_role: "meat",
    is_alcoholic: false,
    cook_minutes: 10,
    servings: 2,
    seasons: ["summer"],
    tags: ["海鲜"],
    favorite: true,
    avg_rating: 4.8,
    ingredients: [{ food_id: "food_shrimp", grams: 300, optional: false }],
    nutrition: {
      complete: true,
      label: "参考估算",
      coverage_ratio: 1,
      servings_basis: 2,
      kcal: 90,
      protein_g: 18,
      carbs_g: 2,
      fat_g: 1,
      sodium_mg: 160,
      missing_ingredients: [],
      sources: []
    }
  };

  const spinachDish: RecommendationCandidate = {
    id: "r_spinach",
    name: "蒜蓉菠菜",
    description: "快手素菜。",
    dish_role: "vegetable",
    is_alcoholic: false,
    cook_minutes: 8,
    servings: 2,
    seasons: ["winter"],
    tags: ["快手"],
    favorite: false,
    avg_rating: 4.2,
    ingredients: [
      { food_id: "food_spinach", grams: 350, optional: false },
      { food_id: "food_soy_sauce", grams: 15, optional: false }
    ],
    nutrition: {
      complete: true,
      label: "参考估算",
      coverage_ratio: 1,
      servings_basis: 2,
      kcal: 55,
      protein_g: 4.5,
      carbs_g: 8,
      fat_g: 0.6,
      sodium_mg: 560,
      missing_ingredients: [],
      sources: []
    }
  };

  it("never relaxes hard filters when allergens exclude all candidates", () => {
    const filtered = applyHardFilters({
      candidates: [shrimpDish],
      foodsById,
      recentRecipeIds: new Set(),
      settings: { ...DEFAULT_SETTINGS, allergens: ["seafood"] }
    });
    expect(filtered.eligible).toHaveLength(0);
    expect(filtered.unsatisfied).toContain("exclusions_or_allergens");
  });

  it("flips seasons in southern hemisphere and computes bottom-up Pagoda balance", () => {
    expect(getSeasonForDate("2026-12-15", 31.2)).toBe("winter");
    expect(getSeasonForDate("2026-12-15", -33.8)).toBe("summer");

    const balance = computeDayBalanceSummary(
      [{ candidate: spinachDish, servingsMultiplier: 1 }],
      foodsById,
      { adult_equivalent_factor: 1, kcal_target: 2000 }
    );
    expect(balance.dark_vegetable_ratio).toBe(1);
    expect(balance.sodium_limit_mg).toBe(2000);
  });
});

describe("shopping engine", () => {
  it("merges by food_key, preserves unconvertible amounts, and enforces monotonic client_ts", () => {
    const groups = buildShoppingGroups({
      dishes: [
        {
          recipe_name: "蒜蓉菠菜",
          recipe_servings: 2,
          servings_override: 4,
          ingredients: [
            {
              food_id: "food_spinach",
              raw_name: "菠菜",
              raw_amount_text: "200g",
              raw_unit: "g",
              grams: 200,
              optional: false
            },
            {
              food_id: "food_soy_sauce",
              raw_name: "生抽",
              raw_amount_text: "适量",
              raw_unit: "",
              grams: null,
              optional: false
            }
          ]
        }
      ],
      servingsScale: 1,
      foodsById,
      pantryFoodIds: new Set(["food_soy_sauce"]),
      checksByKey: new Map()
    });

    const produce = groups.find((g) => g.market_aisle === "produce");
    expect(produce?.items[0]?.total_grams).toBe(400);

    const condiments = groups.find((g) => g.market_aisle === "condiments");
    expect(condiments?.items[0]?.in_pantry).toBe(true);
    expect(condiments?.items[0]?.checked).toBe(true);
    expect(condiments?.items[0]?.unconvertible).toHaveLength(1);

    expect(shouldApplyShoppingCheck(1000, 1000)).toBe(true);
    expect(shouldApplyShoppingCheck(1000, 999)).toBe(false);
    expect(shouldApplyShoppingCheck(1000, 1001)).toBe(true);
  });
});
