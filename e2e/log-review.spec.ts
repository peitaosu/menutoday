import { expect, test } from "@playwright/test";
import { checkBounds, createRecipeViaUi, signUpAndCreateFamily, uniqueSuffix } from "./helpers.js";

function recentEntry(page: import("@playwright/test").Page, name: string) {
  return page.locator("section", { hasText: "最近记录" }).locator("div.card", { hasText: name });
}

test.describe("meal logging and review", () => {
  test("logs a linked dish with rating, lists it, and surfaces it in the review dashboard", async ({ page }) => {
    test.setTimeout(60_000);
    const tag = uniqueSuffix();
    const dishName = `青椒肉丝${tag}`;
    await signUpAndCreateFamily(page, `记录家${tag}`);
    await createRecipeViaUi(page, dishName, ["瘦肉 250g"], ["滑炒肉丝出锅"]);

    await page.goto("/log");
    const name = page.getByLabel("搜索菜谱或直接输入菜名");
    const rating = page.getByRole("combobox", { name: "评分" });
    const servings = page.getByLabel("食用份数");
    await page.getByLabel("餐次").selectOption("dinner");
    await name.fill(dishName);
    await page.getByRole("group", { name: "匹配的菜谱" }).getByRole("button", { name: dishName }).click();
    await expect(name).toHaveValue(dishName);
    await expect(rating).toHaveValue("");
    await rating.selectOption("5");
    await servings.fill("1.5");
    await page.getByLabel("备注").fill("少盐");
    await page.getByRole("button", { name: "保存记录" }).click();

    const entry = recentEntry(page, dishName);
    await expect(entry).toBeVisible();
    await expect(entry.getByText(/kcal/)).toBeVisible();
    await expect(entry.getByText("★ 5")).toBeVisible();
    await expect(entry.getByText(/^成员/)).toBeVisible();
    await expect(entry.getByText("1.5 份")).toBeVisible();
    await expect(entry.getByText("少盐")).toBeVisible();
    await expect(name).toHaveValue("");
    await expect(rating).toHaveValue("");
    await expect(servings).toHaveValue("1");
    await expect(page.getByLabel("备注")).toHaveValue("");
    await page.setViewportSize({ width: 320, height: 568 });
    await checkBounds(page, "saved log entry");

    await page.goto("/review");
    await expect(page.getByRole("heading", { name: "饮食回顾" })).toBeVisible();
    await expect(page.getByText("1 / 14", { exact: true })).toBeVisible();
    await expect(page.getByText("数据不足以判断是否达标")).toBeVisible();
    await expect(page.getByText("偏低", { exact: true })).toHaveCount(0);
    const daily = page.locator("section", { hasText: "每日营养" });
    await expect(daily.getByRole("listitem")).toHaveCount(1);
    await expect(daily.getByText(/\d+ kcal/)).toBeVisible();
    await expect(daily.getByText("蛋白质")).toBeVisible();
    await checkBounds(page, "daily nutrition");
    await expect(daily.getByText("碳水")).toBeVisible();
    await expect(daily.getByText("脂肪")).toBeVisible();
    await expect(page.getByText("不重样菜品")).toBeVisible();
    await expect(page.getByText("膳食宝塔 2022 达标情况")).toBeVisible();
    await expect(page.getByText("常吃菜品 Top 10")).toBeVisible();
    await expect(page.getByText(dishName).first()).toBeVisible();
    await page.getByRole("button", { name: "近 7 天" }).click();
    await expect(page.getByText("1 / 7", { exact: true })).toBeVisible();
    await page.getByRole("link", { name: "记一笔" }).click();
    await expect(page.getByRole("heading", { name: "饮食记录" })).toBeVisible();
  });

  test("uses the selected day's menu and unlinks a renamed recent dish", async ({ page }) => {
    const tag = uniqueSuffix();
    const dishName = `鸡蛋羹${tag}`;
    const date = "2025-03-01";
    await signUpAndCreateFamily(page, `菜单家${tag}`);
    const recipe = await page.request.post("/api/recipes", {
      data: {
        name: dishName,
        dish_role: "mixed",
        ingredients: [{ raw_name: "鸡蛋", grams: 100 }],
        payload: { steps: [{ step_no: 1, instruction: "蒸熟" }] }
      }
    });
    expect(recipe.ok()).toBe(true);
    const { id } = await recipe.json();
    const menu = await page.request.put(`/api/menu/${date}`, {
      data: { slots: { breakfast: [{ recipe_id: id }] } }
    });
    expect(menu.ok()).toBe(true);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/log");
    const planned = page.getByRole("group", { name: "当天菜单" });
    const name = page.getByLabel("搜索菜谱或直接输入菜名");
    await page.getByLabel("日期").fill(date);
    await planned.getByRole("button", { name: dishName }).click();
    await expect(name).toHaveValue(dishName);
    await expect(page.getByLabel("餐次")).toHaveValue("breakfast");
    await page.getByRole("button", { name: "保存记录" }).click();
    const entry = recentEntry(page, dishName);
    await expect(entry.getByText(date)).toBeVisible();
    await expect(entry.getByText("早餐")).toBeVisible();
    const logs = await page.request.get("/api/logs");
    expect((await logs.json()).items[0]).toMatchObject({ recipe_id: id, rating: null });
    await page.getByLabel("日期").fill("2025-03-02");
    await expect(planned).toHaveCount(0);
    await page.getByRole("group", { name: "最近吃过" }).getByRole("button", { name: dishName }).click();
    await expect(name).toHaveValue(dishName);
    await expect(page.getByRole("button", { name: "取消关联" })).toBeVisible();
    await name.fill(`外卖鸡汤${tag}`);
    await expect(page.getByRole("button", { name: "取消关联" })).toHaveCount(0);
    await page.getByRole("button", { name: "保存记录" }).click();
    await expect(recentEntry(page, `外卖鸡汤${tag}`).getByText("热量未记录")).toBeVisible();
    const updated = await page.request.get("/api/logs");
    expect((await updated.json()).items[0]).toMatchObject({ recipe_id: null, rating: null, servings_eaten: 1 });
  });

  test("keeps the search term when loading another page of recipes", async ({ page }) => {
    await signUpAndCreateFamily(page, `Search ${uniqueSuffix()}`);
    await page.route("**/api/recipes?*", async (route) => {
      const params = new URL(route.request().url()).searchParams;
      if (params.get("q") !== "豆腐") return route.continue();
      const next = params.get("cursor") === "next";
      await route.fulfill({
        json: {
          items: [next ? { id: "second", name: "家常豆腐" } : { id: "first", name: "麻婆豆腐" }],
          next_cursor: next ? null : "next"
        }
      });
    });
    await page.goto("/log");
    const name = page.getByLabel("搜索菜谱或直接输入菜名");
    await name.fill("豆腐");
    const matches = page.getByRole("group", { name: "匹配的菜谱" });
    await expect(matches.getByText("麻婆豆腐")).toBeVisible();
    await matches.getByRole("button", { name: "加载更多" }).click();
    await matches.getByRole("button", { name: "家常豆腐" }).click();
    await expect(name).toHaveValue("家常豆腐");
    await page.getByRole("button", { name: "取消关联" }).click();
    await expect(name).toHaveValue("家常豆腐");
    await expect(page.getByRole("button", { name: "取消关联" })).toHaveCount(0);
  });

  test("supports a name-only takeaway log without a recipe", async ({ page }) => {
    const tag = uniqueSuffix();
    await signUpAndCreateFamily(page, `外卖家${tag}`);

    await page.goto("/log");
    await page.getByLabel("餐次").selectOption("lunch");
    await page.getByPlaceholder("例如：西红柿炒鸡蛋 或 外卖麻辣烫").fill(`外卖麻辣烫${tag}`);
    await page.getByRole("button", { name: "保存记录" }).click();

    const entry = recentEntry(page, `外卖麻辣烫${tag}`);
    await expect(entry).toBeVisible();
    await expect(entry.getByText("热量未记录")).toBeVisible();
    await expect(entry.getByText(/★/)).toHaveCount(0);
    await page.goto("/review");
    await expect(page.getByText("1 条记录缺少营养数据")).toBeVisible();
    await expect(page.getByText("—", { exact: true })).toHaveCount(5);
  });

  test("shows a failed save and keeps the draft for retry", async ({ page }) => {
    const tag = uniqueSuffix();
    const dishName = `Takeaway ${tag}`;
    await signUpAndCreateFamily(page, `Retry ${tag}`);
    await page.route("**/api/logs", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      await route.fulfill({
        status: 409,
        json: { code: "IDEMPOTENCY_CONFLICT", message: "Conflicting log request" }
      });
    });

    await page.goto("/log");
    const name = page.getByPlaceholder("例如：西红柿炒鸡蛋 或 外卖麻辣烫");
    const date = page.locator('input[type="date"]');
    await date.fill("2025-03-01");
    await name.fill(dishName);
    await page.getByRole("button", { name: "保存记录" }).click();

    await expect(page.getByRole("main").getByRole("alert")).toHaveText("Conflicting log request");
    await expect(name).toHaveValue(dishName);
    await expect(date).toHaveValue("2025-03-01");
    await expect(page.getByText("暂无饮食记录。")).toBeVisible();
  });

  test("keeps the draft and reloads the latest entry after an edit conflict", async ({ page }) => {
    const tag = uniqueSuffix();
    const name = `汤面${tag}`;
    await signUpAndCreateFamily(page, `Conflict ${tag}`);
    const response = await page.request.post("/api/logs", {
      data: { request_id: tag, date: "2025-03-01", meal: "lunch", items: [{ name }] }
    });
    expect(response.ok()).toBe(true);
    const [log] = (await response.json()).items;
    await page.goto("/log");
    const draft = page.getByLabel("搜索菜谱或直接输入菜名");
    await draft.fill("饺子");
    const edit = recentEntry(page, name).getByRole("button", { name: `编辑记录：${name}` });
    await edit.click();
    const note = page.getByLabel("备注");
    await note.fill("本次修改");
    const concurrent = await page.request.put(`/api/logs/${log.id}`, {
      data: { updated_at: log.updated_at, note: "其他成员的修改" }
    });
    expect(concurrent.ok()).toBe(true);
    await page.getByRole("button", { name: "保存修改" }).click();
    await expect(page.getByRole("main").getByRole("alert")).toContainText("其他成员已修改");
    await expect(note).toHaveValue("本次修改");
    await page.getByRole("button", { name: "取消", exact: true }).click();
    await expect(draft).toHaveValue("饺子");
    await edit.click();
    await expect(note).toHaveValue("其他成员的修改");
  });

  test("refreshes review after creating, correcting and confirming deletion of an entry", async ({ page }) => {
    const tag = uniqueSuffix();
    const dishName = `临时菜${tag}`;
    await signUpAndCreateFamily(page, `删除家${tag}`);
    const logLink = page.getByRole("link", { name: "记录", exact: true });
    const reviewLink = page.getByRole("link", { name: "回顾", exact: true });

    await page.goto("/review");
    await expect(page.getByText("暂无记录。")).toBeVisible();
    await logLink.click();
    await page.getByPlaceholder("例如：西红柿炒鸡蛋 或 外卖麻辣烫").fill(dishName);
    await page.getByRole("button", { name: "保存记录" }).click();
    const entry = recentEntry(page, dishName);
    await expect(entry).toBeVisible();

    await reviewLink.click();
    const reviewDish = page.getByRole("listitem").filter({ hasText: dishName });
    await expect(reviewDish).toBeVisible();
    await logLink.click();
    await entry.getByRole("button", { name: `编辑记录：${dishName}` }).click();
    await page.getByLabel("餐次").selectOption("snack");
    await page.getByLabel("食用份数").fill("2");
    const rating = page.getByRole("combobox", { name: "评分" });
    await rating.selectOption("3");
    await page.getByLabel("备注").fill("饭后散步");
    await page.getByRole("button", { name: "保存修改" }).click();
    await expect(entry.getByText("2 份")).toBeVisible();
    await expect(entry.getByText("★ 3")).toBeVisible();
    await expect(entry.getByText("加餐")).toBeVisible();
    await expect(entry.getByText("饭后散步")).toBeVisible();
    await reviewLink.click();
    await expect(reviewDish).toContainText("★ 3");
    await logLink.click();
    await entry.getByRole("button", { name: `编辑记录：${dishName}` }).click();
    await expect(rating).toHaveValue("3");
    await rating.selectOption("");
    await page.getByLabel("备注").clear();
    await page.getByRole("button", { name: "保存修改" }).click();
    await expect(entry.getByText(/★/)).toHaveCount(0);
    await expect(entry.getByText("饭后散步")).toHaveCount(0);
    const remove = entry.getByRole("button", { name: `删除记录：${dishName}` });
    await remove.click();
    await expect(page.getByRole("heading", { name: `删除「${dishName}」的记录？` })).toBeVisible();
    await page.getByRole("button", { name: "取消", exact: true }).click();
    await expect(entry).toBeVisible();
    await remove.click();
    await page.getByRole("button", { name: "删除", exact: true }).click();
    await expect(page.getByText("暂无饮食记录。")).toBeVisible({ timeout: 10_000 });
    await reviewLink.click();
    await expect(page.getByText("暂无记录。")).toBeVisible();
  });
});
