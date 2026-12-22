import { z } from "zod";

export const EntityIdSchema = z.string().min(1).max(128);
export const LocalDateSchema = z.iso.date();
export const TimestampSchema = z.iso.datetime();
export const ClientEpochMsSchema = z.int().nonnegative();

export const DishRoleSchema = z.enum([
  "meat",
  "vegetable",
  "mixed",
  "soup",
  "staple",
  "cold_dish",
  "dessert",
  "drink",
  "condiment"
]);
export type DishRole = z.infer<typeof DishRoleSchema>;

export const DISH_ROLE_LABELS: Record<DishRole, string> = {
  meat: "荤菜",
  vegetable: "素菜",
  mixed: "荤素同炒",
  soup: "汤羹",
  staple: "主食",
  cold_dish: "凉拌",
  dessert: "甜品",
  drink: "饮品",
  condiment: "调味料"
};

export const PagodaGroupSchema = z.enum([
  "grain_tuber",
  "vegetable",
  "dark_vegetable",
  "fruit",
  "animal_protein",
  "dairy",
  "soy_nut",
  "cooking_oil",
  "condiment_salt",
  "other"
]);
export type PagodaGroup = z.infer<typeof PagodaGroupSchema>;

export const PAGODA_GROUP_LABELS: Record<PagodaGroup, string> = {
  grain_tuber: "谷薯类",
  vegetable: "浅色蔬菜",
  dark_vegetable: "深色蔬菜",
  fruit: "水果类",
  animal_protein: "鱼禽肉蛋",
  dairy: "奶及奶制品",
  soy_nut: "大豆及坚果类",
  cooking_oil: "烹调油",
  condiment_salt: "盐及调味品",
  other: "其他"
};

export const PAGODA_ADULT_BASELINES: Record<
  Exclude<PagodaGroup, "dark_vegetable" | "other">,
  { minG: number | null; maxG: number | null }
> = {
  grain_tuber: { minG: 200, maxG: 300 },
  vegetable: { minG: 300, maxG: null },
  fruit: { minG: 200, maxG: 350 },
  animal_protein: { minG: 120, maxG: 200 },
  dairy: { minG: 300, maxG: 300 },
  soy_nut: { minG: 25, maxG: 35 },
  cooking_oil: { minG: null, maxG: 30 },
  condiment_salt: { minG: null, maxG: 5 }
};

export const ADULT_SODIUM_LIMIT_MG = 2000;

export const AllergenGroupSchema = z.enum([
  "seafood",
  "nuts",
  "dairy",
  "soy",
  "egg"
]);
export type AllergenGroup = z.infer<typeof AllergenGroupSchema>;

export const ALLERGEN_LABELS: Record<AllergenGroup, string> = {
  seafood: "海鲜",
  nuts: "坚果",
  dairy: "乳制品",
  soy: "豆制品",
  egg: "蛋"
};

export const MarketAisleSchema = z.enum([
  "produce",
  "meat_seafood",
  "dairy_egg",
  "tofu_soy",
  "dry_goods",
  "condiments",
  "staples",
  "frozen",
  "bakery_drink",
  "other"
]);
export type MarketAisle = z.infer<typeof MarketAisleSchema>;

export const MARKET_AISLE_LABELS: Record<MarketAisle, string> = {
  produce: "蔬果",
  meat_seafood: "肉禽水产",
  dairy_egg: "蛋奶",
  tofu_soy: "豆制品",
  dry_goods: "干货菌菇",
  condiments: "调味酱料",
  staples: "米面粮油",
  frozen: "冷冻速食",
  bakery_drink: "烘焙饮品",
  other: "其他"
};

export const SeasonSchema = z.enum(["spring", "summer", "autumn", "winter"]);
export type Season = z.infer<typeof SeasonSchema>;

export const MealSlotSchema = z.enum(["breakfast", "lunch", "dinner"]);
export type MealSlot = z.infer<typeof MealSlotSchema>;

export const LogMealSlotSchema = z.enum([
  "breakfast",
  "lunch",
  "dinner",
  "snack"
]);
export type LogMealSlot = z.infer<typeof LogMealSlotSchema>;

export const IngredientStateSchema = z.enum(["raw", "dry", "soaked"]);
export type IngredientState = z.infer<typeof IngredientStateSchema>;

export const GenerateModeSchema = z.enum(["smart", "random", "balanced"]);
export type GenerateMode = z.infer<typeof GenerateModeSchema>;

export const MenuStatusSchema = z.enum(["draft", "pinned"]);
export type MenuStatus = z.infer<typeof MenuStatusSchema>;

export const AliasSourceSchema = z.enum(["seed", "user"]);
export type AliasSource = z.infer<typeof AliasSourceSchema>;

export const DraftKindSchema = z.enum(["recipe_idea", "capture_pending"]);
export type DraftKind = z.infer<typeof DraftKindSchema>;
