import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { seedNutritionReference } from "../../../scripts/build-nutrition-reference.js";

const DATE = "2026-12-20";

function cookieOf(res: { headers: Record<string, unknown> }): string {
  const raw = res.headers["set-cookie"];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return list.map((c) => c.split(";")[0]).join("; ");
}

describe("menus, shopping, logs, review, and share lifecycle routes", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let runtime: Awaited<ReturnType<typeof buildApp>>["runtime"];
  let tmpDir: string;
  let cookie = "";
  let spinachId = "";
  let potatoId = "";
  let tomatoId = "";

  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "menu-today-menus-"));
    const built = await buildApp({ dbPath: ":memory:", photosDir: tmpDir });
    app = built.app;
    runtime = built.runtime;
    seedNutritionReference(runtime.db);

    const signUp = await app.inject({
      method: "POST",
      url: "/api/auth/sign-up/email",
      payload: { name: "Supe", email: "supe@example.com", password: "password123" }
    });
    cookie = cookieOf(signUp);
    await app.inject({
      method: "POST",
      url: "/api/families",
      headers: { cookie },
      payload: { name: "测试家庭" }
    });

    const create = async (payload: Record<string, unknown>) => {
      const res = await app.inject({
        method: "POST",
        url: "/api/recipes",
        headers: { cookie },
        payload
      });
      expect(res.statusCode).toBe(201);
      return res.json().id as string;
    };

    spinachId = await create({
      name: "蒜蓉菠菜",
      dish_role: "vegetable",
      cook_minutes: 10,
      servings: 2,
      payload: { steps: [{ step_no: 1, instruction: "下菠菜快炒" }] },
      ingredients: [
        { raw_name: "菠菜", raw_amount_text: "200g", raw_unit: "g", grams: 200 },
        { raw_name: "生抽", raw_amount_text: "10g", raw_unit: "g", grams: 10 }
      ]
    });
    potatoId = await create({
      name: "清炒土豆丝",
      dish_role: "vegetable",
      cook_minutes: 15,
      servings: 2,
      payload: { steps: [{ step_no: 1, instruction: "切丝快炒" }] },
      ingredients: [
        { raw_name: "土豆", raw_amount_text: "200g", raw_unit: "g", grams: 200 }
      ]
    });
    tomatoId = await create({
      name: "番茄炒蛋",
      dish_role: "mixed",
      cook_minutes: 12,
      servings: 2,
      payload: { steps: [{ step_no: 1, instruction: "炒蛋后下番茄" }] },
      ingredients: [
        { raw_name: "番茄", raw_amount_text: "2个", raw_unit: "个", grams: 180 },
        { raw_name: "鸡蛋", raw_amount_text: "2个", raw_unit: "个", grams: 100 }
      ]
    });
  });

  afterAll(async () => {
    await app.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it("answers menu generation with 503 when no LLM is configured", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/api/menu/${DATE}/generate`,
      headers: { cookie },
      payload: { mode: "balanced", slots: ["dinner"] }
    });
    expect(res.statusCode).toBe(503);
    expect(res.json().code).toBe("LLM_NOT_CONFIGURED");
  });

  it("creates, edits, and deletes a menu with optimistic concurrency", async () => {
    const empty = await app.inject({
      method: "GET",
      url: `/api/menu/${DATE}`,
      headers: { cookie }
    });
    expect(empty.statusCode).toBe(200);
    expect(empty.json().menu).toBeNull();
    expect(empty.json().active_constraints.avoid_days).toBe(14);

    const create = await app.inject({
      method: "PUT",
      url: `/api/menu/${DATE}`,
      headers: { cookie },
      payload: {
        slots: { dinner: [{ recipe_id: spinachId, servings_override: 4 }] }
      }
    });
    expect(create.statusCode).toBe(200);
    const menu = create.json();
    expect(menu.status).toBe("draft");
    expect(menu.slots.dinner[0].recipe_id).toBe(spinachId);
    expect(menu.slots.dinner[0].servings_override).toBe(4);
    expect(menu.slots.dinner[0].nutrition.kcal).toBeGreaterThan(0);

    const stale = await app.inject({
      method: "PUT",
      url: `/api/menu/${DATE}`,
      headers: { cookie },
      payload: { servings_scale: 2, updated_at: "2020-01-01T00:00:00.000Z" }
    });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().code).toBe("VERSION_CONFLICT");

    const scaled = await app.inject({
      method: "PUT",
      url: `/api/menu/${DATE}`,
      headers: { cookie },
      payload: { servings_scale: 2, updated_at: menu.updated_at }
    });
    expect(scaled.statusCode).toBe(200);
    expect(scaled.json().servings_scale).toBe(2);

    const removed = await app.inject({
      method: "DELETE",
      url: `/api/menu/${DATE}`,
      headers: { cookie }
    });
    expect(removed.statusCode).toBe(204);

    const gone = await app.inject({ method: "GET", url: `/api/menu/${DATE}`, headers: { cookie } });
    expect(gone.json().menu).toBeNull();
  });

  it("swaps a dish with an explicit replacement and guards stale or missing state", async () => {
    const create = await app.inject({
      method: "PUT",
      url: `/api/menu/${DATE}`,
      headers: { cookie },
      payload: {
        slots: {
          lunch: [{ recipe_id: tomatoId }],
          dinner: [{ recipe_id: spinachId }, { recipe_id: potatoId }]
        }
      }
    });
    expect(create.statusCode).toBe(200);
    const menu = create.json();

    const swapped = await app.inject({
      method: "POST",
      url: `/api/menu/${DATE}/swap`,
      headers: { cookie },
      payload: {
        slot: "dinner",
        replace_recipe_id: spinachId,
        with_recipe_id: tomatoId,
        updated_at: menu.updated_at
      }
    });
    expect(swapped.statusCode).toBe(200);
    const dinnerIds = swapped.json().slots.dinner.map((d: { recipe_id: string }) => d.recipe_id);
    expect(dinnerIds).toEqual([tomatoId, potatoId]);
    expect(swapped.json().slots.lunch[0].recipe_id).toBe(tomatoId);

    const staleSwap = await app.inject({
      method: "POST",
      url: `/api/menu/${DATE}/swap`,
      headers: { cookie },
      payload: {
        slot: "dinner",
        replace_recipe_id: potatoId,
        with_recipe_id: spinachId,
        updated_at: menu.updated_at
      }
    });
    expect(staleSwap.statusCode).toBe(409);
    expect(staleSwap.json().code).toBe("VERSION_CONFLICT");

    const missingSlot = await app.inject({
      method: "POST",
      url: `/api/menu/${DATE}/swap`,
      headers: { cookie },
      payload: {
        slot: "dinner",
        replace_recipe_id: "nonexistent",
        with_recipe_id: spinachId,
        updated_at: swapped.json().updated_at
      }
    });
    expect(missingSlot.statusCode).toBe(404);
    expect(missingSlot.json().code).toBe("NOT_FOUND");
  });

  it("answers AI swap with 503 when no LLM is configured", async () => {
    const menuRes = await app.inject({ method: "GET", url: `/api/menu/${DATE}`, headers: { cookie } });
    const menu = menuRes.json().menu;
    const res = await app.inject({
      method: "POST",
      url: `/api/menu/${DATE}/swap`,
      headers: { cookie },
      payload: {
        slot: "dinner",
        replace_recipe_id: potatoId,
        updated_at: menu.updated_at
      }
    });
    expect(res.statusCode).toBe(503);
    expect(res.json().code).toBe("LLM_NOT_CONFIGURED");
  });

  it("builds the scaled shopping list with pantry pre-checks", async () => {
    const pantryRes = await app.inject({
      method: "POST",
      url: "/api/pantry",
      headers: { cookie },
      payload: { name: "土豆", food_id: "food_potato", grams: 1000 }
    });
    expect(pantryRes.statusCode).toBe(201);

    await app.inject({
      method: "PUT",
      url: `/api/menu/${DATE}`,
      headers: { cookie },
      payload: {
        servings_scale: 1,
        slots: {
          dinner: [
            { recipe_id: spinachId, servings_override: 4 },
            { recipe_id: potatoId }
          ]
        }
      }
    });

    const list = await app.inject({
      method: "GET",
      url: `/api/shopping/${DATE}`,
      headers: { cookie }
    });
    expect(list.statusCode).toBe(200);
    expect(list.json().date).toBe(DATE);
    expect(list.json().servings_scale).toBe(1);

    const flat = list.json().groups.flatMap((g: { items: Array<Record<string, unknown>> }) => g.items);
    const spinach = flat.find((i) => i.food_key === "food:food_spinach");
    expect(spinach?.total_grams).toBe(400);
    const potato = flat.find((i) => i.food_key === "food:food_potato");
    expect(potato?.total_grams).toBe(200);
    expect(potato?.in_pantry).toBe(true);
    expect(potato?.checked).toBe(true);

    const checks = await app.inject({
      method: "PUT",
      url: `/api/shopping/${DATE}/checks`,
      headers: { cookie },
      payload: { checks: [{ food_key: "food:food_potato", checked: false, client_ts: 500 }] }
    });
    expect(checks.statusCode).toBe(200);
    expect(checks.json().checks.find((c: { food_key: string }) => c.food_key === "food:food_potato")?.checked).toBe(false);
  });

  it("freezes nutrition snapshots, scales them on edit, and keeps name-only logs uncosted", async () => {
    const batch = {
      request_id: "logs-freeze-1",
      date: DATE,
      meal: "dinner",
      items: [
        { name: "蒜蓉菠菜", recipe_id: spinachId, servings_eaten: 2, rating: 5 },
        { name: "外卖披萨", servings_eaten: 1 }
      ]
    };
    const created = await app.inject({
      method: "POST",
      url: "/api/logs",
      headers: { cookie },
      payload: batch
    });
    expect(created.statusCode).toBe(200);
    const items = created.json().items;
    expect(items[0].nutrition_snapshot.servings_basis).toBe(2);
    expect(items[0].nutrition_snapshot.kcal).toBeGreaterThan(0);
    expect(items[1].nutrition_snapshot).toBeNull();

    const updated = await app.inject({
      method: "PUT",
      url: `/api/logs/${items[0].id}`,
      headers: { cookie },
      payload: { servings_eaten: 1, updated_at: items[0].updated_at }
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().nutrition_snapshot.kcal).toBeCloseTo(
      Math.round(items[0].nutrition_snapshot.kcal * 0.5 * 10) / 10
    );

    const stale = await app.inject({
      method: "PUT",
      url: `/api/logs/${items[0].id}`,
      headers: { cookie },
      payload: { rating: 1, updated_at: items[0].updated_at }
    });
    expect(stale.statusCode).toBe(409);

    const deleted = await app.inject({
      method: "DELETE",
      url: `/api/logs/${items[1].id}`,
      headers: { cookie }
    });
    expect(deleted.statusCode).toBe(204);
  });

  it("filters the log list by date, meal, and recipe", async () => {
    const all = await app.inject({ method: "GET", url: "/api/logs", headers: { cookie } });
    expect(all.json().items.length).toBeGreaterThanOrEqual(1);

    const byMeal = await app.inject({
      method: "GET",
      url: "/api/logs?meal=lunch",
      headers: { cookie }
    });
    expect(byMeal.json().items).toHaveLength(0);

    const byRecipe = await app.inject({
      method: "GET",
      url: `/api/logs?recipe_id=${spinachId}`,
      headers: { cookie }
    });
    expect(byRecipe.json().items).toHaveLength(1);
    expect(byRecipe.json().items[0].recipe_id).toBe(spinachId);

    const byRange = await app.inject({
      method: "GET",
      url: "/api/logs?from=2027-01-01",
      headers: { cookie }
    });
    expect(byRange.json().items).toHaveLength(0);
  });

  it("aggregates the review window with coverage, top dishes, and rating trend", async () => {
    const review = await app.inject({
      method: "GET",
      url: `/api/review?days=14&end_date=${DATE}`,
      headers: { cookie }
    });
    expect(review.statusCode).toBe(200);
    const body = review.json();
    expect(body.end_date).toBe(DATE);
    expect(body.daily_totals).toHaveLength(14);

    const day = body.daily_totals.find((d: { date: string }) => d.date === DATE);
    expect(day?.kcal).toBeGreaterThan(0);
    expect(day?.logs_count).toBe(1);
    expect(day?.uncosted_count).toBe(0);

    expect(body.unique_dishes_count).toBe(1);
    expect(body.uncosted_logs_count).toBe(0);
    expect(body.top_dishes[0]?.name).toBe("蒜蓉菠菜");
    expect(body.top_dishes[0]?.count).toBe(1);
    expect(body.top_dishes[0]?.avg_rating).toBe(5);
    expect(body.rating_trend[0]?.avg_rating).toBe(5);
    expect(body.pagoda_coverage.length).toBeGreaterThan(0);
    expect(body.dish_role_counts.vegetable).toBeGreaterThanOrEqual(1);
  });

  it("creates, rotates, and revokes public share links with immutable snapshots", async () => {
    const created = await app.inject({
      method: "PUT",
      url: `/api/menu/${DATE}/share`,
      headers: { cookie },
      payload: { action: "create", expires_in_hours: 24 }
    });
    expect(created.statusCode).toBe(200);
    const firstToken = created.json().share.token as string;

    const publicView = await app.inject({ method: "GET", url: `/api/shares/${firstToken}` });
    expect(publicView.statusCode).toBe(200);
    expect(publicView.json().token).toBe(firstToken);
    expect(publicView.json().snapshot.slots.dinner.length).toBeGreaterThan(0);

    const rotated = await app.inject({
      method: "PUT",
      url: `/api/menu/${DATE}/share`,
      headers: { cookie },
      payload: { action: "rotate", expires_in_hours: 48 }
    });
    expect(rotated.statusCode).toBe(200);
    const secondToken = rotated.json().share.token as string;
    expect(secondToken).not.toBe(firstToken);

    const oldLink = await app.inject({ method: "GET", url: `/api/shares/${firstToken}` });
    expect(oldLink.statusCode).toBe(410);
    expect(oldLink.json().code).toBe("SHARE_EXPIRED");

    const revoked = await app.inject({
      method: "PUT",
      url: `/api/menu/${DATE}/share`,
      headers: { cookie },
      payload: { action: "revoke" }
    });
    expect(revoked.statusCode).toBe(200);
    expect(revoked.json().share).toBeNull();

    const revokedLink = await app.inject({ method: "GET", url: `/api/shares/${secondToken}` });
    expect(revokedLink.statusCode).toBe(410);

    const unknown = await app.inject({ method: "GET", url: "/api/shares/0123456789abcdefghij" });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json().code).toBe("NOT_FOUND");
  });
});
