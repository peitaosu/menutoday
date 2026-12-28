import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { z } from "zod";
import type { MealLog, MealLogItemInputSchema, RecipeDetail, ReviewResponse } from "@menu-today/domain";
import { buildApp } from "./app.js";
import { seedNutritionReference } from "../../../scripts/build-nutrition-reference.js";

const date = "2026-12-20";
const recipe = {
  name: "Spinach and tomatoes",
  dish_role: "vegetable",
  servings: 4,
  payload: { steps: [{ step_no: 1, instruction: "Mix" }] },
  ingredients: [
    { food_id: "food_spinach", raw_name: "Spinach", grams: 200 },
    { food_id: "food_tomato", raw_name: "Tomato", grams: 120 }
  ]
};

describe("meal log review snapshots", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let runtime: Awaited<ReturnType<typeof buildApp>>["runtime"];
  let photosDir: string;
  let headers: { cookie: string };
  let dish: RecipeDetail;
  let log: MealLog;

  async function logMeal(meal: MealLog["meal"], items: z.input<typeof MealLogItemInputSchema>[]): Promise<MealLog> {
    const response = await app.inject({
      method: "POST",
      url: "/api/logs",
      headers,
      payload: { request_id: meal, date, meal, items }
    });
    expect(response.statusCode).toBe(200);
    return response.json().items[0];
  }

  beforeEach(async () => {
    photosDir = await fs.mkdtemp(path.join(os.tmpdir(), "menu-review-"));
    ({ app, runtime } = await buildApp({ dbPath: ":memory:", photosDir }));
    seedNutritionReference(runtime.db);
    const signup = await app.inject({
      method: "POST",
      url: "/api/auth/sign-up/email",
      payload: { name: "Tester", email: "tester@example.com", password: randomUUID() }
    });
    headers = { cookie: signup.cookies.map(({ name, value }) => `${name}=${value}`).join("; ") };
    const family = await app.inject({ method: "POST", url: "/api/families", headers, payload: { name: "Home" } });
    expect(family.statusCode).toBe(201);
    const created = await app.inject({ method: "POST", url: "/api/recipes", headers, payload: recipe });
    expect(created.statusCode).toBe(201);
    dish = created.json();
    log = await logMeal("lunch", [{ name: dish.name, recipe_id: dish.id, servings_eaten: 1.5 }]);
  });

  afterEach(async () => {
    await app.close();
    await fs.rm(photosDir, { recursive: true, force: true });
  });

  async function review(): Promise<ReviewResponse> {
    const response = await app.inject({ method: "GET", url: `/api/review?days=1&end_date=${date}`, headers });
    expect(response.statusCode).toBe(200);
    return response.json();
  }

  it("keeps logged roles and gram totals through recipe edits, deletion and serving edits", async () => {
    expect(log.nutrition_snapshot).toMatchObject({ dish_role: "vegetable", pagoda_grams: { dark_vegetable: 120 } });
    const original = await review();
    expect(original.dish_role_counts.vegetable).toBe(1);
    expect(original.pagoda_coverage).toContainEqual(expect.objectContaining({ pagoda_group: "vegetable", avg_daily_g: 120 }));
    expect(original.missing_pagoda_logs_count).toBe(0);
    expect(original.missing_dish_role_logs_count).toBe(0);

    const edited = await app.inject({
      method: "PUT",
      url: `/api/recipes/${dish.id}`,
      headers,
      payload: {
        ...recipe,
        updated_at: dish.updated_at,
        dish_role: "staple",
        servings: 2,
        ingredients: [{ food_id: "food_potato", raw_name: "Potato", grams: 400 }]
      }
    });
    expect(edited.statusCode).toBe(200);
    expect(await review()).toEqual(original);

    const deleted = await app.inject({ method: "DELETE", url: `/api/recipes/${dish.id}`, headers });
    expect(deleted.statusCode).toBe(204);
    const afterDelete = await review();
    expect(afterDelete.top_dishes[0]?.recipe_id).toBeNull();
    expect(afterDelete.dish_role_counts).toEqual(original.dish_role_counts);
    expect(afterDelete.pagoda_coverage).toEqual(original.pagoda_coverage);

    const scaled = await app.inject({
      method: "PUT",
      url: `/api/logs/${log.id}`,
      headers,
      payload: { updated_at: log.updated_at, servings_eaten: 3 }
    });
    expect(scaled.statusCode).toBe(200);
    expect(scaled.json().nutrition_snapshot.pagoda_grams).toEqual({ dark_vegetable: 240 });
    const updated = await review();
    expect(updated.dish_role_counts).toEqual(original.dish_role_counts);
    expect(updated.pagoda_coverage).toContainEqual(expect.objectContaining({ pagoda_group: "vegetable", avg_daily_g: 240 }));
  });

  it("counts a known role independently of unavailable quantities", async () => {
    const soup = await app.inject({
      method: "POST",
      url: "/api/recipes",
      headers,
      payload: { ...recipe, name: "Soup", dish_role: "soup", ingredients: [] }
    });
    expect(soup.statusCode).toBe(201);
    await logMeal("dinner", [{ name: "Soup", recipe_id: soup.json().id }]);
    const result = await review();
    expect(result.dish_role_counts.soup).toBe(1);
    expect(result.missing_dish_role_logs_count).toBe(0);
    expect(result.missing_pagoda_logs_count).toBe(1);
    expect(result.pagoda_coverage).toContainEqual(expect.objectContaining({ pagoda_group: "vegetable", avg_daily_g: 120 }));
  });

  it("keeps legacy energy without substituting the live recipe for missing history", async () => {
    runtime.sqlite.prepare(`
      UPDATE meal_logs SET nutrition_snapshot = json_remove(nutrition_snapshot, '$.dish_role', '$.pagoda_grams')
      WHERE id = ?
    `).run(log.id);
    const scaled = await app.inject({
      method: "PUT",
      url: `/api/logs/${log.id}`,
      headers,
      payload: { updated_at: log.updated_at, servings_eaten: 3 }
    });
    expect(scaled.statusCode).toBe(200);
    const snapshot = scaled.json().nutrition_snapshot;
    expect(snapshot).not.toHaveProperty("dish_role");
    expect(snapshot).not.toHaveProperty("pagoda_grams");
    expect(snapshot.kcal).toBeCloseTo(log.nutrition_snapshot!.kcal! * 2);
    const legacy = await review();
    expect(legacy.daily_totals[0]?.kcal).toBe(Math.round(snapshot.kcal));
    expect(legacy.uncosted_logs_count).toBe(0);
    expect(legacy.missing_dish_role_logs_count).toBe(1);
    expect(legacy.dish_role_counts.vegetable).toBe(0);
    expect(legacy.missing_pagoda_logs_count).toBe(1);
    expect(legacy.pagoda_coverage).toEqual([]);

    await logMeal("dinner", [{ name: dish.name, recipe_id: dish.id }, { name: "Takeout" }]);
    const mixed = await review();
    expect(mixed.uncosted_logs_count).toBe(1);
    expect(mixed.missing_dish_role_logs_count).toBe(2);
    expect(mixed.dish_role_counts.vegetable).toBe(1);
    expect(mixed.missing_pagoda_logs_count).toBe(2);
    expect(mixed.pagoda_coverage).toContainEqual(expect.objectContaining({ pagoda_group: "vegetable", avg_daily_g: 80 }));
  });
});
