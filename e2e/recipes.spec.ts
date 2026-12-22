import { expect, test } from "@playwright/test";
import { createRecipeViaUi, signUpAndCreateFamily, uniqueSuffix } from "./helpers.js";

test.describe("recipe library", () => {
  test("manual creation, hybrid CJK search, favorite filter, edit, and delete", async ({ page }) => {
    test.setTimeout(60_000);
    const tag = uniqueSuffix();
    const tofuName = `家常麻婆豆腐${tag}`;
    const porkName = `青椒肉丝${tag}`;
    await signUpAndCreateFamily(page, `菜谱家${tag}`);

    await createRecipeViaUi(page, tofuName, ["豆腐 300g", "豆瓣酱 1勺"], ["豆腐切块焯水", "下豆瓣酱炒出红油"]);
    await createRecipeViaUi(page, porkName, ["瘦肉 250g"], ["滑炒肉丝出锅"]);

    await page.locator("input[type='search']").fill("豆腐");
    await expect(page.getByText(tofuName)).toBeVisible();

    await page.locator("input[type='search']").fill(`${tag}不存在菜`);
    await expect(page.getByText("没有匹配的菜谱。")).toBeVisible();

    await page.locator("input[type='search']").fill(tofuName);
    await page.getByText(tofuName).first().click();
    await expect(page.getByText("营养估算")).toBeVisible();
    await expect(page.getByText("食材清单")).toBeVisible();

    await page.getByRole("button", { name: "☆ 收藏" }).click();
    await expect(page.getByRole("button", { name: "★ 已收藏" })).toBeVisible();

    await page.goto("/recipes");
    await page.locator("input[type='search']").fill("");
    await page.locator("label.btn", { hasText: "仅看收藏" }).click();
    await expect(page.getByText(tofuName)).toBeVisible();
    await expect(page.getByText(porkName)).toHaveCount(0);

    await page.getByText(tofuName).first().click();
    await page.getByRole("button", { name: "编辑", exact: true }).click();
    await expect(page.getByText("编辑菜谱")).toBeVisible();
    await page.locator("fieldset", { hasText: "菜名" }).first().locator("input").fill(`${tofuName}改良`);
    await page.getByRole("button", { name: "保存修改" }).click();
    await expect(page.getByText(`${tofuName}改良`).first()).toBeVisible();

    await page.getByRole("button", { name: "删除", exact: true }).first().click();
    await page.getByRole("button", { name: "删除", exact: true }).last().click();
    await page.goto("/recipes");
    await page.locator("input[type='search']").fill(`${tofuName}改良`);
    await expect(page.getByText("没有匹配的菜谱。")).toBeVisible();
  });

  test("auto loads next page when scrolling to the end", async ({ page }) => {
    const tag = uniqueSuffix();
    await signUpAndCreateFamily(page, `分页家${tag}`);

    const page1Items = Array.from({ length: 18 }, (_, i) => ({
      id: `p1-${i}`,
      name: `第一页菜谱-${i}`,
      description: "",
      dish_role: "mixed",
      cook_minutes: 15,
      servings: 2,
      favorite: false,
      cover_thumb: null
    }));

    const page2Items = [
      {
        id: "p2-0",
        name: `第二页自动加载-${tag}`,
        description: "",
        dish_role: "meat",
        cook_minutes: 20,
        servings: 2,
        favorite: false,
        cover_thumb: null
      }
    ];

    let page2Requested = false;
    await page.route("**/api/recipes*", async (route) => {
      if (route.request().method() !== "GET") {
        await route.continue();
        return;
      }
      const url = new URL(route.request().url());
      if (url.searchParams.get("cursor") === "page-2") {
        page2Requested = true;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ items: page2Items, next_cursor: null })
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ items: page1Items, next_cursor: "page-2" })
      });
    });

    await page.goto("/recipes");
    await expect(page.getByText("第一页菜谱-0")).toBeVisible();
    expect(page2Requested).toBe(false);

    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect(page.getByText(`第二页自动加载-${tag}`)).toBeVisible();
    await expect(page.getByText("已显示全部 19 道菜谱")).toBeVisible();
    expect(page2Requested).toBe(true);
  });
});
