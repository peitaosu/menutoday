import {
  ADULT_SODIUM_LIMIT_MG,
  PAGODA_ADULT_BASELINES,
  type CanonicalFood,
  type DayBalanceSummary,
  type DishRole,
  type NutritionEstimate,
  type PagodaGroup,
  type PagodaGroupBalance,
  type Season,
  type SettingsPayload
} from "../schemas/index.js";

export interface CandidateIngredient {
  food_id: string | null;
  grams: number | null;
  optional: boolean;
}

export interface RecommendationCandidate {
  id: string;
  name: string;
  description: string;
  dish_role: DishRole;
  is_alcoholic: boolean;
  cook_minutes: number | null;
  servings: number;
  seasons: Season[];
  tags: string[];
  favorite: boolean;
  avg_rating: number | null;
  ingredients: CandidateIngredient[];
  nutrition: NutritionEstimate;
}

export interface WeatherContext {
  temperature_c: number;
}

export function getSeasonForDate(localDate: string, latitude: number | null): Season {
  const monthStr = localDate.slice(5, 7);
  const month = Number(monthStr);
  const south = latitude !== null && latitude < 0;

  if (month >= 3 && month <= 5) return south ? "autumn" : "spring";
  if (month >= 6 && month <= 8) return south ? "winter" : "summer";
  if (month >= 9 && month <= 11) return south ? "spring" : "autumn";
  return south ? "summer" : "winter";
}

const weatherCache = new Map<string, { tempC: number; expiresAt: number }>();

export async function fetchOpenMeteoTemperature(
  latitude: number,
  longitude: number,
  fetchImpl: typeof fetch = fetch
): Promise<WeatherContext | null> {
  const key = `${latitude.toFixed(2)},${longitude.toFixed(2)}`;
  const cached = weatherCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return { temperature_c: cached.tempC };
  }

  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${encodeURIComponent(String(latitude))}&longitude=${encodeURIComponent(String(longitude))}&current=temperature_2m`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
      const res = await fetchImpl(url, { signal: controller.signal });
      if (!res.ok) return null;
      const data = (await res.json()) as { current?: { temperature_2m?: number } };
      const tempC = data.current?.temperature_2m;
      if (typeof tempC !== "number" || !Number.isFinite(tempC)) return null;
      weatherCache.set(key, { tempC, expiresAt: Date.now() + 30 * 60 * 1000 });
      return { temperature_c: tempC };
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return null;
  }
}

export function isMealEligible(candidate: Pick<RecommendationCandidate, "dish_role" | "is_alcoholic">): boolean {
  if (candidate.dish_role === "condiment") return false;
  if (candidate.dish_role === "drink" && candidate.is_alcoholic) return false;
  return true;
}

export function applyHardFilters(input: {
  candidates: RecommendationCandidate[];
  foodsById: Map<string, CanonicalFood>;
  recentRecipeIds: Set<string>;
  settings: SettingsPayload;
  useUpFoodIds?: string[];
  maxCookMinutesOverride?: number;
}): { eligible: RecommendationCandidate[]; unsatisfied: string[] } {
  const excludedFoodIds = new Set(input.settings.exclusions);
  const allergenSet = new Set(input.settings.allergens);
  for (const [id, food] of input.foodsById.entries()) {
    if (food.allergen_groups.some((a) => allergenSet.has(a))) {
      excludedFoodIds.add(id);
    }
  }

  const maxCook = input.maxCookMinutesOverride ?? input.settings.max_cook_minutes;
  const useUpSet = new Set(input.useUpFoodIds ?? []);

  let pool = input.candidates.filter(isMealEligible);
  const unsatisfied: string[] = [];

  if (excludedFoodIds.size > 0) {
    pool = pool.filter(
      (c) => !c.ingredients.some((i) => i.food_id !== null && excludedFoodIds.has(i.food_id))
    );
    if (pool.length === 0) unsatisfied.push("exclusions_or_allergens");
  }

  if (pool.length > 0 && maxCook !== null) {
    pool = pool.filter((c) => c.cook_minutes === null || c.cook_minutes <= maxCook);
    if (pool.length === 0) unsatisfied.push(`max_cook_minutes<=${maxCook}`);
  }

  if (pool.length > 0 && input.settings.avoid_days > 0 && input.recentRecipeIds.size > 0) {
    pool = pool.filter((c) => !input.recentRecipeIds.has(c.id));
    if (pool.length === 0) unsatisfied.push(`avoid_days=${input.settings.avoid_days}`);
  }

  if (pool.length > 0 && useUpSet.size > 0) {
    pool = pool.filter((c) =>
      c.ingredients.some((i) => i.food_id !== null && useUpSet.has(i.food_id))
    );
    if (pool.length === 0) unsatisfied.push("use_up_food_ids");
  }

  return { eligible: pool, unsatisfied };
}

export function computeDayBalanceSummary(
  dishes: Array<{
    candidate: RecommendationCandidate;
    servingsMultiplier: number;
  }>,
  foodsById: Map<string, CanonicalFood>,
  settings: Pick<SettingsPayload, "adult_equivalent_factor" | "kcal_target">
): DayBalanceSummary {
  const factor = settings.adult_equivalent_factor;
  const sodiumLimit = Math.round(ADULT_SODIUM_LIMIT_MG * factor);

  const groupGrams: Record<PagodaGroup, number> = {
    grain_tuber: 0,
    vegetable: 0,
    dark_vegetable: 0,
    fruit: 0,
    animal_protein: 0,
    dairy: 0,
    soy_nut: 0,
    cooking_oil: 0,
    condiment_salt: 0,
    other: 0
  };

  let complete = dishes.length > 0;
  let kcalSum = 0;
  let proteinSum = 0;
  let carbsSum = 0;
  let fatSum = 0;
  let sodiumSum = 0;
  let hasKcal = false;
  let hasMacros = true;
  let hasSodium = true;

  for (const { candidate, servingsMultiplier } of dishes) {
    for (const ing of candidate.ingredients) {
      if (ing.food_id && ing.grams !== null) {
        const food = foodsById.get(ing.food_id);
        if (food) {
          groupGrams[food.pagoda_group] += ing.grams * servingsMultiplier;
        }
      }
    }

    const n = candidate.nutrition;
    const dishServings = candidate.servings * servingsMultiplier;
    if (!n.complete) complete = false;
    if (n.kcal !== null) {
      kcalSum += n.kcal * dishServings;
      hasKcal = true;
    }
    if (n.protein_g !== null) proteinSum += n.protein_g * dishServings;
    else hasMacros = false;

    if (n.carbs_g !== null) carbsSum += n.carbs_g * dishServings;
    else hasMacros = false;

    if (n.fat_g !== null) fatSum += n.fat_g * dishServings;
    else hasMacros = false;

    if (n.sodium_mg !== null) sodiumSum += n.sodium_mg * dishServings;
    else hasSodium = false;
  }

  const totalVeg = groupGrams.vegetable + groupGrams.dark_vegetable;
  const darkVegRatio =
    totalVeg > 0 ? Math.round((groupGrams.dark_vegetable / totalVeg) * 100) / 100 : null;

  const groups: PagodaGroupBalance[] = [];
  let deviationPenalty = 0;

  const trackedGroups: Array<Exclude<PagodaGroup, "dark_vegetable" | "other">> = [
    "grain_tuber",
    "vegetable",
    "fruit",
    "animal_protein",
    "dairy",
    "soy_nut",
    "cooking_oil",
    "condiment_salt"
  ];

  for (const pg of trackedGroups) {
    const base = PAGODA_ADULT_BASELINES[pg];
    const actual = Math.round((pg === "vegetable" ? totalVeg : groupGrams[pg]) * 10) / 10;
    const minG = base.minG !== null ? Math.round(base.minG * factor) : null;
    const maxG = base.maxG !== null ? Math.round(base.maxG * factor) : null;

    let status: "low" | "met" | "high" = "met";
    if (minG !== null && actual < minG) {
      status = "low";
      deviationPenalty += Math.min(12, ((minG - actual) / minG) * 12);
    } else if (maxG !== null && actual > maxG) {
      status = "high";
      deviationPenalty += Math.min(12, ((actual - maxG) / maxG) * 12);
    }

    groups.push({
      pagoda_group: pg,
      actual_g: actual,
      target_min_g: minG,
      target_max_g: maxG,
      status
    });
  }

  if (hasKcal && settings.kcal_target > 0) {
    const energyRatio = Math.abs(kcalSum - settings.kcal_target) / settings.kcal_target;
    deviationPenalty += Math.min(20, energyRatio * 20);
  }
  if (hasSodium && sodiumSum > sodiumLimit) {
    deviationPenalty += Math.min(15, ((sodiumSum - sodiumLimit) / sodiumLimit) * 15);
  }

  const planScore = dishes.length === 0 ? 0 : Math.max(0, Math.min(100, Math.round(100 - deviationPenalty)));

  return {
    adult_equivalent_factor: factor,
    kcal_total: hasKcal ? Math.round(kcalSum) : null,
    kcal_target: settings.kcal_target,
    protein_g: hasKcal && hasMacros ? Math.round(proteinSum * 10) / 10 : null,
    carbs_g: hasKcal && hasMacros ? Math.round(carbsSum * 10) / 10 : null,
    fat_g: hasKcal && hasMacros ? Math.round(fatSum * 10) / 10 : null,
    sodium_mg: hasKcal && hasSodium ? Math.round(sodiumSum) : null,
    sodium_limit_mg: sodiumLimit,
    dark_vegetable_ratio: darkVegRatio,
    complete,
    groups,
    plan_score: planScore
  };
}
