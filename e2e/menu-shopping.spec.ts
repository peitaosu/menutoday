import { expect, test } from "@playwright/test";
import { createRecipeViaUi, signUpAndCreateFamily, uniqueSuffix } from "./helpers.js";

function futureDate(): string {
  return new Date(Date.now() + (2 + Math.floor(Math.random() * 90)) * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

test.describe("menu generation, swap, scale, shopping, and discard", () => {
  test("generate with AI, swap a dish, scale servings, check off shopping, pin, share and discard", async ({ page }) => {
    test.setTimeout(90_000);
    const tag = uniqueSuffix();
    const date = futureDate();
    await signUpAndCreateFamily(page, `菜单家${tag}`);

    await createRecipeViaUi(page, `鱼香肉丝${tag}`, ["瘦肉 200g", "木耳 50g"], ["肉丝上浆滑炒"]);
    await createRecipeViaUi(page, `蒜蓉西兰花${tag}`, ["西兰花 300g"], ["焯水后蒜蓉快炒"]);
    await createRecipeViaUi(page, `番茄蛋汤${tag}`, ["番茄 200g", "鸡蛋 2个"], ["煮汤调味"]);
    await createRecipeViaUi(page, `清炒土豆丝${tag}`, ["土豆 300g"], ["切丝快炒"]);

    await page.goto(`/menu/${date}`);
    const dinnerCard = page.locator("div.card.card-border", { hasText: "晚餐" }).first();
    await page.getByRole("button", { name: "生成菜单" }).click();
    await page.getByRole("button", { name: "智能", exact: true }).click();
    await expect(page.getByRole("button", { name: "固定菜单" })).toBeVisible({ timeout: 20_000 });
    await expect(dinnerCard.getByRole("link").first()).toBeVisible();

    const dishBefore = await dinnerCard.getByRole("link").first().innerText();
    await dinnerCard.getByRole("button", { name: "换一道" }).first().click();
    await expect(dinnerCard.getByRole("link").first()).not.toHaveText(dishBefore, { timeout: 20_000 });

    await page.getByRole("button", { name: "2x", exact: true }).click();
    await expect(
      page.locator("section", { hasText: "份量倍率" }).getByRole("button", { name: "2x" })
    ).toHaveClass(/btn-primary/);

    await expect(page.getByText("采买清单")).toBeVisible();
    const firstItem = page.locator("section", { hasText: "采买清单" }).locator("li").first();
    await expect(firstItem).toBeVisible();
    const checkbox = firstItem.locator("input[type='checkbox']");
    const before = await checkbox.isChecked();
    await checkbox.click();
    await expect(checkbox).toBeChecked({ checked: !before });
    await page.reload();
    const reloadedItem = page.locator("section", { hasText: "采买清单" }).locator("li").first();
    await expect(reloadedItem.locator("input[type='checkbox']")).toBeChecked(
      { checked: !before },
      { timeout: 10_000 }
    );

    await page.getByRole("button", { name: "固定菜单" }).click();
    await expect(page.getByText("已固定")).toBeVisible();

    await page.getByRole("button", { name: "分享菜单" }).click();
    await expect(page.getByText("公开只读链接：")).toBeVisible();
    await page.getByRole("button", { name: "撤销分享" }).click();
    await expect(page.getByText("公开只读链接：")).toHaveCount(0);

    await page.getByRole("button", { name: "丢弃菜单" }).click();
    await page.getByRole("button", { name: "丢弃", exact: true }).click();
    await expect(page.locator("div.card.card-border", { hasText: "晚餐" })).toHaveCount(0, { timeout: 10_000 });
  });
});
