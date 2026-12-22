import { describe, expect, it } from "vitest";
import type { LlmConfig } from "../assistant/index.js";
import type { RecommendationCandidate } from "../recommendation/index.js";
import {
  runAiMenuComposition,
  runAiSwapPick,
  MenuGenerationError,
  type MenuLlmCaller
} from "./index.js";

const llmConfig: LlmConfig = {
  endpointUrl: "https://api.example.com/v1/chat/completions",
  apiKey: "test-key",
  model: "test-model"
};

const baseCandidate: Omit<RecommendationCandidate, "id" | "name" | "dish_role"> = {
  description: "家常做法，简单快手。",
  is_alcoholic: false,
  cook_minutes: 10,
  servings: 2,
  seasons: ["winter"],
  tags: [],
  favorite: false,
  avg_rating: null,
  ingredients: [],
  nutrition: {
    complete: true,
    label: "参考估算",
    coverage_ratio: 1,
    servings_basis: 2,
    kcal: 100,
    protein_g: 5,
    carbs_g: 10,
    fat_g: 3,
    sodium_mg: 400,
    missing_ingredients: [],
    sources: []
  }
};

const candidates: RecommendationCandidate[] = [
  { ...baseCandidate, id: "r_meat", name: "红烧肉", dish_role: "meat" },
  { ...baseCandidate, id: "r_veg", name: "蒜蓉菠菜", dish_role: "vegetable" },
  { ...baseCandidate, id: "r_soup", name: "番茄蛋汤", dish_role: "soup" }
];

function llmStub(content: unknown): MenuLlmCaller {
  return async () =>
    JSON.stringify({
      choices: [{ message: { content: JSON.stringify(content) } }]
    });
}

const baseContext = {
  date: "2026-12-15",
  mode: "balanced" as const,
  slots: ["dinner" as const],
  season: "winter" as const,
  weatherTempC: null,
  servingsScale: 1,
  kcalTarget: 2000,
  adultEquivalentFactor: 1,
  pantryNames: [],
  useUpFoodNames: [],
  activeMemories: [],
  recentSummary: "avoid_days=14, recent_count=0"
};

describe("AI menu composition", () => {
  it("separates rules and preferences into the system prompt from the recipe resource and context", async () => {
    let systemPrompt = "";
    let userContent = "";
    await runAiMenuComposition({
      eligible: candidates,
      pantryFoodIds: new Set(),
      context: { ...baseContext, kcalTarget: 2200, adultEquivalentFactor: 2 },
      llmConfig,
      fetchImpl: async (body) => {
        const parsed = JSON.parse(body) as {
          messages?: Array<{ role?: string; content?: string }>;
        };
        systemPrompt =
          parsed.messages?.find((m) => m.role === "system")?.content ?? "";
        userContent = parsed.messages?.find((m) => m.role === "user")?.content ?? "";
        return llmStub({
          rationale: "",
          slots: { dinner: [{ recipe_id: "r_meat", reason: "主菜" }] }
        })(body);
      }
    });

    expect(systemPrompt).toContain("家庭偏好：");
    expect(systemPrompt).toContain("- mode：balanced");
    expect(systemPrompt).toContain("餐餐有蔬菜");
    expect(systemPrompt).toContain("12 种以上食物");
    expect(systemPrompt).toContain("- 热量目标：每天 2200 千卡");
    expect(systemPrompt).toContain("- 成人折算系数：2");
    expect(systemPrompt).toContain('"sodium_limit_mg"');
    expect(userContent).toContain("[食谱资源]");
    expect(userContent).toContain("[今日上下文]");
    expect(userContent).toContain("请为以下餐次搭配菜品并返回 JSON：dinner");
    const resource = JSON.parse(
      userContent.match(/\[食谱资源\]\n(.+)/)![1]!
    ) as Array<Record<string, unknown>>;
    expect(resource.map((c) => c.id)).toEqual(["r_meat", "r_veg", "r_soup"]);
    expect(resource[0]).toHaveProperty("description", "家常做法，简单快手。");
    expect(resource[0]).not.toHaveProperty("tags");
    expect(resource[0]).not.toHaveProperty("seasons");
    expect(resource[0]).not.toHaveProperty("main_foods");
    const context = JSON.parse(
      userContent.match(/\[今日上下文\]\n(.+)/)![1]!
    ) as Record<string, unknown>;
    expect(context).toHaveProperty("date", "2026-12-15");
    expect(context).not.toHaveProperty("mode");
    expect(context).not.toHaveProperty("kcal_target");
  });

  it("sends the full pool uncapped with slim candidate payloads", async () => {
    const bigPool: RecommendationCandidate[] = [];
    for (let i = 0; i < 150; i++) {
      bigPool.push({
        ...baseCandidate,
        id: `r_meat_${i}`,
        name: `荤菜${i}`,
        dish_role: "meat"
      });
    }
    bigPool.push({ ...baseCandidate, id: "r_veg", name: "蒜蓉菠菜", dish_role: "vegetable" });
    bigPool.push({ ...baseCandidate, id: "r_soup", name: "番茄蛋汤", dish_role: "soup" });

    let userContent = "";
    await runAiMenuComposition({
      eligible: bigPool,
      pantryFoodIds: new Set(),
      context: baseContext,
      llmConfig,
      fetchImpl: async (body) => {
        const parsed = JSON.parse(body) as {
          messages?: Array<{ role?: string; content?: string }>;
        };
        userContent = parsed.messages?.find((m) => m.role === "user")?.content ?? "";
        return llmStub({
          rationale: "",
          slots: { dinner: [{ recipe_id: "r_veg", reason: "补蔬菜" }] }
        })(body);
      }
    });

    const resource = JSON.parse(
      userContent.match(/\[食谱资源\]\n(.+)/)![1]!
    ) as Array<{ id: string }>;
    expect(resource.some((c) => c.id === "r_veg")).toBe(true);
    expect(resource.some((c) => c.id === "r_soup")).toBe(true);
    expect(resource.length).toBe(bigPool.length);
    expect(resource.some((c) => c.id.startsWith("r_meat_"))).toBe(true);
  });

  it("maps model picks to eligible candidates and drops unknown ids", async () => {
    const result = await runAiMenuComposition({
      eligible: candidates,
      pantryFoodIds: new Set(),
      context: baseContext,
      llmConfig,
      fetchImpl: llmStub({
        rationale: "荤素搭配，加一份汤。",
        slots: {
          dinner: [
            { recipe_id: "r_meat", reason: "冬季进补，浓味主菜" },
            { recipe_id: "r_ghost", reason: "不存在的菜" },
            { recipe_id: "r_veg", reason: "补充蔬菜" }
          ]
        }
      })
    });

    expect(result.rationale).toBe("荤素搭配，加一份汤。");
    expect(result.slots.dinner?.map((p) => p.candidate.id)).toEqual([
      "r_meat",
      "r_veg"
    ]);
    expect(result.slots.dinner?.[0]?.reason).toBe("冬季进补，浓味主菜");
  });

  it("drops duplicate picks and ignores slots that were not requested", async () => {
    const result = await runAiMenuComposition({
      eligible: candidates,
      pantryFoodIds: new Set(),
      context: baseContext,
      llmConfig,
      fetchImpl: llmStub({
        rationale: "",
        slots: {
          dinner: [
            { recipe_id: "r_meat", reason: "主菜" },
            { recipe_id: "r_meat", reason: "重复" }
          ],
          lunch: [{ recipe_id: "r_soup", reason: "未被请求的餐次" }]
        }
      })
    });

    expect(result.slots.dinner?.map((p) => p.candidate.id)).toEqual(["r_meat"]);
    expect(result.slots.lunch).toBeUndefined();
  });

  it("fails when a requested slot ends up empty", async () => {
    await expect(
      runAiMenuComposition({
        eligible: candidates,
          pantryFoodIds: new Set(),
        context: baseContext,
        llmConfig,
        fetchImpl: llmStub({
          rationale: "",
          slots: { dinner: [{ recipe_id: "r_ghost", reason: "无效" }] }
        })
      })
    ).rejects.toBeInstanceOf(MenuGenerationError);
  });

  it("wraps transport and parse failures as MenuGenerationError", async () => {
    await expect(
      runAiMenuComposition({
        eligible: candidates,
          pantryFoodIds: new Set(),
        context: baseContext,
        llmConfig,
        fetchImpl: async () => {
          throw new Error("boom");
        }
      })
    ).rejects.toBeInstanceOf(MenuGenerationError);

    await expect(
      runAiMenuComposition({
        eligible: candidates,
          pantryFoodIds: new Set(),
        context: baseContext,
        llmConfig,
        fetchImpl: llmStub("not json at all")
      })
    ).rejects.toBeInstanceOf(MenuGenerationError);
  });
});

describe("AI swap pick", () => {
  it("returns the picked candidate with its reason", async () => {
    const result = await runAiSwapPick({
      pool: candidates,
      pantryFoodIds: new Set(),
      slot: "dinner",
      replacingDishName: "红烧肉",
      otherDishNames: ["蒜蓉菠菜"],
      mode: "smart",
      date: "2026-12-15",
      season: "winter",
      weatherTempC: null,
      llmConfig,
      fetchImpl: llmStub({ recipe_id: "r_soup", reason: "换一道汤更清爽" })
    });

    expect(result.candidate.id).toBe("r_soup");
    expect(result.reason).toBe("换一道汤更清爽");
  });

  it("rejects picks outside the pool", async () => {
    await expect(
      runAiSwapPick({
        pool: candidates,
          pantryFoodIds: new Set(),
        slot: "dinner",
        replacingDishName: "红烧肉",
        otherDishNames: [],
        mode: "smart",
        date: "2026-12-15",
        season: "winter",
        weatherTempC: null,
        llmConfig,
        fetchImpl: llmStub({ recipe_id: "r_ghost", reason: "无效" })
      })
    ).rejects.toBeInstanceOf(MenuGenerationError);
  });
});
