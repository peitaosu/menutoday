import { describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, type CanonicalFood, type NutritionEstimate } from "../schemas/index.js";
import {
  applyHardFilters,
  computeDayBalanceSummary,
  fetchOpenMeteoTemperature,
  getSeasonForDate,
  isMealEligible,
  type RecommendationCandidate
} from "./index.js";

const foodsById = new Map<string, CanonicalFood>([
  ["food_shrimp", { id: "food_shrimp", name: "虾", pagoda_group: "animal_protein", allergen_groups: ["seafood"], nutrition_id: null, market_aisle: "meat_seafood", default_state: "raw" }],
  ["food_tofu", { id: "food_tofu", name: "豆腐", pagoda_group: "soy_nut", allergen_groups: ["soy"], nutrition_id: null, market_aisle: "tofu_soy", default_state: "raw" }],
  ["food_rice", { id: "food_rice", name: "大米", pagoda_group: "grain_tuber", allergen_groups: [], nutrition_id: null, market_aisle: "staples", default_state: "raw" }]
]);

function nutrition(overrides: Partial<NutritionEstimate> = {}): NutritionEstimate {
  return {
    complete: true,
    label: "参考估算",
    coverage_ratio: 1,
    servings_basis: 2,
    kcal: 300,
    protein_g: 15,
    carbs_g: 30,
    fat_g: 10,
    sodium_mg: 800,
    missing_ingredients: [],
    sources: [],
    ...overrides
  };
}

function candidate(overrides: Partial<RecommendationCandidate> & { id: string }): RecommendationCandidate {
  return {
    name: overrides.id,
    description: "",
    dish_role: "meat",
    is_alcoholic: false,
    cook_minutes: 20,
    servings: 2,
    seasons: [],
    tags: [],
    favorite: false,
    avg_rating: null,
    ingredients: [],
    nutrition: nutrition(),
    ...overrides
  };
}

describe("isMealEligible", () => {
  it("excludes condiments and alcoholic drinks but keeps soft drinks", () => {
    expect(isMealEligible({ dish_role: "condiment", is_alcoholic: false })).toBe(false);
    expect(isMealEligible({ dish_role: "drink", is_alcoholic: true })).toBe(false);
    expect(isMealEligible({ dish_role: "drink", is_alcoholic: false })).toBe(true);
    expect(isMealEligible({ dish_role: "meat", is_alcoholic: false })).toBe(true);
  });
});

describe("applyHardFilters", () => {
  const pool = [
    candidate({ id: "r_fast", cook_minutes: 15 }),
    candidate({ id: "r_slow", cook_minutes: 60 }),
    candidate({ id: "r_null_time", cook_minutes: null }),
    candidate({ id: "r_shrimp", ingredients: [{ food_id: "food_shrimp", grams: 300, optional: false }] }),
    candidate({ id: "r_recent" }),
    candidate({ id: "r_rice", ingredients: [{ food_id: "food_rice", grams: 200, optional: false }] })
  ];

  it("filters by max_cook_minutes, keeping dishes with unknown cook time", () => {
    const filtered = applyHardFilters({
      candidates: pool,
      foodsById,
      recentRecipeIds: new Set(),
      settings: { ...DEFAULT_SETTINGS, max_cook_minutes: 45 }
    });
    expect(filtered.eligible.map((c) => c.id)).toEqual(["r_fast", "r_null_time", "r_shrimp", "r_recent", "r_rice"]);
    expect(filtered.unsatisfied).toEqual([]);
  });

  it("honors maxCookMinutesOverride over the settings value", () => {
    const filtered = applyHardFilters({
      candidates: [candidate({ id: "r_slow", cook_minutes: 60 })],
      foodsById,
      recentRecipeIds: new Set(),
      settings: { ...DEFAULT_SETTINGS, max_cook_minutes: 45 },
      maxCookMinutesOverride: 10
    });
    expect(filtered.eligible).toHaveLength(0);
    expect(filtered.unsatisfied).toEqual(["max_cook_minutes<=10"]);

    const relaxed = applyHardFilters({
      candidates: [candidate({ id: "r_slow", cook_minutes: 60 })],
      foodsById,
      recentRecipeIds: new Set(),
      settings: { ...DEFAULT_SETTINGS, max_cook_minutes: 45 },
      maxCookMinutesOverride: 90
    });
    expect(relaxed.eligible).toHaveLength(1);
    expect(relaxed.unsatisfied).toEqual([]);
  });

  it("removes recently cooked dishes only when avoid_days is positive", () => {
    const withDedup = applyHardFilters({
      candidates: pool,
      foodsById,
      recentRecipeIds: new Set(["r_recent"]),
      settings: DEFAULT_SETTINGS
    });
    expect(withDedup.eligible.map((c) => c.id)).not.toContain("r_recent");

    const noDedup = applyHardFilters({
      candidates: pool,
      foodsById,
      recentRecipeIds: new Set(["r_recent"]),
      settings: { ...DEFAULT_SETTINGS, avoid_days: 0 }
    });
    expect(noDedup.eligible.map((c) => c.id)).toContain("r_recent");
  });

  it("expands allergen groups through canonical foods and reports the blocking rule when the pool empties", () => {
    const filtered = applyHardFilters({
      candidates: [candidate({ id: "r_shrimp_only", ingredients: [{ food_id: "food_shrimp", grams: 300, optional: false }] })],
      foodsById,
      recentRecipeIds: new Set(),
      settings: { ...DEFAULT_SETTINGS, allergens: ["seafood"] }
    });
    expect(filtered.eligible).toHaveLength(0);
    expect(filtered.unsatisfied).toEqual(["exclusions_or_allergens"]);
  });

  it("requires a use-up food intersection when use_up_food_ids is provided", () => {
    const filtered = applyHardFilters({
      candidates: pool,
      foodsById,
      recentRecipeIds: new Set(),
      settings: DEFAULT_SETTINGS,
      useUpFoodIds: ["food_tofu"]
    });
    expect(filtered.eligible).toHaveLength(0);
    expect(filtered.unsatisfied).toEqual(["use_up_food_ids"]);

    const hit = applyHardFilters({
      candidates: [candidate({ id: "r_tofu", ingredients: [{ food_id: "food_tofu", grams: 200, optional: false }] })],
      foodsById,
      recentRecipeIds: new Set(),
      settings: DEFAULT_SETTINGS,
      useUpFoodIds: ["food_tofu"]
    });
    expect(hit.eligible).toHaveLength(1);
  });
});

describe("getSeasonForDate", () => {
  it("maps months to seasons and flips them for the southern hemisphere", () => {
    expect(getSeasonForDate("2026-03-15", 0)).toBe("spring");
    expect(getSeasonForDate("2026-07-15", 31.2)).toBe("summer");
    expect(getSeasonForDate("2026-07-15", -33.8)).toBe("winter");
    expect(getSeasonForDate("2026-01-15", -33.8)).toBe("summer");
  });
});

describe("fetchOpenMeteoTemperature", () => {
  it("caches per coordinate and degrades to null on failure or malformed data", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ current: { temperature_2m: 9.4 } }), { status: 200 })
      );
    const first = await fetchOpenMeteoTemperature(11.11, 22.22, fetchMock as unknown as typeof fetch);
    expect(first).toEqual({ temperature_c: 9.4 });

    const cached = await fetchOpenMeteoTemperature(11.11, 22.22, fetchMock as unknown as typeof fetch);
    expect(cached).toEqual({ temperature_c: 9.4 });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const notOk = await fetchOpenMeteoTemperature(33.33, 44.44, vi.fn().mockResolvedValue(new Response("", { status: 500 })) as unknown as typeof fetch);
    expect(notOk).toBeNull();

    const malformed = await fetchOpenMeteoTemperature(55.55, 66.66, vi.fn().mockResolvedValue(new Response(JSON.stringify({ current: {} }), { status: 200 })) as unknown as typeof fetch);
    expect(malformed).toBeNull();

    const networkError = await fetchOpenMeteoTemperature(77.77, 88.88, vi.fn().mockRejectedValue(new Error("offline")) as unknown as typeof fetch);
    expect(networkError).toBeNull();
  });
});

describe("computeDayBalanceSummary", () => {
  it("aggregates pagoda groups bottom-up and scales sodium limits by the household factor", () => {
    const dish = candidate({
      id: "r_mixed",
      ingredients: [
        { food_id: "food_shrimp", grams: 200, optional: false },
        { food_id: "food_rice", grams: 300, optional: false }
      ],
      nutrition: nutrition({ sodium_mg: 1200 })
    });

    const balance = computeDayBalanceSummary(
      [{ candidate: dish, servingsMultiplier: 2 }],
      foodsById,
      { adult_equivalent_factor: 2, kcal_target: 4000 }
    );

    expect(balance.sodium_limit_mg).toBe(4000);
    expect(balance.groups.find((g) => g.pagoda_group === "animal_protein")?.actual_g).toBe(400);
    expect(balance.groups.find((g) => g.pagoda_group === "grain_tuber")?.actual_g).toBe(600);
    expect(balance.groups.find((g) => g.pagoda_group === "dairy")?.status).toBe("low");
    expect(balance.sodium_mg).toBe(4800);
  });

  it("scores a balanced day high and an empty plan as zero", () => {
    const balanced = candidate({
      id: "r_ok",
      servings: 2,
      ingredients: [{ food_id: "food_rice", grams: 250, optional: false }],
      nutrition: nutrition({ kcal: 400, protein_g: 20, carbs_g: 60, fat_g: 12, sodium_mg: 500 })
    });

    const good = computeDayBalanceSummary(
      [{ candidate: balanced, servingsMultiplier: 1 }],
      foodsById,
      { adult_equivalent_factor: 1, kcal_target: 800 }
    );
    expect(good.plan_score).toBe(40);
    expect(good.kcal_total).toBe(800);

    const empty = computeDayBalanceSummary([], foodsById, { adult_equivalent_factor: 1, kcal_target: 2000 });
    expect(empty.plan_score).toBe(0);
    expect(empty.complete).toBe(false);
  });

  it("marks the summary incomplete when a dish nutrition is incomplete", () => {
    const dish = candidate({
      id: "r_partial",
      nutrition: nutrition({ complete: false, kcal: null })
    });
    const balance = computeDayBalanceSummary(
      [{ candidate: dish, servingsMultiplier: 1 }],
      foodsById,
      { adult_equivalent_factor: 1, kcal_target: 2000 }
    );
    expect(balance.complete).toBe(false);
    expect(balance.kcal_total).toBeNull();
  });
});
