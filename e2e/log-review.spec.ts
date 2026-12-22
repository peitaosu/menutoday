import { expect, test } from "@playwright/test";
import { createRecipeViaUi, signUpAndCreateFamily, uniqueSuffix } from "./helpers.js";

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
    await page.locator("select").first().selectOption("dinner");
    await page.locator("select").nth(1).selectOption({ label: dishName });
    await expect(page.getByPlaceholder("例如：西红柿炒鸡蛋 或 外卖麻辣烫")).toHaveValue(dishName);
    await page.locator("label.fieldset", { hasText: "评分" }).locator("input").fill("5");
    await page.getByRole("button", { name: "保存记录" }).click();

    const entry = recentEntry(page, dishName);
    await expect(entry).toBeVisible();
    await expect(entry.getByText(/kcal/)).toBeVisible();
    await expect(entry.getByText("★ 5")).toBeVisible();

    await page.goto("/review");
    await expect(page.getByRole("heading", { name: "饮食回顾" })).toBeVisible();
    await expect(page.getByText("不重样菜品")).toBeVisible();
    await expect(page.getByText("膳食宝塔 2022 达标情况")).toBeVisible();
    await expect(page.getByText("常吃菜品 Top 10")).toBeVisible();
    await expect(page.getByText(dishName).first()).toBeVisible();
  });

  test("supports a name-only takeaway log without a recipe", async ({ page }) => {
    const tag = uniqueSuffix();
    await signUpAndCreateFamily(page, `外卖家${tag}`);

    await page.goto("/log");
    await page.locator("select").first().selectOption("lunch");
    await page.getByPlaceholder("例如：西红柿炒鸡蛋 或 外卖麻辣烫").fill(`外卖麻辣烫${tag}`);
    await page.getByRole("button", { name: "保存记录" }).click();

    const entry = recentEntry(page, `外卖麻辣烫${tag}`);
    await expect(entry).toBeVisible();
    await expect(entry.getByText("热量未记录")).toBeVisible();
  });

  test("deletes a log entry", async ({ page }) => {
    const tag = uniqueSuffix();
    await signUpAndCreateFamily(page, `删除家${tag}`);

    await page.goto("/log");
    await page.getByPlaceholder("例如：西红柿炒鸡蛋 或 外卖麻辣烫").fill(`临时菜${tag}`);
    await page.getByRole("button", { name: "保存记录" }).click();
    const entry = recentEntry(page, `临时菜${tag}`);
    await expect(entry).toBeVisible();
    await entry.getByRole("button", { name: "删除" }).click();
    await expect(page.getByText("暂无饮食记录。")).toBeVisible({ timeout: 10_000 });
  });
});
