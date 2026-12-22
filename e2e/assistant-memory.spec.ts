import { expect, test } from "@playwright/test";
import { createRecipeViaUi, signUpAndCreateFamily, uniqueSuffix } from "./helpers.js";

test.describe("assistant 饭搭子", () => {
  test("saves a confirmed memory proposal and applies a menu proposal", async ({ page }) => {
    test.setTimeout(90_000);
    const tag = uniqueSuffix();
    await signUpAndCreateFamily(page, `饭搭子家${tag}`);
    await createRecipeViaUi(page, `清蒸鲈鱼${tag}`, ["鱼 400g"], ["蒸八分钟出锅"]);

    await page.goto("/assistant");
    await expect(page.getByText("服务正常")).toBeVisible();

    await page.getByPlaceholder("跟饭搭子聊聊今天吃什么...").fill("记住，我们家人不吃香菜");
    await page.getByRole("button", { name: "发送" }).click();
    await expect(page.getByText("好的，已记下家里的忌口偏好。")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("偏好记忆提案：家里不吃香菜")).toBeVisible();
    await expect(page.getByText("原话依据：「不吃香菜」")).toBeVisible();
    await page.getByRole("button", { name: "确认记住" }).click();
    await expect(page.getByText("已保存偏好记忆。")).toBeVisible();
    await expect(page.getByText("家里不吃香菜").first()).toBeVisible();

    await page.getByPlaceholder("跟饭搭子聊聊今天吃什么...").fill("今晚想吃点清淡的鱼");
    await page.getByRole("button", { name: "发送" }).click();
    await expect(page.getByText("菜单提案（")).toBeVisible({ timeout: 20_000 });
    await page.getByRole("button", { name: "确认应用到菜单" }).click();
    await expect(page.getByText("已将饭搭子的菜单提案应用到当日菜单。")).toBeVisible({ timeout: 15_000 });

    const today = new Date().toISOString().slice(0, 10);
    await page.goto(`/menu/${today}`);
    await expect(
      page.locator("div.card.card-border", { hasText: "晚餐" }).getByRole("link").first()
    ).toBeVisible();
  });

  test("toggles and deletes confirmed memories", async ({ page }) => {
    const tag = uniqueSuffix();
    await signUpAndCreateFamily(page, `记忆家${tag}`);
    await page.goto("/assistant");

    await page.getByPlaceholder("跟饭搭子聊聊今天吃什么...").fill("记住，我们家人不吃香菜");
    await page.getByRole("button", { name: "发送" }).click();
    await page.getByRole("button", { name: "确认记住" }).click();
    await expect(page.getByText("家里不吃香菜").first()).toBeVisible({ timeout: 15_000 });

    await page.getByRole("button", { name: "停用" }).click();
    await expect(page.locator("p.line-through", { hasText: "家里不吃香菜" })).toBeVisible();
    await page.getByRole("button", { name: "启用" }).click();
    await expect(page.locator("p.font-medium", { hasText: "家里不吃香菜" })).toBeVisible();

    await page.getByRole("button", { name: "删除", exact: true }).click();
    await expect(page.getByText("暂无已保存的记忆。")).toBeVisible({ timeout: 15_000 });
  });
});
