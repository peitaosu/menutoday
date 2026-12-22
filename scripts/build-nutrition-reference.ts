import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  type AllergenGroup,
  type IngredientState,
  type MarketAisle,
  type PagodaGroup
} from "@menu-today/domain/schemas";
import {
  canonicalFoods,
  foodAliases,
  nutritions,
  type AppDb
} from "@menu-today/db";

export interface SeedFoodEntry {
  id: string;
  name: string;
  pagodaGroup: PagodaGroup;
  allergens: AllergenGroup[];
  aisle: MarketAisle;
  defaultState?: IngredientState;
  aliases: Array<
    | string
    | {
        alias: string;
        unitName?: string;
        gramsPerUnit?: number;
        inputState?: IngredientState;
      }
  >;
  nutrition: {
    id: string;
    kcal: number;
    protein: number | null;
    carbs: number | null;
    fat: number | null;
    sodiumMg: number | null;
    edibleRatio?: number;
    rehydrationFactor?: number;
    densityGPerMl?: number | null;
    perPieceG?: number | null;
    sourceCode: string;
    sourceUrl: string;
  };
}

const CFCT_URL = "https://www.chinacdc.cn/en/";
const USDA_URL = "https://fdc.nal.usda.gov/download-datasets/";

export const SEED_FOOD_ENTRIES: SeedFoodEntry[] = [
  {
    id: "food_pork_lean",
    name: "猪瘦肉",
    pagodaGroup: "animal_protein",
    allergens: [],
    aisle: "meat_seafood",
    aliases: ["猪肉", "瘦肉", "里脊肉", "猪里脊", "肉丝", "肉末", "肉馅", "猪梅花肉", "pork", "pork loin"],
    nutrition: { id: "cfct:08-1-101", kcal: 143, protein: 20.3, carbs: 1.5, fat: 6.2, sodiumMg: 65, edibleRatio: 1, sourceCode: "CFCT6:08-1-101", sourceUrl: CFCT_URL }
  },
  {
    id: "food_pork_belly",
    name: "五花肉",
    pagodaGroup: "animal_protein",
    allergens: [],
    aisle: "meat_seafood",
    aliases: ["猪五花", "带皮五花肉", "pork belly"],
    nutrition: { id: "cfct:08-1-104", kcal: 395, protein: 13.2, carbs: 2.4, fat: 37.0, sodiumMg: 59, edibleRatio: 1, sourceCode: "CFCT6:08-1-104", sourceUrl: CFCT_URL }
  },
  {
    id: "food_pork_ribs",
    name: "猪排骨",
    pagodaGroup: "animal_protein",
    allergens: [],
    aisle: "meat_seafood",
    aliases: ["排骨", "肋排", "仔排", "pork ribs"],
    nutrition: { id: "cfct:08-1-110", kcal: 278, protein: 18.3, carbs: 0.7, fat: 22.1, sodiumMg: 71, edibleRatio: 0.68, sourceCode: "CFCT6:08-1-110", sourceUrl: CFCT_URL }
  },
  {
    id: "food_beef",
    name: "牛肉",
    pagodaGroup: "animal_protein",
    allergens: [],
    aisle: "meat_seafood",
    aliases: ["牛腩", "牛里脊", "肥牛", "牛腱", "牛肉片", "beef"],
    nutrition: { id: "cfct:08-2-101", kcal: 125, protein: 19.9, carbs: 2.0, fat: 4.2, sodiumMg: 84, edibleRatio: 1, sourceCode: "CFCT6:08-2-101", sourceUrl: CFCT_URL }
  },
  {
    id: "food_lamb",
    name: "羊肉",
    pagodaGroup: "animal_protein",
    allergens: [],
    aisle: "meat_seafood",
    aliases: ["羊腩", "羊腿肉", "羊肉片", "lamb", "mutton"],
    nutrition: { id: "cfct:08-3-101", kcal: 203, protein: 19.0, carbs: 0, fat: 14.1, sodiumMg: 80, edibleRatio: 1, sourceCode: "CFCT6:08-3-101", sourceUrl: CFCT_URL }
  },
  {
    id: "food_chicken_breast",
    name: "鸡胸肉",
    pagodaGroup: "animal_protein",
    allergens: [],
    aisle: "meat_seafood",
    aliases: ["鸡肉", "鸡脯肉", "鸡丁", "chicken breast", "chicken"],
    nutrition: { id: "cfct:09-1-102", kcal: 118, protein: 24.6, carbs: 0.6, fat: 1.9, sodiumMg: 45, edibleRatio: 1, sourceCode: "CFCT6:09-1-102", sourceUrl: CFCT_URL }
  },
  {
    id: "food_chicken_thigh",
    name: "鸡腿",
    pagodaGroup: "animal_protein",
    allergens: [],
    aisle: "meat_seafood",
    aliases: ["鸡翅", "鸡翅中", "琵琶腿", "鸡腿肉", "chicken thigh", "chicken wing"],
    nutrition: { id: "cfct:09-1-105", kcal: 181, protein: 16.0, carbs: 0, fat: 13.0, sodiumMg: 76, edibleRatio: 0.72, perPieceG: 140, sourceCode: "CFCT6:09-1-105", sourceUrl: CFCT_URL }
  },
  {
    id: "food_shrimp",
    name: "虾",
    pagodaGroup: "animal_protein",
    allergens: ["seafood"],
    aisle: "meat_seafood",
    aliases: ["基围虾", "明虾", "大虾", "虾仁", "鲜虾", "shrimp", "prawn"],
    nutrition: { id: "cfct:12-2-101", kcal: 93, protein: 18.6, carbs: 2.8, fat: 0.8, sodiumMg: 165, edibleRatio: 0.65, perPieceG: 15, sourceCode: "CFCT6:12-2-101", sourceUrl: CFCT_URL }
  },
  {
    id: "food_fish",
    name: "鲈鱼",
    pagodaGroup: "animal_protein",
    allergens: ["seafood"],
    aisle: "meat_seafood",
    aliases: ["草鱼", "鲫鱼", "黑鱼", "鱼片", "巴沙鱼", "龙利鱼", "三文鱼", "鳕鱼", "鱼", "fish", "sea bass"],
    nutrition: { id: "cfct:12-1-108", kcal: 105, protein: 18.6, carbs: 0, fat: 3.4, sodiumMg: 144, edibleRatio: 0.68, sourceCode: "CFCT6:12-1-108", sourceUrl: CFCT_URL }
  },
  {
    id: "food_egg",
    name: "鸡蛋",
    pagodaGroup: "animal_protein",
    allergens: ["egg"],
    aisle: "dairy_egg",
    aliases: ["土鸡蛋", "蛋", "蛋液", "咸鸭蛋", "皮蛋", "鹌鹑蛋", "egg", "eggs"],
    nutrition: { id: "cfct:11-1-101", kcal: 144, protein: 13.3, carbs: 2.8, fat: 8.8, sodiumMg: 131, edibleRatio: 0.88, perPieceG: 50, sourceCode: "CFCT6:11-1-101", sourceUrl: CFCT_URL }
  },
  {
    id: "food_tofu",
    name: "豆腐",
    pagodaGroup: "soy_nut",
    allergens: ["soy"],
    aisle: "tofu_soy",
    aliases: ["嫩豆腐", "老豆腐", "北豆腐", "南豆腐", "内酯豆腐", "豆腐干", "豆干", "千张", "腐竹", "tofu"],
    nutrition: { id: "cfct:03-1-105", kcal: 82, protein: 8.1, carbs: 4.2, fat: 3.7, sodiumMg: 7, edibleRatio: 1, perPieceG: 300, sourceCode: "CFCT6:03-1-105", sourceUrl: CFCT_URL }
  },
  {
    id: "food_milk",
    name: "纯牛奶",
    pagodaGroup: "dairy",
    allergens: ["dairy"],
    aisle: "dairy_egg",
    aliases: ["牛奶", "鲜奶", "酸奶", "淡奶油", "芝士", "奶酪", "黄油", "milk", "dairy"],
    nutrition: { id: "cfct:10-1-101", kcal: 54, protein: 3.0, carbs: 3.4, fat: 3.2, sodiumMg: 37, densityGPerMl: 1.03, sourceCode: "CFCT6:10-1-101", sourceUrl: CFCT_URL }
  },
  {
    id: "food_peanut",
    name: "花生",
    pagodaGroup: "soy_nut",
    allergens: ["nuts"],
    aisle: "dry_goods",
    aliases: ["花生米", "花生仁", "核桃", "腰果", "杏仁", "芝麻", "peanut", "nuts"],
    nutrition: { id: "cfct:07-1-101", kcal: 567, protein: 24.8, carbs: 21.7, fat: 44.3, sodiumMg: 4, sourceCode: "CFCT6:07-1-101", sourceUrl: CFCT_URL }
  },
  {
    id: "food_rice",
    name: "大米",
    pagodaGroup: "grain_tuber",
    allergens: [],
    aisle: "staples",
    aliases: ["米饭", "粳米", "糯米", "小米", "燕麦", "rice"],
    nutrition: { id: "cfct:01-2-101", kcal: 346, protein: 7.4, carbs: 77.9, fat: 0.8, sodiumMg: 3.8, sourceCode: "CFCT6:01-2-101", sourceUrl: CFCT_URL }
  },
  {
    id: "food_flour",
    name: "面粉",
    pagodaGroup: "grain_tuber",
    allergens: [],
    aisle: "staples",
    aliases: ["中筋面粉", "低筋面粉", "高筋面粉", "小麦粉", "面条", "挂面", "饺子皮", "馒头", "面包", "吐司", "淀粉", "玉米淀粉", "生粉", "flour", "noodles"],
    nutrition: { id: "cfct:01-1-101", kcal: 344, protein: 11.2, carbs: 73.6, fat: 1.5, sodiumMg: 3.1, sourceCode: "CFCT6:01-1-101", sourceUrl: CFCT_URL }
  },
  {
    id: "food_potato",
    name: "土豆",
    pagodaGroup: "grain_tuber",
    allergens: [],
    aisle: "produce",
    aliases: ["马铃薯", "土豆丝", "红薯", "地瓜", "山药", "芋头", "莲藕", "玉米", "potato"],
    nutrition: { id: "cfct:02-1-101", kcal: 81, protein: 2.0, carbs: 17.8, fat: 0.2, sodiumMg: 2.7, edibleRatio: 0.9, perPieceG: 200, sourceCode: "CFCT6:02-1-101", sourceUrl: CFCT_URL }
  },
  {
    id: "food_tomato",
    name: "西红柿",
    pagodaGroup: "dark_vegetable",
    allergens: [],
    aisle: "produce",
    aliases: ["番茄", "圣女果", "tomato", "tomatoes"],
    nutrition: { id: "cfct:04-5-101", kcal: 19, protein: 0.9, carbs: 4.0, fat: 0.2, sodiumMg: 5, edibleRatio: 0.97, perPieceG: 180, sourceCode: "CFCT6:04-5-101", sourceUrl: CFCT_URL }
  },
  {
    id: "food_spinach",
    name: "菠菜",
    pagodaGroup: "dark_vegetable",
    allergens: [],
    aisle: "produce",
    aliases: ["油菜", "小油菜", "上海青", "青菜", "菜心", "生菜", "空心菜", "油麦菜", "芥蓝", "苋菜", "韭菜", "莴笋叶", "spinach", "greens"],
    nutrition: { id: "cfct:04-3-101", kcal: 28, protein: 2.6, carbs: 4.5, fat: 0.3, sodiumMg: 85, edibleRatio: 0.89, sourceCode: "CFCT6:04-3-101", sourceUrl: CFCT_URL }
  },
  {
    id: "food_broccoli",
    name: "西兰花",
    pagodaGroup: "dark_vegetable",
    allergens: [],
    aisle: "produce",
    aliases: ["绿花菜", "花椰菜", "花菜", "菜花", "broccoli"],
    nutrition: { id: "cfct:04-4-102", kcal: 36, protein: 4.1, carbs: 4.3, fat: 0.6, sodiumMg: 18.8, edibleRatio: 0.81, perPieceG: 300, sourceCode: "CFCT6:04-4-102", sourceUrl: CFCT_URL }
  },
  {
    id: "food_carrot",
    name: "胡萝卜",
    pagodaGroup: "dark_vegetable",
    allergens: [],
    aisle: "produce",
    aliases: ["红萝卜", "南瓜", "carrot"],
    nutrition: { id: "cfct:04-1-105", kcal: 39, protein: 1.0, carbs: 8.8, fat: 0.2, sodiumMg: 71, edibleRatio: 0.94, perPieceG: 120, sourceCode: "CFCT6:04-1-105", sourceUrl: CFCT_URL }
  },
  {
    id: "food_pepper",
    name: "青椒",
    pagodaGroup: "dark_vegetable",
    allergens: [],
    aisle: "produce",
    aliases: ["辣椒", "彩椒", "红椒", "尖椒", "小米椒", "线椒", "二荆条", "甜椒", "bell pepper", "chili"],
    nutrition: { id: "cfct:04-5-110", kcal: 22, protein: 1.0, carbs: 5.4, fat: 0.2, sodiumMg: 3.3, edibleRatio: 0.86, perPieceG: 60, sourceCode: "CFCT6:04-5-110", sourceUrl: CFCT_URL }
  },
  {
    id: "food_cucumber",
    name: "黄瓜",
    pagodaGroup: "vegetable",
    allergens: [],
    aisle: "produce",
    aliases: ["青瓜", "小黄瓜", "西葫芦", "冬瓜", "丝瓜", "苦瓜", "cucumber"],
    nutrition: { id: "cfct:04-5-104", kcal: 16, protein: 0.8, carbs: 2.9, fat: 0.2, sodiumMg: 4.9, edibleRatio: 0.92, perPieceG: 180, sourceCode: "CFCT6:04-5-104", sourceUrl: CFCT_URL }
  },
  {
    id: "food_eggplant",
    name: "茄子",
    pagodaGroup: "vegetable",
    allergens: [],
    aisle: "produce",
    aliases: ["长茄子", "圆茄子", "紫茄子", "eggplant"],
    nutrition: { id: "cfct:04-5-107", kcal: 23, protein: 1.1, carbs: 4.9, fat: 0.2, sodiumMg: 5.4, edibleRatio: 0.9, perPieceG: 200, sourceCode: "CFCT6:04-5-107", sourceUrl: CFCT_URL }
  },
  {
    id: "food_cabbage",
    name: "白菜",
    pagodaGroup: "vegetable",
    allergens: [],
    aisle: "produce",
    aliases: ["大白菜", "娃娃菜", "包菜", "卷心菜", "圆白菜", "甘蓝", "白萝卜", "萝卜", "芹菜", "西芹", "豆芽", "绿豆芽", "洋葱", "cabbage", "onion"],
    nutrition: { id: "cfct:04-3-105", kcal: 17, protein: 1.5, carbs: 3.2, fat: 0.1, sodiumMg: 57, edibleRatio: 0.85, sourceCode: "CFCT6:04-3-105", sourceUrl: CFCT_URL }
  },
  {
    id: "food_green_bean",
    name: "四季豆",
    pagodaGroup: "vegetable",
    allergens: [],
    aisle: "produce",
    aliases: ["豆角", "豇豆", "荷兰豆", "毛豆", "豌豆", "青豆", "green beans"],
    nutrition: { id: "cfct:04-6-101", kcal: 30, protein: 2.0, carbs: 5.7, fat: 0.4, sodiumMg: 8.6, edibleRatio: 0.95, sourceCode: "CFCT6:04-6-101", sourceUrl: CFCT_URL }
  },
  {
    id: "food_mushroom",
    name: "香菇",
    pagodaGroup: "vegetable",
    allergens: [],
    aisle: "produce",
    aliases: ["平菇", "金针菇", "杏鲍菇", "口蘑", "白玉菇", "茶树菇", "蘑菇", "mushroom"],
    nutrition: { id: "cfct:05-1-101", kcal: 26, protein: 2.2, carbs: 5.2, fat: 0.3, sodiumMg: 1.4, edibleRatio: 0.93, sourceCode: "CFCT6:05-1-101", sourceUrl: CFCT_URL }
  },
  {
    id: "food_wood_ear",
    name: "木耳",
    pagodaGroup: "vegetable",
    allergens: [],
    aisle: "dry_goods",
    defaultState: "dry",
    aliases: [
      { alias: "干木耳", inputState: "dry" },
      { alias: "黑木耳", inputState: "dry" },
      { alias: "泡发木耳", inputState: "soaked" },
      { alias: "水发木耳", inputState: "soaked" },
      "银耳",
      "wood ear"
    ],
    nutrition: { id: "cfct:05-1-112", kcal: 265, protein: 12.1, carbs: 65.5, fat: 1.5, sodiumMg: 48.5, edibleRatio: 1, rehydrationFactor: 10, sourceCode: "CFCT6:05-1-112", sourceUrl: CFCT_URL }
  },
  {
    id: "food_apple",
    name: "苹果",
    pagodaGroup: "fruit",
    allergens: [],
    aisle: "produce",
    aliases: ["香蕉", "橙子", "柠檬", "梨", "草莓", "芒果", "菠萝", "apple", "lemon"],
    nutrition: { id: "cfct:06-1-101", kcal: 53, protein: 0.4, carbs: 13.7, fat: 0.2, sodiumMg: 1.6, edibleRatio: 0.85, perPieceG: 180, sourceCode: "CFCT6:06-1-101", sourceUrl: CFCT_URL }
  },
  {
    id: "food_cooking_oil",
    name: "食用油",
    pagodaGroup: "cooking_oil",
    allergens: [],
    aisle: "staples",
    aliases: ["植物油", "花生油", "菜籽油", "玉米油", "大豆油", "橄榄油", "香油", "芝麻油", "猪油", "油", "cooking oil", "oil"],
    nutrition: { id: "cfct:19-1-101", kcal: 899, protein: 0, carbs: 0, fat: 99.9, sodiumMg: 0, densityGPerMl: 0.92, sourceCode: "CFCT6:19-1-101", sourceUrl: CFCT_URL }
  },
  {
    id: "food_salt",
    name: "盐",
    pagodaGroup: "condiment_salt",
    allergens: [],
    aisle: "condiments",
    aliases: ["食盐", "精盐", "海盐", "salt"],
    nutrition: { id: "cfct:20-1-101", kcal: 0, protein: 0, carbs: 0, fat: 0, sodiumMg: 39311, sourceCode: "CFCT6:20-1-101", sourceUrl: CFCT_URL }
  },
  {
    id: "food_soy_sauce",
    name: "生抽",
    pagodaGroup: "condiment_salt",
    allergens: ["soy"],
    aisle: "condiments",
    aliases: ["酱油", "老抽", "味极鲜", "蒸鱼豉油", "豉油", "soy sauce"],
    nutrition: { id: "cfct:20-2-101", kcal: 63, protein: 5.6, carbs: 9.9, fat: 0.1, sodiumMg: 5757, densityGPerMl: 1.15, sourceCode: "CFCT6:20-2-101", sourceUrl: CFCT_URL }
  },
  {
    id: "food_oyster_sauce",
    name: "蚝油",
    pagodaGroup: "condiment_salt",
    allergens: ["seafood"],
    aisle: "condiments",
    aliases: ["oyster sauce"],
    nutrition: { id: "cfct:20-2-108", kcal: 114, protein: 3.1, carbs: 24.4, fat: 0.3, sodiumMg: 4650, densityGPerMl: 1.2, sourceCode: "CFCT6:20-2-108", sourceUrl: CFCT_URL }
  },
  {
    id: "food_doubanjiang",
    name: "豆瓣酱",
    pagodaGroup: "condiment_salt",
    allergens: ["soy"],
    aisle: "condiments",
    aliases: ["郫县豆瓣酱", "郫县豆瓣", "黄豆酱", "甜面酱", "辣酱", "老干妈", "番茄酱", "doubanjiang"],
    nutrition: { id: "cfct:20-2-115", kcal: 181, protein: 10.6, carbs: 20.1, fat: 6.4, sodiumMg: 6012, densityGPerMl: 1.15, sourceCode: "CFCT6:20-2-115", sourceUrl: CFCT_URL }
  },
  {
    id: "food_vinegar",
    name: "醋",
    pagodaGroup: "condiment_salt",
    allergens: [],
    aisle: "condiments",
    aliases: ["陈醋", "香醋", "米醋", "白醋", "料酒", "花雕酒", "黄酒", "vinegar", "cooking wine"],
    nutrition: { id: "cfct:20-3-101", kcal: 31, protein: 2.1, carbs: 4.9, fat: 0.4, sodiumMg: 218, densityGPerMl: 1.02, sourceCode: "CFCT6:20-3-101", sourceUrl: CFCT_URL }
  },
  {
    id: "food_sugar",
    name: "糖",
    pagodaGroup: "other",
    allergens: [],
    aisle: "condiments",
    aliases: ["白糖", "白砂糖", "冰糖", "红糖", "蜂蜜", "sugar"],
    nutrition: { id: "usda:169655", kcal: 387, protein: 0, carbs: 99.9, fat: 0, sodiumMg: 1, sourceCode: "USDA_FDC:169655", sourceUrl: USDA_URL }
  },
  {
    id: "food_aromatics",
    name: "葱姜蒜",
    pagodaGroup: "other",
    allergens: [],
    aisle: "produce",
    aliases: ["葱", "大葱", "小葱", "葱花", "姜", "生姜", "姜片", "蒜", "大蒜", "蒜瓣", "蒜末", "香菜", "八角", "花椒", "桂皮", "香叶", "干辣椒", "胡椒粉", "白胡椒", "黑胡椒", "五香粉", "孜然", "鸡精", "味精", "garlic", "ginger", "scallion"],
    nutrition: { id: "cfct:04-9-101", kcal: 126, protein: 4.5, carbs: 27.6, fat: 0.2, sodiumMg: 19, perPieceG: 5, sourceCode: "CFCT6:04-9-101", sourceUrl: CFCT_URL }
  },
  {
    id: "food_water",
    name: "水",
    pagodaGroup: "other",
    allergens: [],
    aisle: "other",
    aliases: ["清水", "开水", "温水", "冷水", "热水", "高汤", "water"],
    nutrition: { id: "usda:173647", kcal: 0, protein: 0, carbs: 0, fat: 0, sodiumMg: 4, densityGPerMl: 1.0, sourceCode: "USDA_FDC:173647", sourceUrl: USDA_URL }
  }
];

export function seedNutritionReference(db: AppDb): {
  nutritionsCount: number;
  foodsCount: number;
  aliasesCount: number;
} {
  const now = new Date().toISOString();
  let aliasesCount = 0;

  for (const entry of SEED_FOOD_ENTRIES) {
    db.insert(nutritions)
      .values({
        id: entry.nutrition.id,
        name: entry.name,
        kcal: entry.nutrition.kcal,
        protein: entry.nutrition.protein,
        carbs: entry.nutrition.carbs,
        fat: entry.nutrition.fat,
        sodiumMg: entry.nutrition.sodiumMg,
        edibleRatio: entry.nutrition.edibleRatio ?? 1.0,
        rehydrationFactor: entry.nutrition.rehydrationFactor ?? 1.0,
        densityGPerMl: entry.nutrition.densityGPerMl ?? null,
        perPieceG: entry.nutrition.perPieceG ?? null,
        sourceCode: entry.nutrition.sourceCode,
        sourceUrl: entry.nutrition.sourceUrl
      })
      .onConflictDoUpdate({
        target: nutritions.id,
        set: {
          name: entry.name,
          kcal: entry.nutrition.kcal,
          protein: entry.nutrition.protein,
          carbs: entry.nutrition.carbs,
          fat: entry.nutrition.fat,
          sodiumMg: entry.nutrition.sodiumMg,
          edibleRatio: entry.nutrition.edibleRatio ?? 1.0,
          rehydrationFactor: entry.nutrition.rehydrationFactor ?? 1.0,
          densityGPerMl: entry.nutrition.densityGPerMl ?? null,
          perPieceG: entry.nutrition.perPieceG ?? null,
          sourceCode: entry.nutrition.sourceCode,
          sourceUrl: entry.nutrition.sourceUrl
        }
      })
      .run();

    db.insert(canonicalFoods)
      .values({
        id: entry.id,
        name: entry.name,
        pagodaGroup: entry.pagodaGroup,
        allergenGroups: JSON.stringify(entry.allergens),
        nutritionId: entry.nutrition.id,
        marketAisle: entry.aisle,
        defaultState: entry.defaultState ?? "raw"
      })
      .onConflictDoUpdate({
        target: canonicalFoods.id,
        set: {
          name: entry.name,
          pagodaGroup: entry.pagodaGroup,
          allergenGroups: JSON.stringify(entry.allergens),
          nutritionId: entry.nutrition.id,
          marketAisle: entry.aisle,
          defaultState: entry.defaultState ?? "raw"
        }
      })
      .run();

    const allAliases: Array<{
      alias: string;
      unitName?: string;
      gramsPerUnit?: number;
      inputState?: IngredientState;
    }> = [
      { alias: entry.name.toLowerCase(), inputState: entry.defaultState },
      ...entry.aliases.map((item) =>
        typeof item === "string"
          ? { alias: item.trim().toLowerCase() }
          : {
              alias: item.alias.trim().toLowerCase(),
              unitName: item.unitName,
              gramsPerUnit: item.gramsPerUnit,
              inputState: item.inputState
            }
      )
    ];

    for (const aliasRow of allAliases) {
      db.insert(foodAliases)
        .values({
          alias: aliasRow.alias,
          foodId: entry.id,
          source: "seed",
          unitName: aliasRow.unitName ?? null,
          gramsPerUnit: aliasRow.gramsPerUnit ?? null,
          inputState: aliasRow.inputState ?? null,
          createdBy: null,
          createdAt: now
        })
        .onConflictDoNothing()
        .run();
      aliasesCount += 1;
    }
  }

  return {
    nutritionsCount: SEED_FOOD_ENTRIES.length,
    foodsCount: SEED_FOOD_ENTRIES.length,
    aliasesCount
  };
}

const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const outPath = path.resolve(process.cwd(), "data/nutrition-reference.json");
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(SEED_FOOD_ENTRIES, null, 2), "utf8");
  console.log(
    `Wrote ${SEED_FOOD_ENTRIES.length} nutrition reference entries to ${outPath}`
  );
}
