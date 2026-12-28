import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { seedNutritionReference } from "../../../scripts/build-nutrition-reference.js";

const LLM_ENV_KEYS = ["ASSISTANT_API_URL", "ASSISTANT_API_KEY", "ASSISTANT_MODEL"] as const;
const savedEnv = new Map<string, string | undefined>();

function extractionContent(overrides: Record<string, unknown> = {}): string {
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
            tags: [],
            steps: [{ instruction: "豆腐切片小火煎至两面金黄" }],
            ingredients: [
              {
                raw_name: "嫩豆腐",
                raw_amount_text: "300g",
                raw_unit: "g",
                grams: 300,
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

function stubbedLlmBody(): string {
  return JSON.stringify({
    choices: [
      {
        message: {
          content: JSON.stringify({
            candidates: [],
            knowledge: null
          })
        }
      }
    ]
  });
}

async function signUpAndGetCookie(app: Awaited<ReturnType<typeof buildApp>>["app"]) {
  const signUp = await app.inject({
    method: "POST",
    url: "/api/auth/sign-up/email",
    payload: {
      name: "Member1",
      email: "m1@example.com",
      password: "password123"
    }
  });
  const rawCookies = signUp.headers["set-cookie"];
  const cookie = Array.isArray(rawCookies)
    ? rawCookies.map((c) => c.split(";")[0]).join("; ")
    : typeof rawCookies === "string"
      ? rawCookies.split(";")[0] ?? ""
      : "";
  const family = await app.inject({
    method: "POST",
    url: "/api/families",
    headers: { cookie },
    payload: { name: "测试家庭" }
  });
  expect(family.statusCode).toBe(201);
  return cookie;
}

describe("capture and public share API routes", () => {
  afterEach(() => {
    for (const key of LLM_ENV_KEYS) {
      const value = savedEnv.get(key);
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
      savedEnv.delete(key);
    }
  });

  it("answers 503 LLM_NOT_CONFIGURED for extract and search without LLM config", async () => {
    for (const key of LLM_ENV_KEYS) {
      savedEnv.set(key, process.env[key]);
      delete process.env[key];
    }

    const tmpPhotos = await fs.mkdtemp(path.join(os.tmpdir(), "menu-today-p2-"));
    const { app } = await buildApp({ dbPath: ":memory:", photosDir: tmpPhotos });
    try {
      const cookie = await signUpAndGetCookie(app);

      const extractRes = await app.inject({
        method: "POST",
        url: "/api/capture/extract",
        headers: { cookie },
        payload: { text: "番茄炒蛋的做法" }
      });
      expect(extractRes.statusCode).toBe(503);
      expect(extractRes.json().code).toBe("LLM_NOT_CONFIGURED");

      const searchRes = await app.inject({
        method: "POST",
        url: "/api/capture/search",
        headers: { cookie },
        payload: { query: "鱼香肉丝" }
      });
      expect(searchRes.statusCode).toBe(503);
      expect(searchRes.json().code).toBe("LLM_NOT_CONFIGURED");
    } finally {
      await app.close();
      await fs.rm(tmpPhotos, { recursive: true, force: true });
    }
  });

  it("extracts text via the AI pipeline, clarifies, and saves with provenance", async () => {
    for (const key of LLM_ENV_KEYS) {
      savedEnv.set(key, process.env[key]);
      process.env.ASSISTANT_API_URL = "https://api.example.com/v1/chat/completions";
      process.env.ASSISTANT_API_KEY = "test-key";
      process.env.ASSISTANT_MODEL = "vision-model";
    }

    const tmpPhotos = await fs.mkdtemp(path.join(os.tmpdir(), "menu-today-p2-"));
    let extractionCalls = 0;
    const { app, runtime } = await buildApp({
      dbPath: ":memory:",
      photosDir: tmpPhotos,
      llmFetchImpl: async (body) => {
        if (body.includes("recipe extraction engine")) {
          extractionCalls += 1;
          if (extractionCalls === 1) {
            return extractionContent({
              steps: [],
              ai_completed_fields: [],
              questions: [{ id: "how", kind: "steps", question: "这道菜是煎还是蒸？" }]
            });
          }
          return extractionContent({
            ai_completed_fields: ["steps", "cook_minutes"]
          });
        }
        return stubbedLlmBody();
      }
    });

    try {
      seedNutritionReference(runtime.db);
      const cookie = await signUpAndGetCookie(app);

      const empty = await app.inject({
        method: "POST",
        url: "/api/capture/extract",
        headers: { cookie },
        payload: {}
      });
      expect(empty.statusCode).toBe(400);
      expect(empty.json().code).toBe("VALIDATION_ERROR");

      const blocked = await app.inject({
        method: "POST",
        url: "/api/capture/extract",
        headers: { cookie },
        payload: { url: "https://127.0.0.1/secret" }
      });
      expect(blocked.statusCode).toBe(422);
      expect(blocked.json().code).toBe("FETCH_BLOCKED");

      const extractRes = await app.inject({
        method: "POST",
        url: "/api/capture/extract",
        headers: { cookie },
        payload: {
          text: "香煎豆腐\n食材：\n- 嫩豆腐 300g"
        }
      });
      expect(extractRes.statusCode).toBe(200);
      const extraction = extractRes.json();
      expect(extraction.preview.can_save_recipe).toBe(false);
      expect(extraction.questions).toHaveLength(1);
      expect(extraction.questions[0].id).toBe("how");

      const clarifyRes = await app.inject({
        method: "POST",
        url: `/api/capture/extract/${extraction.extraction_id}/clarify`,
        headers: { cookie },
        payload: { answers: [{ id: "how", answer: "小火慢煎" }] }
      });
      expect(clarifyRes.statusCode).toBe(200);
      const clarified = clarifyRes.json();
      expect(clarified.preview.can_save_recipe).toBe(true);
      expect(clarified.preview.ai_completed_fields).toContain("steps");
      expect(clarified.preview.recipe.source_raw).toEqual({ text: "香煎豆腐\n食材：\n- 嫩豆腐 300g" });

      const missingSession = await app.inject({
        method: "POST",
        url: "/api/capture/extract/UNKNOWN/clarify",
        headers: { cookie },
        payload: { answers: [{ id: "how", answer: "煎" }] }
      });
      expect(missingSession.statusCode).toBe(404);

      const saved = await app.inject({
        method: "POST",
        url: "/api/capture/save",
        headers: { cookie },
        payload: {
          request_id: "cap-save-1",
          recipe: {
            name: "香煎豆腐",
            dish_role: "vegetable",
            servings: 2,
            payload: { steps: [{ step_no: 1, instruction: "豆腐切片小火煎至两面金黄" }] },
            ingredients: [{ raw_name: "嫩豆腐", raw_amount_text: "300g", raw_unit: "g", grams: 300 }],
            source_name: "手动粘贴",
            source_raw: { text: "香煎豆腐" }
          },
          alias_bindings: [{ alias: "家常嫩豆腐", food_id: "food_tofu" }],
          ai_completed_fields: ["steps", "cook_minutes"]
        }
      });
      expect(saved.statusCode).toBe(200);
      const recipeId = saved.json().id;

      const stored = runtime.sqlite
        .prepare("SELECT source_raw FROM recipes WHERE id = ?")
        .get(recipeId) as { source_raw: string | null };
      expect(JSON.parse(stored.source_raw ?? "{}")).toMatchObject({
        source: { text: "香煎豆腐" },
        ai_completed_fields: ["steps", "cook_minutes"]
      });

      await app.inject({
        method: "PUT",
        url: "/api/menu/2026-12-16",
        headers: { cookie },
        payload: {
          slots: { dinner: [{ recipe_id: recipeId }] }
        }
      });

      const shareRes = await app.inject({
        method: "PUT",
        url: "/api/menu/2026-12-16/share",
        headers: { cookie },
        payload: { action: "create", expires_in_hours: 24 }
      });
      expect(shareRes.statusCode).toBe(200);
      const token = shareRes.json().share.token;

      const publicRes = await app.inject({
        method: "GET",
        url: `/api/shares/${token}`
      });
      expect(publicRes.statusCode).toBe(200);
      expect(publicRes.json().snapshot.slots.dinner[0].name).toBe("香煎豆腐");

      const revokeRes = await app.inject({
        method: "PUT",
        url: "/api/menu/2026-12-16/share",
        headers: { cookie },
        payload: { action: "revoke" }
      });
      expect(revokeRes.statusCode).toBe(200);

      const expiredRes = await app.inject({
        method: "GET",
        url: `/api/shares/${token}`
      });
      expect(expiredRes.statusCode).toBe(410);
      expect(expiredRes.json().code).toBe("SHARE_EXPIRED");
    } finally {
      await app.close();
      await fs.rm(tmpPhotos, { recursive: true, force: true });
    }
  });

  it("resumes a photo draft with clarification progress and consumes only the reviewed version", async () => {
    for (const key of LLM_ENV_KEYS) savedEnv.set(key, process.env[key]);
    process.env.ASSISTANT_API_URL = "https://api.example.com/v1/chat/completions";
    process.env.ASSISTANT_API_KEY = "test-key";
    process.env.ASSISTANT_MODEL = "vision-model";
    const photosDir = await fs.mkdtemp(path.join(os.tmpdir(), "menu-today-draft-"));
    const { app } = await buildApp({
      dbPath: ":memory:",
      photosDir,
      llmFetchImpl: async (body) => {
        expect(body).toContain("Fry until crisp");
        expect(body).toContain("Tofu draft");
        return extractionContent({ name: "Crispy tofu" });
      }
    });
    try {
      const cookie = await signUpAndGetCookie(app);
      const headers = { cookie };
      const sha256 = "d".repeat(64);
      const photo = {
        webp_path: `2026/${sha256}.webp`,
        thumb_path: `2026/${sha256}_thumb.webp`,
        width: 32,
        height: 32,
        sort: 0,
        sha256
      };
      const drafts = "/api/capture/drafts";
      const excess = await app.inject({
        method: "POST",
        url: drafts,
        headers,
        payload: { name: "Too many", payload: { photos: Array(6).fill(photo) } }
      });
      expect(excess.statusCode).toBe(400);
      const created = await app.inject({
        method: "POST",
        url: drafts,
        headers,
        payload: { name: "Photo", payload: { photos: [photo] } }
      });
      expect(created.statusCode).toBe(200);
      const draft = created.json();
      expect(draft.payload).toEqual({ photos: [photo], ai_completed_fields: [] });
      const url = `${drafts}/${draft.id}`;
      const progress = {
        recipe: { name: "Tofu draft", photos: [photo], dish_role: "vegetable" },
        ingredients: [],
        can_save_recipe: false,
        ai_completed_fields: ["dish_role"],
        questions: [{ id: "how", kind: "steps", question: "How?" }],
        answers: [{ id: "how", answer: "Fry until crisp" }],
        alias_bindings: [{ alias: "Tofu", food_id: null }]
      };
      const updated = await app.inject({
        method: "PUT",
        url,
        headers,
        payload: { updated_at: draft.updated_at, narration: "One block of tofu", payload: progress }
      });
      expect(updated.statusCode).toBe(200);
      const list = await app.inject({ method: "GET", url: drafts, headers });
      const [stored] = list.json().items;
      expect(stored).toMatchObject({ id: draft.id, narration: "One block of tofu", payload: progress });
      const resumed = await app.inject({
        method: "POST",
        url: "/api/capture/extract",
        headers,
        payload: {
          text: stored.narration,
          photos: stored.payload.recipe.photos,
          prior: { preview: stored.payload, answers: stored.payload.answers }
        }
      });
      expect(resumed.statusCode).toBe(200);
      const { recipe } = resumed.json().preview;
      expect(recipe).toMatchObject({ name: "Crispy tofu", photos: [photo] });
      const save = {
        request_id: "draft-consume",
        draft_id: draft.id,
        recipe: { ...recipe, payload: { steps: recipe.steps } }
      };
      const conflict = await app.inject({
        method: "POST",
        url: "/api/capture/save",
        headers,
        payload: { ...save, draft_updated_at: "2020-01-01T00:00:00.000Z" }
      });
      expect(conflict.statusCode).toBe(409);
      expect(conflict.json().code).toBe("VERSION_CONFLICT");
      expect((await app.inject({ method: "GET", url, headers })).statusCode).toBe(200);
      const saved = await app.inject({
        method: "POST",
        url: "/api/capture/save",
        headers,
        payload: { ...save, draft_updated_at: stored.updated_at }
      });
      expect(saved.statusCode).toBe(200);
      expect(saved.json().photos[0]).toMatchObject(photo);
      expect((await app.inject({ method: "GET", url, headers })).statusCode).toBe(404);
    } finally {
      await app.close();
      await fs.rm(photosDir, { recursive: true, force: true });
    }
  });

  it("falls back to a labeled AI knowledge candidate when no web page fetches", async () => {
    for (const key of LLM_ENV_KEYS) {
      savedEnv.set(key, process.env[key]);
      process.env.ASSISTANT_API_URL = "https://api.example.com/v1/chat/completions";
      process.env.ASSISTANT_API_KEY = "test-key";
      process.env.ASSISTANT_MODEL = "vision-model";
    }

    const tmpPhotos = await fs.mkdtemp(path.join(os.tmpdir(), "menu-today-p3-"));
    const { app, runtime } = await buildApp({
      dbPath: ":memory:",
      photosDir: tmpPhotos,
      llmFetchImpl: async (body) => {
        if (body.includes("authentic Chinese recipe page")) {
          return JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    candidates: [
                      {
                        title: "鱼香肉丝",
                        url: "https://127.0.0.1/blocked",
                        source_name: "example"
                      }
                    ]
                  })
                }
              }
            ]
          });
        }
        if (body.includes("purely from your own cooking knowledge")) {
          return JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    name: "鱼香肉丝",
                    description: "",
                    dish_role: "mixed",
                    prep_minutes: null,
                    cook_minutes: 20,
                    servings: 2,
                    tags: [],
                    steps: [{ instruction: "腌肉调味炒制" }],
                    ingredients: [
                      { raw_name: "里脊肉", raw_amount_text: "200g", raw_unit: "g", grams: 200 }
                    ],
                    ai_completed_fields: ["steps", "ingredients", "cook_minutes"],
                    questions: []
                  })
                }
              }
            ]
          });
        }
        return stubbedLlmBody();
      }
    });

    try {
      seedNutritionReference(runtime.db);
      const cookie = await signUpAndGetCookie(app);

      const searchRes = await app.inject({
        method: "POST",
        url: "/api/capture/search",
        headers: { cookie },
        payload: { query: "鱼香肉丝" }
      });
      expect(searchRes.statusCode).toBe(200);
      const body = searchRes.json();
      expect(body.library_matches).toEqual([]);
      expect(body.web_sources).toEqual([]);
      expect(body.summarized_recipes).toHaveLength(1);
      expect(body.summarized_recipes[0].recipe.name).toBe("鱼香肉丝");
      expect(body.summarized_recipes[0].recipe.source_name).toBe("AI 知识");
      expect(body.summarized_recipes[0].ai_completed_fields).toContain("steps");
      expect(body.summarized_recipes[0].ingredients[0]).toMatchObject({
        raw_name: "里脊肉",
        matched_food_name: "猪瘦肉"
      });
    } finally {
      await app.close();
      await fs.rm(tmpPhotos, { recursive: true, force: true });
    }
  });
});
