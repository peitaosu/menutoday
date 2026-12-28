import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { recipes } from "@menu-today/db";
import { buildApp } from "./app.js";
import { seedNutritionReference } from "../../../scripts/build-nutrition-reference.js";

function cookieOf(res: { headers: Record<string, unknown> }): string {
  const raw = res.headers["set-cookie"];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return list.map((c) => c.split(";")[0]).join("; ");
}

describe("settings, member avatar, and recipe list routes", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let runtime: Awaited<ReturnType<typeof buildApp>>["runtime"];
  let tmpDir: string;
  let cookie = "";
  let onSettingsUpdated: ReturnType<typeof vi.fn>;

  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "menu-today-settings-"));
    onSettingsUpdated = vi.fn();
    const built = await buildApp({
      dbPath: ":memory:",
      photosDir: tmpDir,
      onSettingsUpdated
    });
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
  });

  afterAll(async () => {
    await app.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it("reads default settings and validates the timezone on update", async () => {
    const read = await app.inject({ method: "GET", url: "/api/settings", headers: { cookie } });
    expect(read.statusCode).toBe(200);
    const body = read.json();
    expect(body.settings).toMatchObject({
      max_cook_minutes: 45,
      avoid_days: 14,
      kcal_target: 2000,
      adult_equivalent_factor: 1.0,
      timezone: "Asia/Shanghai",
      memory_enabled: false
    });
    expect(body.members).toHaveLength(1);
    expect(body.updated_at).toBeTruthy();

    const badTz = await app.inject({
      method: "PUT",
      url: "/api/settings",
      headers: { cookie },
      payload: { ...body.settings, timezone: "Mars/Olympus", updated_at: body.updated_at }
    });
    expect(badTz.statusCode).toBe(400);
    expect(badTz.json().code).toBe("VALIDATION_ERROR");
  });

  it("applies settings updates transactionally, calls the timezone hook, and rejects stale writes", async () => {
    const read = await app.inject({ method: "GET", url: "/api/settings", headers: { cookie } });
    const body = read.json();

    const stale = await app.inject({
      method: "PUT",
      url: "/api/settings",
      headers: { cookie },
      payload: {
        ...body.settings,
        avoid_days: 7,
        updated_at: "2020-01-01T00:00:00.000Z"
      }
    });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().code).toBe("VERSION_CONFLICT");
    expect(onSettingsUpdated).not.toHaveBeenCalled();

    const updated = await app.inject({
      method: "PUT",
      url: "/api/settings",
      headers: { cookie },
      payload: {
        ...body.settings,
        avoid_days: 7,
        kcal_target: 2200,
        adult_equivalent_factor: 1.5,
        memory_enabled: true,
        timezone: "Asia/Tokyo",
        updated_at: body.updated_at
      }
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().settings).toMatchObject({
      avoid_days: 7,
      kcal_target: 2200,
      adult_equivalent_factor: 1.5,
      memory_enabled: true,
      timezone: "Asia/Tokyo"
    });
    expect(onSettingsUpdated).toHaveBeenCalledWith("Asia/Tokyo");

    const reread = await app.inject({ method: "GET", url: "/api/settings", headers: { cookie } });
    expect(reread.json().settings.avoid_days).toBe(7);
  });

  it("updates the current member avatar and rejects unknown styles", async () => {
    const bad = await app.inject({
      method: "PUT",
      url: "/api/members/me",
      headers: { cookie },
      payload: { avatar_style: "not-a-style", avatar_seed: "seed-1" }
    });
    expect(bad.statusCode).toBe(400);

    const ok = await app.inject({
      method: "PUT",
      url: "/api/members/me",
      headers: { cookie },
      payload: { avatar_style: "bottts", avatar_seed: "seed-1" }
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ avatar_style: "bottts", avatar_seed: "seed-1" });

    const settings = await app.inject({ method: "GET", url: "/api/settings", headers: { cookie } });
    const me = settings.json().members.find((m: { id: string }) => m.id === ok.json().id);
    expect(me?.avatar_style).toBe("bottts");
  });

  it("creates recipes with resolved ingredients and lists them with filters and pagination", async () => {
    const create = async (payload: Record<string, unknown>) => {
      const res = await app.inject({
        method: "POST",
        url: "/api/recipes",
        headers: { cookie },
        payload
      });
      expect(res.statusCode).toBe(201);
      return res.json();
    };

    const pork = await create({
      name: "青椒肉丝",
      dish_role: "meat",
      cook_minutes: 15,
      servings: 2,
      tags: ["下饭"],
      payload: { steps: [{ step_no: 1, instruction: "滑炒肉丝" }] },
      ingredients: [
        { raw_name: "瘦肉", raw_amount_text: "250g", raw_unit: "g", grams: 250 }
      ]
    });
    expect(pork.nutrition.complete).toBe(true);
    expect(pork.read_only).toBe(false);

    const soup = await create({
      name: "紫菜蛋花汤",
      dish_role: "soup",
      cook_minutes: 8,
      servings: 2,
      payload: { steps: [{ step_no: 1, instruction: "煮沸" }] },
      ingredients: [
        { raw_name: "鸡蛋", raw_amount_text: "1个", raw_unit: "个", grams: 50 }
      ]
    });

    const unfavorite = await create({
      name: "凉拌黄瓜",
      dish_role: "cold_dish",
      cook_minutes: 5,
      servings: 2,
      payload: { steps: [{ step_no: 1, instruction: "拍碎拌匀" }] },
      ingredients: [
        { raw_name: "黄瓜", raw_amount_text: "1根", raw_unit: "根", grams: 180 }
      ]
    });

    const fav = await app.inject({
      method: "PATCH",
      url: `/api/recipes/${pork.id}/favorite`,
      headers: { cookie },
      payload: { favorite: true }
    });
    expect(fav.statusCode).toBe(200);
    expect(fav.json()).toMatchObject({ id: pork.id, favorite: true });

    const missing = await app.inject({
      method: "POST",
      url: "/api/recipes",
      headers: { cookie },
      payload: { name: "无步骤菜", dish_role: "meat", servings: 2, payload: { steps: [] } }
    });
    expect(missing.statusCode).toBe(400);

    const all = await app.inject({
      method: "GET",
      url: "/api/recipes?limit=2",
      headers: { cookie }
    });
    expect(all.statusCode).toBe(200);
    expect(all.json().items).toHaveLength(2);
    expect(all.json().next_cursor).toBeTruthy();

    const page2 = await app.inject({
      method: "GET",
      url: `/api/recipes?limit=2&cursor=${encodeURIComponent(all.json().next_cursor)}`,
      headers: { cookie }
    });
    expect(page2.statusCode).toBe(200);
    const seenIds = [...all.json().items, ...page2.json().items].map((r: { id: string }) => r.id);
    expect(new Set(seenIds).size).toBe(seenIds.length);

    const favOnly = await app.inject({
      method: "GET",
      url: "/api/recipes?favorite=true",
      headers: { cookie }
    });
    expect(favOnly.json().items.map((r: { id: string }) => r.id)).toEqual([pork.id]);
    expect(favOnly.json().items[0].read_only).toBe(false);

    const soupOnly = await app.inject({
      method: "GET",
      url: "/api/recipes?dish_role=soup",
      headers: { cookie }
    });
    expect(soupOnly.json().items.map((r: { id: string }) => r.id)).toEqual([soup.id]);

    const quick = await app.inject({
      method: "GET",
      url: "/api/recipes?max_cook_minutes=10",
      headers: { cookie }
    });
    expect(quick.json().items.map((r: { id: string }) => r.id)).toContain(unfavorite.id);
    expect(quick.json().items.map((r: { id: string }) => r.id)).not.toContain(pork.id);

    const detail = await app.inject({
      method: "GET",
      url: `/api/recipes/${pork.id}`,
      headers: { cookie }
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json().nutrition.complete).toBe(true);
    expect(detail.json().ingredients[0].food_id).toBe("food_pork_lean");

    const notFound = await app.inject({
      method: "GET",
      url: "/api/recipes/nonexistent",
      headers: { cookie }
    });
    expect(notFound.statusCode).toBe(404);
  });

  it("marks protected recipes as read-only in search and detail", async () => {
    const now = new Date().toISOString();
    runtime.db.insert(recipes).values({
      id: "seed-dish",
      name: "Seed dish",
      dishRole: "dessert",
      payload: JSON.stringify({ steps: [{ step_no: 1, instruction: "Mix" }] }),
      seedKey: "dessert",
      createdAt: now,
      updatedAt: now
    }).run();

    const headers = { cookie };
    const list = await app.inject({ method: "GET", url: "/api/recipes?dish_role=dessert", headers });
    expect(list.json().items).toMatchObject([{ id: "seed-dish", read_only: true }]);
    const url = "/api/recipes/seed-dish";
    const detail = await app.inject({ method: "GET", url, headers });
    expect(detail.json().read_only).toBe(true);
    const deletion = await app.inject({ method: "DELETE", url, headers });
    expect(deletion.json().code).toBe("SEED_RECIPE_PROTECTED");
  });
});
