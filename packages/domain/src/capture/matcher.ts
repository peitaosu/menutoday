import type {
  CandidateFoodHint,
  CanonicalFood,
  FoodAlias,
  PreviewIngredient
} from "../schemas/index.js";

export interface IngredientMatcherContext {
  foods: CanonicalFood[];
  aliases: FoodAlias[];
}

export interface IngredientMatch {
  matched_food_id: string | null;
  matched_food_name: string | null;
  confidence: "exact" | "fuzzy" | "unmatched";
  candidate_foods: CandidateFoodHint[];
}

export function matchIngredientName(
  rawName: string,
  ctx: IngredientMatcherContext
): IngredientMatch {
  const lower = rawName.trim().toLowerCase();
  if (!lower) {
    return {
      matched_food_id: null,
      matched_food_name: null,
      confidence: "unmatched",
      candidate_foods: []
    };
  }

  const exactAlias = ctx.aliases.find((a) => a.alias.toLowerCase() === lower);
  const exactFood = exactAlias
    ? ctx.foods.find((f) => f.id === exactAlias.food_id)
    : ctx.foods.find((f) => f.name.toLowerCase() === lower);

  if (exactFood) {
    return {
      matched_food_id: exactFood.id,
      matched_food_name: exactFood.name,
      confidence: "exact",
      candidate_foods: [{ id: exactFood.id, name: exactFood.name }]
    };
  }

  const fuzzyCandidates: CandidateFoodHint[] = [];
  for (const food of ctx.foods) {
    if (
      lower.includes(food.name.toLowerCase()) ||
      food.name.toLowerCase().includes(lower)
    ) {
      fuzzyCandidates.push({ id: food.id, name: food.name });
    }
  }
  for (const alias of ctx.aliases) {
    if (alias.alias.length >= 2 && lower.includes(alias.alias.toLowerCase())) {
      const f = ctx.foods.find((x) => x.id === alias.food_id);
      if (f && !fuzzyCandidates.some((c) => c.id === f.id)) {
        fuzzyCandidates.push({ id: f.id, name: f.name });
      }
    }
  }

  return {
    matched_food_id: null,
    matched_food_name: null,
    confidence: fuzzyCandidates.length > 0 ? "fuzzy" : "unmatched",
    candidate_foods: fuzzyCandidates.slice(0, 5)
  };
}

export function parseAmountFields(amountText: string): {
  raw_amount_text: string;
  raw_unit: string;
  grams: number | null;
} {
  const cleaned = amountText.trim();
  const pairMatch = cleaned.match(
    /^(\d+(?:\.\d+)?|\.\d+)\s*(kg|g|ml|l|克|千克|公斤|斤|两|毫升|升|个|根|瓣|勺|大勺|小勺|汤匙|茶匙|杯|tbsp|tsp|cup|cups|teaspoon|teaspoons|tablespoon|tablespoons|clove|cloves|slice|slices|片|块|把|颗|只|条|枚|棵|支|粒|pc|pcs|piece|pieces)$/i
  );
  const rawUnit = pairMatch?.[2] ?? "";
  let grams: number | null = null;
  if (pairMatch?.[1] && rawUnit) {
    const n = Number(pairMatch[1]);
    const u = rawUnit.toLowerCase();
    if (u === "g" || u === "克") grams = n;
    else if (u === "kg" || u === "千克" || u === "公斤") grams = n * 1000;
    else if (u === "斤") grams = n * 500;
    else if (u === "两") grams = n * 50;
  }
  return { raw_amount_text: cleaned, raw_unit: rawUnit, grams };
}

export function canonicalizeIngredient(
  raw: {
    raw_name: string;
    raw_amount_text?: string;
    raw_unit?: string;
    grams?: number | null;
    group_label?: string | null;
    optional?: boolean;
  },
  ctx: IngredientMatcherContext
): PreviewIngredient {
  const amount = parseAmountFields(raw.raw_amount_text ?? "");
  const match = matchIngredientName(raw.raw_name, ctx);
  return {
    raw_name: raw.raw_name.trim(),
    raw_amount_text: amount.raw_amount_text,
    raw_unit: amount.raw_unit || (raw.raw_unit ?? ""),
    grams: amount.grams ?? raw.grams ?? null,
    input_state: "raw",
    group_label: raw.group_label ?? null,
    optional: raw.optional ?? false,
    matched_food_id: match.matched_food_id,
    matched_food_name: match.matched_food_name,
    confidence: match.confidence,
    candidate_foods: match.candidate_foods
  };
}
