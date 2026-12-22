import {
  MARKET_AISLE_LABELS,
  type CanonicalFood,
  type MarketAisle,
  type ShoppingAisleGroup,
  type ShoppingItem
} from "../schemas/index.js";

export interface ShoppingDishInput {
  recipe_name: string;
  recipe_servings: number;
  servings_override: number | null;
  ingredients: Array<{
    food_id: string | null;
    raw_name: string;
    raw_amount_text: string;
    raw_unit: string;
    grams: number | null;
    optional: boolean;
  }>;
}

export interface StoredShoppingCheck {
  food_key: string;
  checked: boolean;
  client_ts: number;
}

const AISLE_ORDER: MarketAisle[] = [
  "produce",
  "meat_seafood",
  "dairy_egg",
  "tofu_soy",
  "dry_goods",
  "staples",
  "condiments",
  "frozen",
  "bakery_drink",
  "other"
];

export function buildFoodKey(foodId: string | null, rawName: string): string {
  if (foodId) return `food:${foodId}`;
  return `raw:${rawName.trim().toLowerCase()}`;
}

export function shouldApplyShoppingCheck(
  existingClientTs: number | undefined,
  incomingClientTs: number
): boolean {
  if (existingClientTs === undefined) return true;
  return incomingClientTs >= existingClientTs;
}

export function buildShoppingGroups(input: {
  dishes: ShoppingDishInput[];
  servingsScale: number;
  foodsById: Map<string, CanonicalFood>;
  pantryFoodIds: Set<string>;
  checksByKey: Map<string, StoredShoppingCheck>;
}): ShoppingAisleGroup[] {
  const itemMap = new Map<
    string,
    {
      food_key: string;
      food_id: string | null;
      name: string;
      market_aisle: MarketAisle;
      total_grams: number;
      has_grams: boolean;
      unconvertible: Array<{
        raw_amount_text: string;
        raw_unit: string;
        recipe_name: string;
      }>;
      in_pantry: boolean;
      recipes: Set<string>;
    }
  >();

  for (const dish of input.dishes) {
    const multiplier =
      dish.servings_override !== null && dish.recipe_servings > 0
        ? dish.servings_override / dish.recipe_servings
        : input.servingsScale;

    for (const ing of dish.ingredients) {
      const food = ing.food_id ? (input.foodsById.get(ing.food_id) ?? null) : null;
      const foodKey = buildFoodKey(food?.id ?? null, ing.raw_name);
      let acc = itemMap.get(foodKey);
      if (!acc) {
        acc = {
          food_key: foodKey,
          food_id: food?.id ?? null,
          name: food?.name ?? ing.raw_name,
          market_aisle: food?.market_aisle ?? "other",
          total_grams: 0,
          has_grams: false,
          unconvertible: [],
          in_pantry: food ? input.pantryFoodIds.has(food.id) : false,
          recipes: new Set<string>()
        };
        itemMap.set(foodKey, acc);
      }

      acc.recipes.add(dish.recipe_name);
      if (ing.grams !== null && ing.grams > 0) {
        acc.total_grams += ing.grams * multiplier;
        acc.has_grams = true;
      } else if (ing.raw_amount_text || ing.raw_unit) {
        acc.unconvertible.push({
          raw_amount_text: ing.raw_amount_text,
          raw_unit: ing.raw_unit,
          recipe_name: dish.recipe_name
        });
      }
    }
  }

  const byAisle = new Map<MarketAisle, ShoppingItem[]>();
  for (const acc of itemMap.values()) {
    const check = input.checksByKey.get(acc.food_key);
    const item: ShoppingItem = {
      food_key: acc.food_key,
      food_id: acc.food_id,
      name: acc.name,
      market_aisle: acc.market_aisle,
      total_grams: acc.has_grams ? Math.round(acc.total_grams * 10) / 10 : null,
      unconvertible: acc.unconvertible,
      in_pantry: acc.in_pantry,
      checked: check ? check.checked : acc.in_pantry,
      client_ts: check ? check.client_ts : 0,
      recipes: Array.from(acc.recipes)
    };
    const list = byAisle.get(acc.market_aisle) ?? [];
    list.push(item);
    byAisle.set(acc.market_aisle, list);
  }

  const groups: ShoppingAisleGroup[] = [];
  for (const aisle of AISLE_ORDER) {
    const items = byAisle.get(aisle);
    if (items && items.length > 0) {
      items.sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
      groups.push({
        market_aisle: aisle,
        label: MARKET_AISLE_LABELS[aisle],
        items
      });
    }
  }

  return groups;
}
