import { describe, expect, it } from "vitest";
import { runAssistantTurn, validateAssistantProposals } from "./index.js";
import type { RecommendationCandidate } from "../recommendation/index.js";

const candidate: RecommendationCandidate = {
  id: "rec_valid_1",
  name: "蒜蓉西兰花",
  description: "快手素菜。",
  dish_role: "vegetable",
  is_alcoholic: false,
  cook_minutes: 10,
  servings: 2,
  seasons: [],
  tags: [],
  favorite: false,
  avg_rating: 4.5,
  ingredients: [],
  nutrition: {
    complete: true,
    label: "参考估算",
    coverage_ratio: 1,
    servings_basis: 2,
    kcal: 120,
    protein_g: 6,
    carbs_g: 12,
    fat_g: 5,
    sodium_mg: 300,
    missing_ingredients: [],
    sources: []
  }
};

describe("assistant orchestrator", () => {
  it("drops hallucinated recipe IDs and non-verbatim memory quotes", () => {
    const res = validateAssistantProposals(
      {
        menu_draft: {
          date: "2026-12-15",
          slots: {
            breakfast: [],
            lunch: [],
            dinner: ["rec_valid_1", "rec_hallucinated"]
          },
          rationale: "test"
        },
        memory_drafts: [
          { content: "不吃香菜", evidence_quote: "以后不吃香菜" },
          { content: "编造偏好", evidence_quote: "这句话不在消息里" }
        ]
      },
      {
        userMessage: "记住我们家以后不吃香菜",
        eligibleIds: new Set(["rec_valid_1"]),
        allRecipeIds: new Set(["rec_valid_1"])
      }
    );

    expect(res.proposals.menu_draft?.slots.dinner).toEqual(["rec_valid_1"]);
    expect(res.proposals.memory_drafts).toHaveLength(1);
    expect(res.droppedCount).toBe(2);
  });

  it("throws when the LLM request fails and requires config", async () => {
    await expect(
      runAssistantTurn({
        message: "帮我安排晚餐",
        contextDate: "2026-12-15",
        joinPoint: "plan",
        activeMemories: [],
        recentSummary: "",
        pantryNames: [],
        season: "winter",
        weatherTempC: 10,
        eligibleCandidates: [candidate],
        allRecipeIds: new Set(["rec_valid_1"]),
        llmConfig: {
          endpointUrl: "https://api.example.com/v1/chat/completions",
          apiKey: "test-key",
          model: "gpt-4o-mini"
        },
        fetchImpl: async () => {
          throw new Error("timeout");
        }
      })
    ).rejects.toThrow("LLM_UNAVAILABLE");
  });

  it("returns validated proposals from a well-formed LLM response", async () => {
    const res = await runAssistantTurn({
      message: "今晚吃点清淡的，记住以后少放盐",
      contextDate: "2026-12-15",
      joinPoint: "chat",
      activeMemories: [],
      recentSummary: "",
      pantryNames: [],
      season: "winter",
      weatherTempC: 10,
      eligibleCandidates: [candidate],
      allRecipeIds: new Set(["rec_valid_1"]),
      llmConfig: {
        endpointUrl: "https://api.example.com/v1/chat/completions",
        apiKey: "test-key",
        model: "gpt-4o-mini"
      },
      fetchImpl: async () =>
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  reply: "今晚推荐清淡的蒜蓉西兰花。",
                  proposals: {
                    menu_draft: {
                      date: "2026-12-15",
                      slots: {
                        breakfast: [],
                        lunch: [],
                        dinner: ["rec_valid_1", "rec_hallucinated"]
                      },
                      rationale: "清淡"
                    },
                    memory_drafts: [
                      {
                        content: "以后少放盐",
                        evidence_quote: "以后少放盐"
                      }
                    ]
                  }
                })
              }
            }
          ]
        })
    });

    expect(res.proposals.menu_draft?.slots.dinner).toEqual(["rec_valid_1"]);
    expect(res.proposals.memory_drafts).toHaveLength(1);
    expect(res.dropped_proposals_count).toBe(1);
  });
});
