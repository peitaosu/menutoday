import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { seedNutritionReference } from "../../../scripts/build-nutrition-reference.js";

describe("apps/api core integration suite", () => {
  it("enforces auth, 409 concurrency conflicts, idempotency, and emits OpenAPI 3.1", async () => {
    const savedEnv = new Map<string, string | undefined>();
    for (const key of ["ASSISTANT_API_URL", "ASSISTANT_API_KEY", "ASSISTANT_MODEL"]) {
      savedEnv.set(key, process.env[key]);
    }
    process.env.ASSISTANT_API_URL = "https://api.example.com/v1/chat/completions";
    process.env.ASSISTANT_API_KEY = "test-key";
    process.env.ASSISTANT_MODEL = "test-model";

    const tmpPhotos = await fs.mkdtemp(path.join(os.tmpdir(), "menu-today-api-"));
    const { app, runtime } = await buildApp({
      dbPath: ":memory:",
      photosDir: tmpPhotos,
      llmFetchImpl: async (body) => {
        const parsed = JSON.parse(body) as {
          messages?: Array<{ role?: string; content?: string }>;
        };
        const system = parsed.messages?.find((m) => m.role === "system")?.content ?? "";
        if (system.includes("每日菜单搭配器")) {
          const user = parsed.messages?.find((m) => m.role === "user")?.content ?? "";
          const resourceMatch = user.match(/\[食谱资源\]\n(.+)/);
          const resource = JSON.parse(resourceMatch![1]!) as Array<{ id: string }>;
          const slotMatch = user.match(/请为以下餐次搭配菜品并返回 JSON：(.+)/);
          const slots = slotMatch![1]!.split("、");
          const content = {
            rationale: "测试搭配",
            slots: Object.fromEntries(
              slots.map((slot) => [
                slot,
                resource
                  .slice(0, 1)
                  .map((c) => ({ recipe_id: c.id, reason: "测试推荐" }))
              ])
            )
          };
          return JSON.stringify({
            choices: [{ message: { content: JSON.stringify(content) } }]
          });
        }
        throw new Error(`unexpected LLM call: ${system.slice(0, 80)}`);
      }
    });

    try {
      seedNutritionReference(runtime.db);

      const healthBefore = await app.inject({ method: "GET", url: "/api/health" });
      expect(healthBefore.statusCode).toBe(200);
      expect(healthBefore.json().bootstrap_complete).toBe(false);

      const unauth = await app.inject({ method: "GET", url: "/api/recipes" });
      expect(unauth.statusCode).toBe(401);
      expect(unauth.json().code).toBe("UNAUTHORIZED");

      const signUp = await app.inject({
        method: "POST",
        url: "/api/auth/sign-up/email",
        payload: {
          name: "Supe",
          email: "supe@example.com",
          password: "password123"
        }
      });
      expect(signUp.statusCode).toBe(200);
      const rawCookies = signUp.headers["set-cookie"];
      const cookieHeader = Array.isArray(rawCookies)
        ? rawCookies.map((c) => c.split(";")[0]).join("; ")
        : typeof rawCookies === "string"
          ? rawCookies.split(";")[0] ?? ""
          : "";
      expect(cookieHeader.length).toBeGreaterThan(0);

      const healthAfter = await app.inject({ method: "GET", url: "/api/health" });
      expect(healthAfter.json().bootstrap_complete).toBe(true);

      const familyRes = await app.inject({
        method: "POST",
        url: "/api/families",
        headers: { cookie: cookieHeader },
        payload: { name: "测试家庭" }
      });
      expect(familyRes.statusCode).toBe(201);
      expect(familyRes.json().family.role).toBe("owner");
      expect(familyRes.json().family.members).toHaveLength(1);

      const createRes = await app.inject({
        method: "POST",
        url: "/api/recipes",
        headers: { cookie: cookieHeader },
        payload: {
          name: "蒜蓉菠菜",
          dish_role: "vegetable",
          cook_minutes: 10,
          servings: 2,
          payload: {
            steps: [{ step_no: 1, instruction: "热锅蒜蓉爆香，下菠菜快炒 2 分钟" }]
          },
          ingredients: [
            { raw_name: "菠菜", raw_amount_text: "300g", raw_unit: "g", grams: 300 },
            { raw_name: "生抽", raw_amount_text: "10g", raw_unit: "g", grams: 10 }
          ]
        }
      });
      expect(createRes.statusCode).toBe(201);
      const recipe = createRes.json();
      expect(recipe.nutrition.complete).toBe(true);

      const stalePut = await app.inject({
        method: "PUT",
        url: `/api/recipes/${recipe.id}`,
        headers: { cookie: cookieHeader },
        payload: {
          name: "蒜蓉菠菜2",
          dish_role: "vegetable",
          servings: 2,
          payload: {
            steps: [{ step_no: 1, instruction: "更新步骤" }]
          },
          ingredients: [],
          updated_at: "2020-01-01T00:00:00.000Z"
        }
      });
      expect(stalePut.statusCode).toBe(409);
      expect(stalePut.json().code).toBe("VERSION_CONFLICT");

      const seedDel = await app.inject({
        method: "DELETE",
        url: "/api/foods/aliases?alias=%E8%8F%A0%E8%8F%9C",
        headers: { cookie: cookieHeader }
      });
      expect(seedDel.statusCode).toBe(400);
      expect(seedDel.json().code).toBe("SEED_ALIAS_PROTECTED");

      const genRes = await app.inject({
        method: "POST",
        url: "/api/menu/2026-12-15/generate",
        headers: { cookie: cookieHeader },
        payload: { mode: "balanced", slots: ["dinner"] }
      });
      expect(genRes.statusCode).toBe(200);
      const menu = genRes.json().menu;
      expect(menu.slots.dinner.length).toBe(1);
      expect(genRes.json().rationale).toBe("测试搭配");
      expect(menu.slots.dinner[0].reasons[0].code).toBe("ai");

      const pinRes = await app.inject({
        method: "POST",
        url: "/api/menu/2026-12-15/pin",
        headers: { cookie: cookieHeader },
        payload: { updated_at: menu.updated_at }
      });
      expect(pinRes.statusCode).toBe(200);
      expect(pinRes.json().status).toBe("pinned");

      const check1 = await app.inject({
        method: "PUT",
        url: "/api/shopping/2026-12-15/checks",
        headers: { cookie: cookieHeader },
        payload: {
          checks: [{ food_key: "food:food_spinach", checked: true, client_ts: 2000 }]
        }
      });
      expect(check1.statusCode).toBe(200);

      const checkOlder = await app.inject({
        method: "PUT",
        url: "/api/shopping/2026-12-15/checks",
        headers: { cookie: cookieHeader },
        payload: {
          checks: [{ food_key: "food:food_spinach", checked: false, client_ts: 1000 }]
        }
      });
      expect(checkOlder.statusCode).toBe(200);
      expect(checkOlder.json().checks[0].checked).toBe(true);

      const logPayload = {
        request_id: "req-log-1",
        date: "2026-12-15",
        meal: "dinner",
        items: [{ name: "蒜蓉菠菜", recipe_id: recipe.id, servings_eaten: 1, rating: 5 }]
      };
      const log1 = await app.inject({
        method: "POST",
        url: "/api/logs",
        headers: { cookie: cookieHeader },
        payload: logPayload
      });
      expect(log1.statusCode).toBe(200);
      expect(log1.json().items[0].nutrition_snapshot.kcal).toBeGreaterThan(0);

      const logReplay = await app.inject({
        method: "POST",
        url: "/api/logs",
        headers: { cookie: cookieHeader },
        payload: logPayload
      });
      expect(logReplay.statusCode).toBe(200);
      expect(logReplay.json().items[0].id).toBe(log1.json().items[0].id);

      const logConflict = await app.inject({
        method: "POST",
        url: "/api/logs",
        headers: { cookie: cookieHeader },
        payload: { ...logPayload, meal: "lunch" }
      });
      expect(logConflict.statusCode).toBe(409);
      expect(logConflict.json().code).toBe("IDEMPOTENCY_CONFLICT");

      const delRecipe = await app.inject({
        method: "DELETE",
        url: `/api/recipes/${recipe.id}`,
        headers: { cookie: cookieHeader }
      });
      expect(delRecipe.statusCode).toBe(204);

      const logAfterDel = await app.inject({
        method: "GET",
        url: `/api/logs/${log1.json().items[0].id}`,
        headers: { cookie: cookieHeader }
      });
      expect(logAfterDel.statusCode).toBe(200);
      expect(logAfterDel.json().recipe_id).toBeNull();
      expect(logAfterDel.json().nutrition_snapshot.kcal).toBeGreaterThan(0);

      const review = await app.inject({
        method: "GET",
        url: "/api/review?days=14&end_date=2026-12-15",
        headers: { cookie: cookieHeader }
      });
      expect(review.statusCode).toBe(200);
      expect(review.json().unique_dishes_count).toBe(1);

      const openapi = await app.inject({ method: "GET", url: "/api/openapi.json" });
      expect(openapi.statusCode).toBe(200);
      expect(openapi.json().openapi).toBe("3.1.0");

      const gzipped = await app.inject({
        method: "GET",
        url: "/api/openapi.json",
        headers: { "accept-encoding": "gzip" }
      });
      expect(gzipped.statusCode).toBe(200);
      expect(gzipped.headers["content-encoding"]).toBe("gzip");
    } finally {
      await app.close();
      await fs.rm(tmpPhotos, { recursive: true, force: true });
      for (const [key, value] of savedEnv) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it("isolates families, gates join/create/exit flows, and transfers ownership on owner exit", async () => {
    const tmpPhotos = await fs.mkdtemp(path.join(os.tmpdir(), "menu-today-family-"));
    const { app } = await buildApp({ dbPath: ":memory:", photosDir: tmpPhotos });

    try {
      const signUp = async (email: string) => {
        const res = await app.inject({
          method: "POST",
          url: "/api/auth/sign-up/email",
          payload: { name: email.split("@")[0]!, email, password: "password123" }
        });
        expect(res.statusCode).toBe(200);
        const raw = res.headers["set-cookie"];
        const list = Array.isArray(raw) ? raw : [raw!];
        return list.map((c) => c.split(";")[0]).join("; ");
      };

      const ownerCookie = await signUp("owner@example.com");
      const memberCookie = await signUp("member@example.com");
      const outsiderCookie = await signUp("outsider@example.com");

      const gated = await app.inject({
        method: "GET",
        url: "/api/recipes",
        headers: { cookie: memberCookie }
      });
      expect(gated.statusCode).toBe(403);
      expect(gated.json().code).toBe("FAMILY_REQUIRED");

      const created = await app.inject({
        method: "POST",
        url: "/api/families",
        headers: { cookie: ownerCookie },
        payload: { name: "张家" }
      });
      expect(created.statusCode).toBe(201);

      const invite = await app.inject({
        method: "POST",
        url: "/api/families/invitations",
        headers: { cookie: ownerCookie },
        payload: { expires_in_hours: 24 }
      });
      expect(invite.statusCode).toBe(201);
      const token = invite.json().token as string;

      const preview = await app.inject({
        method: "GET",
        url: `/api/families/invite/${token}`
      });
      expect(preview.statusCode).toBe(200);
      expect(preview.json()).toMatchObject({ family_name: "张家", valid: true });

      const joined = await app.inject({
        method: "POST",
        url: "/api/families/join",
        headers: { cookie: memberCookie },
        payload: { token }
      });
      expect(joined.statusCode).toBe(200);
      expect(joined.json().family.members).toHaveLength(2);
      expect(joined.json().family.members[1].role).toBe("member");

      const doubleJoin = await app.inject({
        method: "POST",
        url: "/api/families/join",
        headers: { cookie: memberCookie },
        payload: { token }
      });
      expect(doubleJoin.statusCode).toBe(409);
      expect(doubleJoin.json().code).toBe("ALREADY_IN_FAMILY");

      const secondFamily = await app.inject({
        method: "POST",
        url: "/api/families",
        headers: { cookie: memberCookie },
        payload: { name: "李家" }
      });
      expect(secondFamily.statusCode).toBe(409);
      expect(secondFamily.json().code).toBe("ALREADY_IN_FAMILY");

      const ownerRecipe = await app.inject({
        method: "POST",
        url: "/api/recipes",
        headers: { cookie: ownerCookie },
        payload: {
          name: "红烧肉",
          dish_role: "meat",
          servings: 2,
          payload: { steps: [{ step_no: 1, instruction: "煸炒" }] },
          ingredients: []
        }
      });
      expect(ownerRecipe.statusCode).toBe(201);
      const recipeId = ownerRecipe.json().id as string;

      const memberSees = await app.inject({
        method: "GET",
        url: `/api/recipes/${recipeId}`,
        headers: { cookie: memberCookie }
      });
      expect(memberSees.statusCode).toBe(200);

      const memberLog = await app.inject({
        method: "POST",
        url: "/api/logs",
        headers: { cookie: memberCookie },
        payload: {
          request_id: "fam-log-1",
          date: "2026-12-15",
          meal: "dinner",
          items: [{ name: "番茄炒蛋", servings_eaten: 1 }]
        }
      });
      expect(memberLog.statusCode).toBe(200);

      const ownerLogsView = await app.inject({
        method: "GET",
        url: "/api/logs",
        headers: { cookie: ownerCookie }
      });
      expect(ownerLogsView.statusCode).toBe(200);
      expect(ownerLogsView.json().items).toHaveLength(1);

      const outsiderFamily = await app.inject({
        method: "POST",
        url: "/api/families",
        headers: { cookie: outsiderCookie },
        payload: { name: "王家" }
      });
      expect(outsiderFamily.statusCode).toBe(201);

      const outsiderSees = await app.inject({
        method: "GET",
        url: `/api/recipes/${recipeId}`,
        headers: { cookie: outsiderCookie }
      });
      expect(outsiderSees.statusCode).toBe(404);

      const memberRename = await app.inject({
        method: "PUT",
        url: "/api/families/me",
        headers: { cookie: memberCookie },
        payload: { name: "改名尝试" }
      });
      expect(memberRename.statusCode).toBe(403);
      expect(memberRename.json().code).toBe("FORBIDDEN");

      const ownerExit = await app.inject({
        method: "DELETE",
        url: "/api/families/me",
        headers: { cookie: ownerCookie }
      });
      expect(ownerExit.statusCode).toBe(200);
      expect(ownerExit.json().family_deleted).toBe(false);
      expect(ownerExit.json().new_owner_id).toBeTruthy();

      const promoted = await app.inject({
        method: "GET",
        url: "/api/families/me",
        headers: { cookie: memberCookie }
      });
      expect(promoted.statusCode).toBe(200);
      expect(promoted.json().family.role).toBe("owner");
      expect(promoted.json().family.members).toHaveLength(1);

      const rejoin = await app.inject({
        method: "POST",
        url: "/api/families",
        headers: { cookie: ownerCookie },
        payload: { name: "新家" }
      });
      expect(rejoin.statusCode).toBe(201);

      const ownerKeepsRecipe = await app.inject({
        method: "GET",
        url: `/api/recipes/${recipeId}`,
        headers: { cookie: ownerCookie }
      });
      expect(ownerKeepsRecipe.statusCode).toBe(200);

      const promotedLostView = await app.inject({
        method: "GET",
        url: `/api/recipes/${recipeId}`,
        headers: { cookie: memberCookie }
      });
      expect(promotedLostView.statusCode).toBe(404);

      const ownerLogsAfterExit = await app.inject({
        method: "GET",
        url: "/api/logs",
        headers: { cookie: ownerCookie }
      });
      expect(ownerLogsAfterExit.statusCode).toBe(200);
      expect(ownerLogsAfterExit.json().items).toHaveLength(0);

      const memberKeepsOwnLog = await app.inject({
        method: "GET",
        url: "/api/logs",
        headers: { cookie: memberCookie }
      });
      expect(memberKeepsOwnLog.statusCode).toBe(200);
      expect(memberKeepsOwnLog.json().items).toHaveLength(1);

      const lastMemberExit = await app.inject({
        method: "DELETE",
        url: "/api/families/me",
        headers: { cookie: outsiderCookie }
      });
      expect(lastMemberExit.statusCode).toBe(200);
      expect(lastMemberExit.json().family_deleted).toBe(true);

      const deletedFamilyRecipes = await app.inject({
        method: "GET",
        url: `/api/families/me`,
        headers: { cookie: outsiderCookie }
      });
      expect(deletedFamilyRecipes.json().family).toBeNull();
    } finally {
      await app.close();
      await fs.rm(tmpPhotos, { recursive: true, force: true });
    }
  });
});
