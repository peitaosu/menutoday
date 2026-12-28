import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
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

  it("reports unmet constraints without creating or clearing a menu", async () => {
    const url = "/api/menu/2026-12-10";
    const headers = { cookie };
    const generate = (updated_at?: string) => app.inject({
      method: "POST",
      url: `${url}/generate`,
      headers,
      payload: { slots: ["dinner"], max_cook_minutes_override: 1, updated_at }
    });
    const empty = await generate();
    expect(empty.statusCode).toBe(422);
    expect(empty.json()).toMatchObject({
      code: "VALIDATION_ERROR",
      field: "constraints",
      message: expect.stringMatching(/no eligible recipes/i),
      unsatisfied_constraints: ["max_cook_minutes<=1"]
    });
    expect((await app.inject({ method: "GET", url, headers })).json().menu).toBeNull();

    const created = await app.inject({
      method: "PUT",
      url,
      headers,
      payload: { slots: { dinner: [{ recipe_id: spinachId }] } }
    });
    expect(created.statusCode).toBe(200);
    const rejected = await generate(created.json().updated_at);
    expect(rejected.statusCode).toBe(422);
    expect(rejected.json()).toEqual(empty.json());
    expect((await app.inject({ method: "GET", url, headers })).json().menu).toEqual(created.json());
  });

  it("checks generation revisions before and after the model call", async () => {
    const url = "/api/menu/2026-12-11";
    const headers = { cookie };
    const generate = (updated_at?: string) => app.inject({
      method: "POST",
      url: `${url}/generate`,
      headers,
      payload: { slots: ["dinner"], updated_at }
    });
    const content = JSON.stringify({ slots: { dinner: [{ recipe_id: potatoId, reason: "Quick" }] } });
    const modelResponse = JSON.stringify({ choices: [{ message: { content } }] });
    const model = vi.fn(async () => modelResponse);
    vi.stubEnv("ASSISTANT_API_URL", "https://example.com");
    vi.stubEnv("ASSISTANT_API_KEY", crypto.randomUUID());
    vi.stubEnv("ASSISTANT_MODEL", "test-model");
    const original = runtime.llmFetchImpl;
    runtime.llmFetchImpl = model;
    try {
      const created = await generate();
      expect(created.statusCode).toBe(200);
      const menu = created.json().menu;
      expect(menu.current_version).toBe(1);
      const duplicate = await generate();
      expect(duplicate.statusCode).toBe(409);
      expect(duplicate.json()).toMatchObject({ code: "VERSION_CONFLICT", current: menu });
      expect(model).toHaveBeenCalledTimes(1);

      const updated = await generate(menu.updated_at);
      expect(updated.statusCode).toBe(200);
      const revision = updated.json().menu.updated_at;
      expect(revision).not.toBe(menu.updated_at);
      expect(updated.json().menu.current_version).toBe(2);
      expect((await generate(menu.updated_at)).statusCode).toBe(409);
      expect(model).toHaveBeenCalledTimes(2);

      model.mockImplementationOnce(async () => {
        expect(runtime.sqlite.inTransaction).toBe(false);
        const removed = await app.inject({ method: "DELETE", url, headers, query: { updated_at: revision } });
        expect(removed.statusCode).toBe(204);
        return modelResponse;
      });
      const conflict = await generate(revision);
      expect(conflict.statusCode).toBe(409);
      expect(conflict.json()).toMatchObject({ code: "VERSION_CONFLICT", field: "updated_at", current: null });
      expect((await app.inject({ method: "GET", url, headers })).json().menu).toBeNull();
    } finally {
      runtime.llmFetchImpl = original;
      vi.unstubAllEnvs();
    }
  });

  it("advances same-millisecond revisions and snapshots pinned content edits", async () => {
    const url = "/api/menu/2026-12-21";
    const headers = { cookie };
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const create = await app.inject({
        method: "PUT",
        url,
        headers,
        payload: { slots: { dinner: [{ recipe_id: spinachId }] } }
      });
      expect(create.statusCode).toBe(200);
      const pin = () => app.inject({
        method: "POST",
        url: `${url}/pin`,
        headers,
        payload: { updated_at: create.json().updated_at }
      });
      const pinned = await pin();
      expect(pinned.statusCode).toBe(200);
      expect(pinned.json().updated_at > create.json().updated_at).toBe(true);
      expect(pinned.json().current_version).toBe(1);
      expect((await pin()).statusCode).toBe(409);

      const edit = await app.inject({
        method: "PUT",
        url,
        headers,
        payload: { servings_scale: 2, updated_at: pinned.json().updated_at }
      });
      expect(edit.statusCode).toBe(200);
      expect(edit.json().updated_at > pinned.json().updated_at).toBe(true);
      expect(edit.json().current_version).toBe(2);
      const versions = runtime.sqlite.prepare(
        "SELECT snapshot FROM menu_versions WHERE menu_id = ? ORDER BY version"
      ).pluck().all(edit.json().id) as string[];
      expect(versions.map((snapshot) => JSON.parse(snapshot).servings_scale)).toEqual([1, 2]);

      const removed = await app.inject({ method: "DELETE", url, headers, query: { updated_at: edit.json().updated_at } });
      expect(removed.statusCode).toBe(204);
      const recreated = await app.inject({ method: "PUT", url, headers, payload: { servings_scale: 3 } });
      expect(recreated.statusCode).toBe(200);
      expect(recreated.json().updated_at > edit.json().updated_at).toBe(true);
      expect((await pin()).statusCode).toBe(409);
    } finally {
      vi.useRealTimers();
    }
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

    const duplicate = await app.inject({
      method: "PUT",
      url: `/api/menu/${DATE}`,
      headers: { cookie },
      payload: { servings_scale: 2 }
    });
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json()).toMatchObject({ code: "VERSION_CONFLICT", field: "updated_at", current: menu });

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
    expect(scaled.json().current_version).toBe(menu.current_version + 1);

    const missingRevision = await app.inject({
      method: "DELETE",
      url: `/api/menu/${DATE}`,
      headers: { cookie }
    });
    expect(missingRevision.statusCode).toBe(400);
    expect(missingRevision.json()).toMatchObject({ code: "VALIDATION_ERROR", field: "updated_at" });

    const staleDelete = await app.inject({
      method: "DELETE",
      url: `/api/menu/${DATE}`,
      query: { updated_at: menu.updated_at },
      headers: { cookie }
    });
    expect(staleDelete.statusCode).toBe(409);
    expect(staleDelete.json()).toMatchObject({ code: "VERSION_CONFLICT", field: "updated_at", current: scaled.json() });

    const removed = await app.inject({
      method: "DELETE",
      url: `/api/menu/${DATE}`,
      query: { updated_at: scaled.json().updated_at },
      headers: { cookie }
    });
    expect(removed.statusCode).toBe(204);

    const staleEdit = await app.inject({
      method: "PUT",
      url: `/api/menu/${DATE}`,
      headers: { cookie },
      payload: { servings_scale: 3, updated_at: scaled.json().updated_at }
    });
    expect(staleEdit.statusCode).toBe(409);
    expect(staleEdit.json()).toMatchObject({ code: "VERSION_CONFLICT", field: "updated_at", current: null });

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
    expect(swapped.json().current_version).toBe(menu.current_version + 1);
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

    const current = await app.inject({ method: "GET", url: `/api/menu/${DATE}`, headers: { cookie } });
    const updated = await app.inject({
      method: "PUT",
      url: `/api/menu/${DATE}`,
      headers: { cookie },
      payload: {
        updated_at: current.json().menu.updated_at,
        servings_scale: 1,
        slots: {
          dinner: [
            { recipe_id: spinachId, servings_override: 4 },
            { recipe_id: potatoId }
          ]
        }
      }
    });

    expect(updated.statusCode).toBe(200);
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
    const current = await app.inject({ method: "GET", url: `/api/menu/${DATE}`, headers: { cookie } });
    const draft = current.json().menu;
    expect(draft.status).toBe("draft");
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

    const edit = await app.inject({
      method: "PUT",
      url: `/api/menu/${DATE}`,
      headers: { cookie },
      payload: { updated_at: draft.updated_at, slots: { dinner: [{ recipe_id: tomatoId }] } }
    });
    expect(edit.statusCode).toBe(200);
    expect(edit.json().current_version).toBe(draft.current_version + 1);
    expect(edit.json().active_share).toEqual(created.json().share);
    const unchanged = await app.inject({ method: "GET", url: `/api/shares/${firstToken}` });
    expect(unchanged.json()).toEqual(publicView.json());

    runtime.sqlite.exec(`
      CREATE TEMP TRIGGER fail_rotation BEFORE INSERT ON shares
      BEGIN SELECT RAISE(ABORT, 'Share insertion failed'); END
    `);
    try {
      const failed = await app.inject({
        method: "PUT",
        url: `/api/menu/${DATE}/share`,
        headers: { cookie },
        payload: { action: "rotate" }
      });
      expect(failed.statusCode).toBe(500);
      const stillActive = await app.inject({ method: "GET", url: `/api/shares/${firstToken}` });
      expect(stillActive.json()).toEqual(publicView.json());
      const unpublished = runtime.sqlite.prepare(
        "SELECT id FROM menu_versions WHERE menu_id = ? AND version = ?"
      ).get(draft.id, edit.json().current_version);
      expect(unpublished).toBeUndefined();
    } finally {
      runtime.sqlite.exec("DROP TRIGGER fail_rotation");
    }

    const rotated = await app.inject({
      method: "PUT",
      url: `/api/menu/${DATE}/share`,
      headers: { cookie },
      payload: { action: "rotate", expires_in_hours: 48 }
    });
    expect(rotated.statusCode).toBe(200);
    const secondToken = rotated.json().share.token as string;
    expect(secondToken).not.toBe(firstToken);
    expect(rotated.json().share.menu_version).toBe(edit.json().current_version);
    const published = await app.inject({ method: "GET", url: `/api/shares/${secondToken}` });
    expect(published.statusCode).toBe(200);
    expect(published.json().snapshot).toMatchObject({
      version: edit.json().current_version,
      slots: { dinner: [{ recipe_id: tomatoId }] }
    });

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
    const afterRevoke = await app.inject({ method: "GET", url: `/api/menu/${DATE}`, headers: { cookie } });
    expect(afterRevoke.json().menu.updated_at).toBe(edit.json().updated_at);

    const revokedLink = await app.inject({ method: "GET", url: `/api/shares/${secondToken}` });
    expect(revokedLink.statusCode).toBe(410);

    const unknown = await app.inject({ method: "GET", url: "/api/shares/0123456789abcdefghij" });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json().code).toBe("NOT_FOUND");
  });
});
