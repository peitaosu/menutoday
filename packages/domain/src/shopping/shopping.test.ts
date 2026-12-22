import { describe, expect, it } from "vitest";
import type { CanonicalFood } from "../schemas/index.js";
import { buildFoodKey, buildShoppingGroups, shouldApplyShoppingCheck } from "./index.js";

const foodsById = new Map<string, CanonicalFood>([
  ["food_spinach", { id: "food_spinach", name: "菠菜", pagoda_group: "vegetable", allergen_groups: [], nutrition_id: null, market_aisle: "produce", default_state: "raw" }],
  ["food_pork", { id: "food_pork", name: "猪肉", pagoda_group: "animal_protein", allergen_groups: [], nutrition_id: null, market_aisle: "meat_seafood", default_state: "raw" }]
]);

const dish = (overrides: Partial<Parameters<typeof buildShoppingGroups>[0]["dishes"][number]> = {}) => ({
  recipe_name: "蒜蓉菠菜",
  recipe_servings: 2,
  servings_override: null,
  ingredients: [
    { food_id: "food_spinach", raw_name: "菠菜", raw_amount_text: "200g", raw_unit: "g", grams: 200, optional: false }
  ],
  ...overrides
});

describe("buildShoppingGroups", () => {
  it("scales by servings_override over recipe servings, else by the menu servings_scale", () => {
    const overridden = buildShoppingGroups({
      dishes: [dish({ servings_override: 4 })],
      servingsScale: 1,
      foodsById,
      pantryFoodIds: new Set(),
      checksByKey: new Map()
    });
    expect(overridden[0]?.items[0]?.total_grams).toBe(400);

    const scaled = buildShoppingGroups({
      dishes: [dish()],
      servingsScale: 2.5,
      foodsById,
      pantryFoodIds: new Set(),
      checksByKey: new Map()
    });
    expect(scaled[0]?.items[0]?.total_grams).toBe(500);
  });

  it("merges the same food across dishes by food_key and sums grams", () => {
    const groups = buildShoppingGroups({
      dishes: [
        dish(),
        dish({ recipe_name: "虾皮菠菜", ingredients: [
          { food_id: "food_spinach", raw_name: "菠菜", raw_amount_text: "100g", raw_unit: "g", grams: 100, optional: false },
          { food_id: "food_pork", raw_name: "猪肉", raw_amount_text: "150g", raw_unit: "g", grams: 150, optional: false }
        ] })
      ],
      servingsScale: 1,
      foodsById,
      pantryFoodIds: new Set(),
      checksByKey: new Map()
    });
    const produce = groups.find((g) => g.market_aisle === "produce");
    expect(produce?.items).toHaveLength(1);
    expect(produce?.items[0]?.total_grams).toBe(300);
    expect(produce?.items[0]?.recipes).toEqual(["蒜蓉菠菜", "虾皮菠菜"]);
  });

  it("groups unresolved ingredients under raw: keys in the other aisle", () => {
    const groups = buildShoppingGroups({
      dishes: [dish({ ingredients: [
        { food_id: null, raw_name: "神秘香料", raw_amount_text: "适量", raw_unit: "", grams: null, optional: false }
      ] })],
      servingsScale: 1,
      foodsById,
      pantryFoodIds: new Set(),
      checksByKey: new Map()
    });
    expect(groups).toHaveLength(1);
    expect(groups[0]?.market_aisle).toBe("other");
    expect(groups[0]?.items[0]?.food_key).toBe("raw:神秘香料");
    expect(groups[0]?.items[0]?.total_grams).toBeNull();
  });

  it("overlays stored checks and defaults checked to the pantry pre-check", () => {
    const groups = buildShoppingGroups({
      dishes: [dish(), dish({ recipe_name: "猪肉盖饭", ingredients: [
        { food_id: "food_pork", raw_name: "猪肉", raw_amount_text: "150g", raw_unit: "g", grams: 150, optional: false }
      ] })],
      servingsScale: 1,
      foodsById,
      pantryFoodIds: new Set(["food_pork"]),
      checksByKey: new Map([["food:food_spinach", { food_key: "food:food_spinach", checked: true, client_ts: 50 }]])
    });
    const produce = groups.find((g) => g.market_aisle === "produce");
    expect(produce?.items[0]?.checked).toBe(true);
    expect(produce?.items[0]?.client_ts).toBe(50);

    const meat = groups.find((g) => g.market_aisle === "meat_seafood");
    expect(meat?.items[0]?.checked).toBe(true);
    expect(meat?.items[0]?.client_ts).toBe(0);
  });
});

describe("buildFoodKey", () => {
  it("keys resolved foods by id and raw names by normalized name", () => {
    expect(buildFoodKey("food_x", " ignore ")).toBe("food:food_x");
    expect(buildFoodKey(null, "香菇")).toBe("raw:香菇");
  });
});

describe("shouldApplyShoppingCheck", () => {
  it("applies first writes and monotonic timestamps only", () => {
    expect(shouldApplyShoppingCheck(undefined, 100)).toBe(true);
    expect(shouldApplyShoppingCheck(100, 99)).toBe(false);
    expect(shouldApplyShoppingCheck(100, 100)).toBe(true);
    expect(shouldApplyShoppingCheck(100, 101)).toBe(true);
  });
});
