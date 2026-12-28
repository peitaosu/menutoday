import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CaptureExtractionError,
  CaptureSessionStore,
  generateKnowledgeDraft,
  mapModelOutputToPreview,
  parseAmountFields,
  proposeCaptureSearch,
  runCaptureExtraction,
  summarizeRecipesFromSources,
  type CaptureIntake
} from "./index.js";
import { matchIngredientName, type IngredientMatcherContext } from "./matcher.js";
import type { CanonicalFood, FoodAlias } from "../schemas/index.js";

const food: CanonicalFood = {
  id: "food_tofu",
  name: "豆腐",
  pagoda_group: "soy_nut",
  allergen_groups: [],
  nutrition_id: null,
  market_aisle: "tofu_soy",
  default_state: "raw"
};

const aliasFood: CanonicalFood = {
  id: "food_pork",
  name: "猪里脊",
  pagoda_group: "animal_protein",
  allergen_groups: [],
  nutrition_id: null,
  market_aisle: "meat_seafood",
  default_state: "raw"
};

const alias: FoodAlias = {
  alias: "里脊肉",
  food_id: "food_pork",
  source: "seed",
  unit_name: null,
  grams_per_unit: null,
  input_state: null,
  created_by: null,
  created_at: "2026-01-01T00:00:00.000Z"
};

const matcherCtx: IngredientMatcherContext = {
  foods: [food, aliasFood],
  aliases: [alias]
};

const baseIntake: CaptureIntake = {
  url: null,
  display_url: null,
  page_text: null,
  text: "香煎豆腐\n食材：\n- 嫩豆腐 300g\n步骤：\n1. 豆腐切片小火煎至两面金黄",
  photos: [],
  source_raw: { text: "香煎豆腐" }
};

const llmConfig = {
  endpointUrl: "https://api.example.com/v1/chat/completions",
  apiKey: "test-key",
  model: "vision-model"
};

function modelJson(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    choices: [
      {
        message: {
          content: JSON.stringify({
            name: "香煎豆腐",
            description: "",
            dish_role: "vegetable",
            prep_minutes: null,
            cook_minutes: 10,
            servings: 2,
            tags: ["家常"],
            steps: [{ instruction: "豆腐切片小火煎至两面金黄" }],
            ingredients: [
              {
                raw_name: "嫩豆腐",
                raw_amount_text: "300g",
                raw_unit: "g",
                grams: 300,
                group_label: null,
                optional: false
              },
              {
                raw_name: "里脊肉",
                raw_amount_text: "100克",
                raw_unit: "克",
                grams: null,
                group_label: null,
                optional: false
              },
              {
                raw_name: "神秘食材",
                raw_amount_text: "适量",
                raw_unit: "",
                grams: null,
                group_label: null,
                optional: false
              }
            ],
            ai_completed_fields: [],
            questions: [],
            ...overrides
          })
        }
      }
    ]
  });
}

describe("capture ingredient matcher", () => {
  it("matches exact canonical foods and aliases", () => {
    expect(matchIngredientName("豆腐", matcherCtx)).toMatchObject({
      matched_food_id: "food_tofu",
      confidence: "exact"
    });
    expect(matchIngredientName("里脊肉", matcherCtx)).toMatchObject({
      matched_food_id: "food_pork",
      confidence: "exact"
    });
  });

  it("returns fuzzy candidates without auto-binding and unmatched rows", () => {
    const fuzzy = matchIngredientName("嫩豆腐", matcherCtx);
    expect(fuzzy.confidence).toBe("fuzzy");
    expect(fuzzy.matched_food_id).toBeNull();
    expect(fuzzy.matched_food_name).toBeNull();
    expect(fuzzy.candidate_foods[0]).toEqual({ id: "food_tofu", name: "豆腐" });

    expect(matchIngredientName("鱼子酱", matcherCtx).confidence).toBe("unmatched");
  });

  it("converts exact Chinese weight units to grams and rejects ambiguous strings", () => {
    expect(parseAmountFields("300g").grams).toBe(300);
    expect(parseAmountFields("1千克").grams).toBe(1000);
    expect(parseAmountFields("0.5斤").grams).toBe(250);
    expect(parseAmountFields("半斤 250g").grams).toBeNull();
    expect(parseAmountFields("适量").grams).toBeNull();
  });
});

describe("capture extraction orchestrator", () => {
  const fetchOk = vi.fn(async () => modelJson());

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("canonicalizes model ingredients and preserves source_raw", async () => {
    const res = await runCaptureExtraction({
      intake: baseIntake,
      matcherCtx,
      llmConfig,
      fetchImpl: fetchOk
    });

    expect(res.preview.recipe.name).toBe("香煎豆腐");
    expect(res.preview.can_save_recipe).toBe(true);
    expect(res.preview.recipe.source_raw).toEqual({ text: "香煎豆腐" });
    expect(res.preview.ingredients[0]).toMatchObject({
      raw_name: "嫩豆腐",
      matched_food_id: null,
      confidence: "fuzzy",
      grams: 300
    });
    expect(res.preview.ingredients[1]).toMatchObject({
      matched_food_id: "food_pork",
      confidence: "exact",
      grams: 100
    });
    expect(res.preview.ingredients[2]).toMatchObject({
      confidence: "unmatched",
      grams: null
    });
    expect(res.questions).toEqual([]);
  });

  it("labels AI-completed fields including inferred defaults", () => {
    const model = {
      name: "红烧肉",
      description: "",
      dish_role: null,
      prep_minutes: null,
      cook_minutes: null,
      servings: null,
      tags: [],
      steps: [{ instruction: "焯水" }],
      ingredients: [],
      ai_completed_fields: ["steps"],
      questions: []
    };
    const preview = mapModelOutputToPreview(model, null, null, null, matcherCtx);
    expect(preview.recipe.dish_role).toBeNull();
    expect(preview.recipe.servings).toBeNull();
    expect(preview.can_save_recipe).toBe(false);
    expect(preview.ai_completed_fields).toEqual([
      "cook_minutes",
      "dish_role",
      "servings",
      "steps"
    ]);
  });

  it("passes clarify questions through capped at 3", async () => {
    const res = await runCaptureExtraction({
      intake: baseIntake,
      matcherCtx,
      llmConfig,
      fetchImpl: async () =>
        modelJson({
          steps: [],
          questions: [
            { id: "q1", kind: "servings", question: "几个人吃？" },
            { id: "q2", kind: "steps", question: "做法是煎还是蒸？" },
            { id: "q3", kind: "free_text", question: "口味偏好？" },
            { id: "q4", kind: "free_text", question: "多余的问题" }
          ]
        })
    });

    expect(res.questions).toHaveLength(3);
    expect(res.preview.can_save_recipe).toBe(false);
  });

  it("sends prior preview and answers on clarification refinement", async () => {
    const spy = vi.fn(async (_body: string) => modelJson());
    const priorPreview = {
      recipe: {
        name: "香煎豆腐",
        description: "",
        dish_role: "vegetable" as const,
        prep_minutes: null,
        cook_minutes: null,
        servings: 2,
        seasons: [],
        tags: [],
        steps: [],
        photos: [],
        source_name: null,
        source_url: null,
        source_raw: null
      },
      ingredients: [],
      ai_completed_fields: ["steps"],
      can_save_recipe: false
    };

    await runCaptureExtraction({
      intake: baseIntake,
      matcherCtx,
      llmConfig,
      prior: {
        preview: priorPreview,
        answers: [{ id: "q1", answer: "4人" }]
      },
      fetchImpl: spy
    });

    const body = JSON.parse(spy.mock.calls[0]![0] as string) as {
      messages: Array<{ content: unknown }>;
    };
    const userContent = JSON.stringify(body.messages[1]?.content);
    expect(userContent).toContain("香煎豆腐");
    expect(userContent).toContain("q1: 4人");
  });

  it("throws on failed, non-JSON, or non-object model responses", async () => {
    await expect(
      runCaptureExtraction({
        intake: baseIntake,
        matcherCtx,
        llmConfig,
        fetchImpl: async () => {
          throw new Error("timeout");
        }
      })
    ).rejects.toThrow();

    await expect(
      runCaptureExtraction({
        intake: baseIntake,
        matcherCtx,
        llmConfig,
        fetchImpl: async () => "not json at all"
      })
    ).rejects.toBeInstanceOf(CaptureExtractionError);

    await expect(
      runCaptureExtraction({
        intake: baseIntake,
        matcherCtx,
        llmConfig,
        fetchImpl: async () =>
          JSON.stringify({ choices: [{ message: { content: "[]" } }] })
      })
    ).rejects.toBeInstanceOf(CaptureExtractionError);
  });

  it("rejects wrong-typed fields instead of repairing them", async () => {
    await expect(
      runCaptureExtraction({
        intake: baseIntake,
        matcherCtx,
        llmConfig,
        fetchImpl: async () =>
          JSON.stringify({
            choices: [{ message: { content: "{\"steps\": \"nope\", \"ingredients\": 3}" } }]
          })
      })
    ).rejects.toBeInstanceOf(CaptureExtractionError);
  });

  it("throws LLM_UNAVAILABLE-tagged errors when model call fails", async () => {
    await expect(
      runCaptureExtraction({
        intake: baseIntake,
        matcherCtx,
        llmConfig,
        fetchImpl: async () => {
          throw new Error("connection refused");
        }
      })
    ).rejects.toThrow("connection refused");
  });
});

describe("capture name search proposal", () => {
  it("rejects renamed keys that violate the field contract", async () => {
    await expect(
      proposeCaptureSearch("鱼香肉丝", llmConfig, async () =>
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  candidates: [{ dish_title: "鱼香肉丝", link: "https://example.com" }]
                })
              }
            }
          ]
        })
      )
    ).rejects.toBeInstanceOf(CaptureExtractionError);
  });

  it("rejects malformed proposals", async () => {
    await expect(
      proposeCaptureSearch("鱼香肉丝", llmConfig, async () =>
        JSON.stringify({ choices: [{ message: { content: "{\"candidates\": \"many\"}" } }] })
      )
    ).rejects.toBeInstanceOf(CaptureExtractionError);
  });

  it("parses candidate URLs without a knowledge draft", async () => {
    const res = await proposeCaptureSearch("鱼香肉丝", llmConfig, async () =>
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                candidates: [
                  {
                    title: "鱼香肉丝",
                    url: "https://www.xiachufang.com/recipe/123/",
                    source_name: "下厨房"
                  }
                ],
                knowledge: { name: "多余的旧字段" }
              })
            }
          }
        ]
      })
    );

    expect(res.candidates).toHaveLength(1);
    expect(res.candidates[0]!.url).toBe("https://www.xiachufang.com/recipe/123/");
    expect(res.candidates[0]!.source_name).toBe("下厨房");
    expect("knowledge" in res).toBe(false);
  });

  it("summarizes recipes grounded in fetched page texts, splitting distinct variants", async () => {
    const pages = [
      {
        title: "鱼香肉丝的做法",
        url: "https://www.xiachufang.com/recipe/1/",
        display_url: "https://www.xiachufang.com/recipe/1/",
        page_text: "鱼香肉丝：猪里脊 250克、木耳 50克；步骤：里脊切丝上浆，调碗汁滑炒。",
        source_raw: { json_ld: [{ name: "鱼香肉丝" }] }
      },
      {
        title: "鱼香肉丝",
        url: "https://www.meishichina.com/recipe/2/",
        display_url: "https://www.meishichina.com/recipe/2/",
        page_text: "鱼香肉丝家常做法，加胡萝卜丝与青笋丝。",
        source_raw: { page_text: "…" }
      }
    ];

    const spy = vi.fn(async (_body: string) =>
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                recipes: [
                  {
                    name: "鱼香肉丝",
                    description: "经典川菜",
                    dish_role: "mixed",
                    prep_minutes: 15,
                    cook_minutes: 10,
                    servings: 2,
                    tags: ["川菜"],
                    steps: [{ instruction: "里脊切丝上浆" }],
                    ingredients: [{ raw_name: "里脊肉", raw_amount_text: "250克", raw_unit: "克", grams: 250 }],
                    ai_completed_fields: [],
                    questions: []
                  },
                  {
                    name: "鱼香肉丝",
                    description: "家常简版",
                    dish_role: "mixed",
                    prep_minutes: null,
                    cook_minutes: 15,
                    servings: null,
                    tags: ["家常版"],
                    steps: [{ instruction: "肉丝直接下锅炒散" }],
                    ingredients: [{ raw_name: "里脊肉", raw_amount_text: "200克", raw_unit: "克", grams: 200 }],
                    ai_completed_fields: ["servings"],
                    questions: []
                  }
                ]
              })
            }
          }
        ]
      })
    );

    const previews = await summarizeRecipesFromSources({
      query: "鱼香肉丝",
      pages,
      matcherCtx,
      llmConfig,
      fetchImpl: spy
    });

    expect(previews).toHaveLength(2);
    expect(previews[0]!.recipe.name).toBe("鱼香肉丝");
    expect(previews[0]!.recipe.tags).toEqual(["川菜"]);
    expect(previews[1]!.recipe.tags).toEqual(["家常版"]);
    for (const preview of previews) {
      expect(preview.recipe.source_name).toBe("www.xiachufang.com、www.meishichina.com");
      expect(preview.recipe.source_url).toBe("https://www.xiachufang.com/recipe/1/");
      const sourceRaw = preview.recipe.source_raw as { sources: Array<{ url: string }> };
      expect(sourceRaw.sources).toHaveLength(2);
      expect(sourceRaw.sources[0]?.url).toBe("https://www.xiachufang.com/recipe/1/");
    }
    expect(previews[0]!.ai_completed_fields).toEqual([]);
    expect(previews[1]!.ai_completed_fields).toEqual(["servings"]);

    const body = JSON.parse(spy.mock.calls[0]![0] as string) as {
      messages: Array<{ content: string }>;
    };
    const userContent = body.messages[1]!.content as string;
    expect(userContent).toContain("xiachufang.com");
    expect(userContent).toContain("猪里脊");
  });

  it("rejects renamed keys in the recipe summary", async () => {
    await expect(
      summarizeRecipesFromSources({
        query: "鱼香肉丝",
        pages: [
          {
            title: "x",
            url: "https://example.com/1",
            display_url: "https://example.com/1",
            page_text: "鱼香肉丝做法",
            source_raw: null
          }
        ],
        matcherCtx,
        llmConfig,
        fetchImpl: async () =>
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    dish_name: "鱼香肉丝",
                    ingredients: [{ name: "猪里脊肉", amount: "250克" }],
                    steps: ["切丝"]
                  })
                }
              }
            ]
          })
      })
    ).rejects.toBeInstanceOf(CaptureExtractionError);
  });

  it("generates a labeled knowledge draft when no web page could be fetched", async () => {
    const draft = await generateKnowledgeDraft("鱼香肉丝", matcherCtx, llmConfig, async () =>
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                name: "鱼香肉丝",
                description: "经典川菜",
                dish_role: "mixed",
                prep_minutes: null,
                cook_minutes: 20,
                servings: 2,
                tags: ["川菜"],
                steps: [{ instruction: "里脊切丝上浆" }],
                ingredients: [{ raw_name: "里脊肉", raw_amount_text: "200克", raw_unit: "克", grams: 200 }],
                ai_completed_fields: ["steps", "ingredients", "cook_minutes", "servings"],
                questions: []
              })
            }
          }
        ]
      })
    );

    expect(draft.recipe.name).toBe("鱼香肉丝");
    expect(draft.recipe.source_name).toBe("AI 知识");
    expect(draft.ai_completed_fields).toContain("steps");
    expect(draft.ingredients[0]).toMatchObject({
      raw_name: "里脊肉",
      matched_food_name: "猪里脊",
      confidence: "exact"
    });
    expect(draft.can_save_recipe).toBe(true);
  });

  it("rejects renamed keys in the knowledge draft", async () => {
    await expect(
      generateKnowledgeDraft("鱼香肉丝", matcherCtx, llmConfig, async () =>
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  dish_name: "鱼香肉丝",
                  ingredients: [{ name: "猪里脊肉", amount: "250克" }],
                  steps: ["切丝"]
                })
              }
            }
          ]
        })
      )
    ).rejects.toBeInstanceOf(CaptureExtractionError);
  });

  it("rejects non-object proposals", async () => {
    await expect(
      proposeCaptureSearch("鱼香肉丝", llmConfig, async () =>
        JSON.stringify({ choices: [{ message: { content: "[]" } }] })
      )
    ).rejects.toBeInstanceOf(CaptureExtractionError);
  });
});

describe("capture session store", () => {
  it("creates, retrieves, and expires sessions after TTL", () => {
    const store = new CaptureSessionStore();
    const preview = {
      recipe: {
        name: "x",
        description: "",
        dish_role: "mixed" as const,
        prep_minutes: null,
        cook_minutes: null,
        servings: 2,
        seasons: [],
        tags: [],
        steps: [],
        photos: [],
        source_name: null,
        source_url: null,
        source_raw: null
      },
      ingredients: [],
      ai_completed_fields: [],
      can_save_recipe: false
    };
    const session = store.create(baseIntake, preview, []);

    expect(store.get(session.extraction_id)?.preview.recipe.name).toBe("x");

    session.expires_at = Date.now() - 1;
    expect(store.get(session.extraction_id)).toBeNull();
  });

  it("returns null for unknown ids", () => {
    const store = new CaptureSessionStore();
    expect(store.get("missing")).toBeNull();
  });
});
