import type {
  CanonicalFood,
  FoodAlias,
  IngredientNutritionTrace,
  IngredientState,
  NutritionEstimateResponse,
  NutritionRow,
  NutritionSnapshot,
  NutritionSourceRef,
  PagodaGroup,
  RecipeDetail
} from "../schemas/index.js";

export interface NutritionIngredientInput {
  id: string;
  food_id: string | null;
  raw_name: string;
  raw_amount_text: string;
  raw_unit: string;
  grams: number | null;
  input_state: IngredientState;
  kcal_per_100g_override: number | null;
  optional: boolean;
}

export interface NutritionLookupContext {
  foodsById: Map<string, CanonicalFood>;
  nutritionsById: Map<string, NutritionRow>;
  aliasesByFoodAndUnit?: Map<string, FoodAlias>;
}

const VOLUME_UNIT_ML: Record<string, number> = {
  ml: 1,
  毫升: 1,
  l: 1000,
  升: 1000,
  勺: 15,
  汤匙: 15,
  tbsp: 15,
  茶匙: 5,
  小勺: 5,
  tsp: 5
};

const COUNT_UNITS = new Set(["个", "根", "瓣", "颗", "片", "块", "只", "条", "枚", "把", "棵"]);

function extractQuantityNumber(amountText: string, rawUnit: string): number | null {
  let clean = amountText.replace(/,/g, "").trim();
  const unit = rawUnit.trim();
  if (unit && clean.toLowerCase().endsWith(unit.toLowerCase())) {
    clean = clean.slice(0, clean.length - unit.length).trim();
  }
  const decimal = clean.match(/^(\d+(?:\.\d+)?|\.\d+)$/);
  if (decimal?.[1]) {
    const n = Number(decimal[1]);
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  const mixed = clean.match(/^(\d+)\s+(\d+)\s*\/\s*(\d+)$/);
  if (mixed?.[1] && mixed[2] && mixed[3]) {
    const den = Number(mixed[3]);
    if (den <= 0) return null;
    const n = Number(mixed[1]) + Number(mixed[2]) / den;
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  const fraction = clean.match(/^(\d+)\s*\/\s*(\d+)$/);
  if (fraction?.[1] && fraction[2]) {
    const den = Number(fraction[2]);
    if (den <= 0) return null;
    const n = Number(fraction[1]) / den;
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  return null;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export function resolveEdibleGrams(
  ing: NutritionIngredientInput,
  nutrition: NutritionRow | null,
  alias?: FoodAlias
): number | null {
  let rawGrams: number | null = ing.grams !== null && ing.grams > 0 ? ing.grams : null;

  if (rawGrams === null) {
    const qty = extractQuantityNumber(ing.raw_amount_text, ing.raw_unit);
    const unit = ing.raw_unit.trim().toLowerCase();
    if (qty !== null && unit) {
      if (alias?.grams_per_unit && alias.grams_per_unit > 0) {
        rawGrams = qty * alias.grams_per_unit;
      } else if (unit in VOLUME_UNIT_ML && nutrition?.density_g_per_ml && nutrition.density_g_per_ml > 0) {
        const ml = qty * (VOLUME_UNIT_ML[unit] ?? 1);
        rawGrams = ml * nutrition.density_g_per_ml;
      } else if (COUNT_UNITS.has(unit) && nutrition?.per_piece_g) {
        rawGrams = qty * nutrition.per_piece_g;
      }
    }
  }

  if (rawGrams === null || rawGrams <= 0) {
    return null;
  }

  let adjusted = rawGrams;
  if (ing.input_state === "soaked" && nutrition && nutrition.rehydration_factor > 1) {
    adjusted = adjusted / nutrition.rehydration_factor;
  }
  if (nutrition) {
    adjusted = adjusted * nutrition.edible_ratio;
  }
  return round1(adjusted);
}

export function estimateRecipeNutrition(
  ingredients: NutritionIngredientInput[],
  recipeServings: number,
  targetServings: number,
  ctx: NutritionLookupContext
): NutritionEstimateResponse {
  const basisServings = targetServings > 0 ? targetServings : recipeServings;
  const scale = recipeServings > 0 ? basisServings / recipeServings : 1;

  let nonOptionalTotal = 0;
  let nonOptionalResolved = 0;
  let hasAnyKcal = false;
  let hasAllMacros = true;
  let hasAllSodium = true;
  let complete = true;

  let totalKcal = 0;
  let totalProtein = 0;
  let totalCarbs = 0;
  let totalFat = 0;
  let totalSodium = 0;

  const missingIngredients: string[] = [];
  const sourceMap = new Map<string, NutritionSourceRef>();
  const traces: IngredientNutritionTrace[] = [];

  for (const ing of ingredients) {
    const food = ing.food_id ? (ctx.foodsById.get(ing.food_id) ?? null) : null;
    const nutrition = food?.nutrition_id
      ? (ctx.nutritionsById.get(food.nutrition_id) ?? null)
      : null;
    const aliasKey =
      ing.food_id && ing.raw_unit
        ? `${ing.food_id}:${ing.raw_unit.trim().toLowerCase()}`
        : "";
    const alias = aliasKey ? ctx.aliasesByFoodAndUnit?.get(aliasKey) : undefined;

    if (!ing.optional) {
      nonOptionalTotal += 1;
    }

    const edibleGrams = resolveEdibleGrams(ing, nutrition, alias);

    if (ing.kcal_per_100g_override !== null && edibleGrams !== null) {
      const kcal = round1(((edibleGrams * ing.kcal_per_100g_override) / 100) * scale);
      totalKcal += kcal;
      hasAnyKcal = true;
      if (!ing.optional) {
        hasAllMacros = false;
        hasAllSodium = false;
        complete = false;
        nonOptionalResolved += 1;
      }
      traces.push({
        ingredient_id: ing.id,
        raw_name: ing.raw_name,
        resolved_food_name: food?.name ?? null,
        edible_grams: round1(edibleGrams * scale),
        kcal,
        protein_g: null,
        carbs_g: null,
        fat_g: null,
        sodium_mg: null,
        status: "kcal_override_only"
      });
      continue;
    }

    if (!food || !nutrition) {
      if (ing.optional) {
        traces.push({
          ingredient_id: ing.id,
          raw_name: ing.raw_name,
          resolved_food_name: food?.name ?? null,
          edible_grams: edibleGrams !== null ? round1(edibleGrams * scale) : null,
          kcal: null,
          protein_g: null,
          carbs_g: null,
          fat_g: null,
          sodium_mg: null,
          status: "optional_skipped"
        });
      } else {
        complete = false;
        hasAllMacros = false;
        hasAllSodium = false;
        missingIngredients.push(ing.raw_name);
        traces.push({
          ingredient_id: ing.id,
          raw_name: ing.raw_name,
          resolved_food_name: food?.name ?? null,
          edible_grams: edibleGrams !== null ? round1(edibleGrams * scale) : null,
          kcal: null,
          protein_g: null,
          carbs_g: null,
          fat_g: null,
          sodium_mg: null,
          status: "unmatched_food"
        });
      }
      continue;
    }

    if (edibleGrams === null) {
      if (ing.optional) {
        traces.push({
          ingredient_id: ing.id,
          raw_name: ing.raw_name,
          resolved_food_name: food.name,
          edible_grams: null,
          kcal: null,
          protein_g: null,
          carbs_g: null,
          fat_g: null,
          sodium_mg: null,
          status: "optional_skipped"
        });
      } else {
        complete = false;
        hasAllMacros = false;
        hasAllSodium = false;
        missingIngredients.push(ing.raw_name);
        traces.push({
          ingredient_id: ing.id,
          raw_name: ing.raw_name,
          resolved_food_name: food.name,
          edible_grams: null,
          kcal: null,
          protein_g: null,
          carbs_g: null,
          fat_g: null,
          sodium_mg: null,
          status: "unconvertible_amount"
        });
      }
      continue;
    }

    const factor = (edibleGrams / 100) * scale;
    const kcal = round1(nutrition.kcal * factor);
    const protein = nutrition.protein !== null ? round1(nutrition.protein * factor) : null;
    const carbs = nutrition.carbs !== null ? round1(nutrition.carbs * factor) : null;
    const fat = nutrition.fat !== null ? round1(nutrition.fat * factor) : null;
    const sodium = nutrition.sodium_mg !== null ? round1(nutrition.sodium_mg * factor) : null;

    totalKcal += kcal;
    hasAnyKcal = true;

    if (protein !== null) totalProtein += protein;
    else if (!ing.optional) hasAllMacros = false;

    if (carbs !== null) totalCarbs += carbs;
    else if (!ing.optional) hasAllMacros = false;

    if (fat !== null) totalFat += fat;
    else if (!ing.optional) hasAllMacros = false;

    if (sodium !== null) totalSodium += sodium;
    else if (!ing.optional) hasAllSodium = false;

    if (!ing.optional) {
      nonOptionalResolved += 1;
      if (protein === null || carbs === null || fat === null || sodium === null) {
        complete = false;
      }
    }

    sourceMap.set(nutrition.source_code, {
      source_code: nutrition.source_code,
      source_url: nutrition.source_url
    });

    traces.push({
      ingredient_id: ing.id,
      raw_name: ing.raw_name,
      resolved_food_name: food.name,
      edible_grams: round1(edibleGrams * scale),
      kcal,
      protein_g: protein,
      carbs_g: carbs,
      fat_g: fat,
      sodium_mg: sodium,
      status: "resolved"
    });
  }

  if (nonOptionalTotal === 0) {
    complete = false;
  }

  const coverageRatio =
    nonOptionalTotal > 0 ? Math.round((nonOptionalResolved / nonOptionalTotal) * 100) / 100 : 0;

  const perServingDiv = basisServings > 0 ? basisServings : 1;

  return {
    complete,
    label: complete ? "参考估算" : "部分估算",
    coverage_ratio: coverageRatio,
    servings_basis: basisServings,
    kcal: hasAnyKcal ? round1(totalKcal / perServingDiv) : null,
    protein_g: hasAnyKcal && hasAllMacros ? round1(totalProtein / perServingDiv) : null,
    carbs_g: hasAnyKcal && hasAllMacros ? round1(totalCarbs / perServingDiv) : null,
    fat_g: hasAnyKcal && hasAllMacros ? round1(totalFat / perServingDiv) : null,
    sodium_mg: hasAnyKcal && hasAllSodium ? round1(totalSodium / perServingDiv) : null,
    missing_ingredients: missingIngredients,
    sources: Array.from(sourceMap.values()),
    ingredients: traces
  };
}

export function createNutritionSnapshot(
  recipe: Pick<RecipeDetail, "dish_role" | "ingredients" | "servings">,
  servingsEaten: number,
  ctx: NutritionLookupContext
): NutritionSnapshot {
  const { ingredients: _, ...perServing } = estimateRecipeNutrition(
    recipe.ingredients,
    recipe.servings,
    servingsEaten,
    ctx
  );
  const pagodaGrams: Partial<Record<PagodaGroup, number>> = {};
  for (const ingredient of recipe.ingredients) {
    if (!ingredient.food_id || ingredient.grams === null) continue;
    const food = ctx.foodsById.get(ingredient.food_id);
    if (!food) continue;
    const group = food.pagoda_group;
    pagodaGrams[group] = (pagodaGrams[group] ?? 0) + ingredient.grams / recipe.servings;
  }
  return scaleNutritionSnapshot({
    ...perServing,
    servings_basis: 1,
    dish_role: recipe.dish_role,
    pagoda_grams: pagodaGrams
  }, servingsEaten);
}

export function scaleNutritionSnapshot(
  snapshot: NutritionSnapshot,
  newServingsEaten: number
): NutritionSnapshot {
  const ratio =
    snapshot.servings_basis > 0 ? newServingsEaten / snapshot.servings_basis : 1;
  const scaled: NutritionSnapshot = {
    ...snapshot,
    servings_basis: newServingsEaten,
    kcal: snapshot.kcal !== null ? round1(snapshot.kcal * ratio) : null,
    protein_g: snapshot.protein_g !== null ? round1(snapshot.protein_g * ratio) : null,
    carbs_g: snapshot.carbs_g !== null ? round1(snapshot.carbs_g * ratio) : null,
    fat_g: snapshot.fat_g !== null ? round1(snapshot.fat_g * ratio) : null,
    sodium_mg: snapshot.sodium_mg !== null ? round1(snapshot.sodium_mg * ratio) : null
  };
  if (snapshot.pagoda_grams) {
    scaled.pagoda_grams = Object.fromEntries(
      Object.entries(snapshot.pagoda_grams).map(([group, grams]) => [group, grams * ratio])
    );
  }
  return scaled;
}
