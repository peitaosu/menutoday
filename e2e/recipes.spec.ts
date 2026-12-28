import { expect, test } from "@playwright/test";
import { createRecipeViaUi, signUpAndCreateFamily, uniqueSuffix } from "./helpers.js";

test.describe("recipe library", () => {
  test("manual creation, hybrid CJK search, favorite filter, edit, and delete", async ({ page }) => {
    test.setTimeout(60_000);
    const tag = uniqueSuffix();
    const tofuName = `家常麻婆豆腐${tag}`;
    const porkName = `青椒肉丝${tag}`;
    await signUpAndCreateFamily(page, `菜谱家${tag}`);

    const created = page.waitForResponse((res) => res.url().endsWith("/api/recipes") && res.request().method() === "POST");
    await createRecipeViaUi(page, tofuName, ["豆腐 300g", "豆瓣酱 1勺", "olive oil 1 tbsp", "盐 适量"], ["豆腐切块焯水", "下豆瓣酱炒出红油"]);
    const tofu = await (await created).json();
    expect(tofu.ingredients).toMatchObject([
      { raw_name: "豆腐", raw_amount_text: "300g", raw_unit: "g", grams: 300 },
      { raw_name: "豆瓣酱", raw_amount_text: "1勺", raw_unit: "勺", grams: null },
      { raw_name: "olive oil", raw_amount_text: "1 tbsp", raw_unit: "tbsp", grams: null },
      { raw_name: "盐", raw_amount_text: "适量", raw_unit: "", grams: null }
    ]);
    await createRecipeViaUi(page, porkName, ["瘦肉 250g"], ["滑炒肉丝出锅"]);

    const search = page.getByRole("searchbox", { name: "搜索菜名或食材" });
    const tofuLink = page.getByRole("link", { name: new RegExp(tofuName) });
    await search.fill("豆腐");
    await expect(tofuLink).toBeVisible();

    await search.fill(`${tag}不存在菜`);
    await expect(page.getByText("没有匹配的菜谱。")).toBeVisible();

    await search.fill(tofuName);
    await expect(tofuLink).toHaveAttribute("href", `/recipes/${tofu.id}?q=${encodeURIComponent(tofuName)}`);
    await tofuLink.click();
    await expect(page).toHaveURL((url) => url.pathname === `/recipes/${tofu.id}` && url.searchParams.get("q") === tofuName);
    await expect(page.getByText("营养估算")).toBeVisible();
    await expect(page.getByText("食材清单")).toBeVisible();

    await page.getByRole("button", { name: "☆ 收藏" }).click();
    await expect(page.getByRole("button", { name: "★ 已收藏" })).toBeVisible();

    await page.goto("/recipes");
    await search.fill("");
    await page.getByRole("checkbox", { name: "仅看收藏" }).click();
    await expect(page).toHaveURL(/\/recipes\?favorite=true$/);
    await expect(tofuLink).toBeVisible();
    await expect(page.getByText(porkName)).toHaveCount(0);

    await tofuLink.click();
    await expect(page).toHaveURL(`/recipes/${tofu.id}?favorite=true`);
    await page.getByRole("button", { name: "编辑", exact: true }).click();
    await expect(page.getByText("编辑菜谱")).toBeVisible();
    await page.getByRole("textbox", { name: "菜名", exact: true }).fill(`${tofuName}改良`);
    await page.getByRole("button", { name: "保存修改" }).click();
    await expect(page.getByRole("heading", { name: `${tofuName}改良` })).toBeVisible();
    await expect(page.getByText("1勺", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "删除", exact: true }).first().click();
    await page.getByRole("button", { name: "删除", exact: true }).last().click();
    await expect(page).toHaveURL("/recipes?favorite=true");
    await page.goto("/recipes");
    await page.locator("input[type='search']").fill(`${tofuName}改良`);
    await expect(page.getByText("没有匹配的菜谱。")).toBeVisible();
  });

  test("keeps a conflicting edit and stays on the recipe when deletion fails", async ({ page }) => {
    const tag = uniqueSuffix();
    const name = `Soup ${tag}`;
    await signUpAndCreateFamily(page, `Family ${tag}`);
    await createRecipeViaUi(page, name, ["Tomato 200g"], ["Simmer"]);
    await page.getByRole("link", { name: new RegExp(name) }).click();
    await expect(page).toHaveURL(/\/recipes\/[^/]+$/);
    await page.getByRole("button", { name: "编辑", exact: true }).click();
    const nameInput = page.getByRole("textbox", { name: "菜名", exact: true });
    await nameInput.fill(`${name} revised`);
    await page.route("**/api/recipes/*", (route) => {
      const method = route.request().method();
      if (method === "PUT") {
        return route.fulfill({ status: 409, json: { code: "VERSION_CONFLICT", message: "Concurrent edit" } });
      }
      if (method === "DELETE") {
        return route.fulfill({ status: 500, json: { code: "INTERNAL_ERROR", message: "Could not delete" } });
      }
      return route.continue();
    });

    await page.getByRole("button", { name: "保存修改" }).click();
    await expect(page.getByRole("button", { name: "重新加载最新数据" })).toBeVisible();
    await expect(nameInput).toHaveValue(`${name} revised`);
    await expect(page.getByRole("button", { name: "保存修改" })).toBeDisabled();
    await page.getByRole("button", { name: "取消编辑" }).click();
    await page.getByRole("button", { name: "删除", exact: true }).click();
    await page.locator(".modal").getByRole("button", { name: "删除", exact: true }).click();
    await expect(page.getByRole("alert").filter({ hasText: "保存失败。" })).toBeVisible();
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  });

  test("keeps the draft when a refetch discovers a newer recipe and reloads only on request", async ({ page }) => {
    await signUpAndCreateFamily(page, `Family ${uniqueSuffix()}`);
    const data = { name: "Soup", dish_role: "soup", payload: { steps: [{ step_no: 1, instruction: "Boil" }] } };
    const created = await page.request.post("/api/recipes", { data });
    const { id, updated_at } = await created.json();
    await page.goto(`/recipes/${id}`);
    await page.getByRole("button", { name: "编辑", exact: true }).click();
    const name = page.getByRole("textbox", { name: "菜名", exact: true });
    await name.fill("My draft");
    const remote = await page.request.put(`/api/recipes/${id}`, { data: { ...data, name: "Family soup", updated_at } });
    expect(remote.status()).toBe(200);
    await page.clock.setFixedTime(new Date(Date.now() + 60_000));
    const refresh = page.waitForResponse(`**/api/recipes/${id}`);
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange", { bubbles: true })));
    expect((await refresh).ok()).toBe(true);
    const reload = page.getByRole("button", { name: "重新加载最新数据" });
    await expect(reload).toBeVisible();
    await expect(name).toHaveValue("My draft");
    await expect(page.getByRole("button", { name: "保存修改" })).toBeDisabled();
    await reload.click();
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(page.getByRole("heading", { name: "Family soup" })).toBeVisible();
  });

  test("handles IME and step focus and blocks both saves during uploads", async ({ page }) => {
    await signUpAndCreateFamily(page, `Family ${uniqueSuffix()}`);
    await page.goto("/recipes");
    await page.getByRole("button", { name: "手动新建" }).click();
    const dialog = page.getByRole("dialog");
    const name = `Stew ${uniqueSuffix()}`;
    await dialog.getByLabel("菜名").fill(name);
    const first = dialog.getByRole("textbox", { name: "步骤 1" });
    const second = dialog.getByRole("textbox", { name: "步骤 2" });
    await first.fill("Chop");
    await first.dispatchEvent("keydown", { key: "Enter", isComposing: true });
    await expect(second).toHaveCount(0);
    await first.press("Enter");
    await expect(second).toBeFocused();
    await second.fill("Simmer");
    await dialog.getByRole("button", { name: "添加步骤" }).click();
    await expect(dialog.getByRole("textbox", { name: "步骤 3" })).toBeFocused();
    await dialog.getByRole("button", { name: "删除步骤 3" }).click();
    await expect(second).toBeFocused();

    for (const [index, label] of ["保存菜谱", "保存修改"].entries()) {
      if (index === 1) {
        const link = page.getByRole("link", { name: new RegExp(name) });
        await expect(link.locator("img")).toHaveAttribute("loading", "lazy");
        await link.click();
        await expect(page).toHaveURL(/\/recipes\/[^/]+$/);
        await page.getByRole("button", { name: "编辑", exact: true }).click();
      }
      let release!: () => void;
      const held = new Promise<void>((resolve) => { release = resolve; });
      await page.route("**/api/photos", async (route) => {
        await held;
        const sha256 = String(index).repeat(64);
        const photo = { sha256, thumb_path: `2026/${sha256}_thumb.webp`, webp_path: `2026/${sha256}.webp`, width: 1, height: 1 };
        await route.fulfill({ status: 201, json: { photos: [photo] } });
      }, { times: 1 });
      const save = dialog.getByRole("button", { name: label });
      await dialog.locator("input[type=file][multiple]").setInputFiles({
        name: "dish.png", mimeType: "image/png", buffer: Buffer.from("dish")
      });
      await expect(save).toBeDisabled();
      release();
      await expect(save).toBeEnabled();
      const response = page.waitForResponse((res) => res.url().includes("/api/recipes") && res.request().method() === (index ? "PUT" : "POST"));
      await save.click();
      expect((await (await response).json()).photos).toHaveLength(index + 1);
      await expect(dialog).toBeHidden();
    }
  });

  test("opens a cook link, copies a protected recipe and keeps group and timer metadata on edit", async ({ page }) => {
    await signUpAndCreateFamily(page, `Family ${uniqueSuffix()}`);
    const step = { step_no: 1, instruction: "Stir", timer_seconds: 75, group_label: "Sauce" };
    const ingredient = { raw_name: "Honey", raw_amount_text: "2 tsp", raw_unit: "tsp", group_label: "Glaze" };
    const response = await page.request.post("/api/recipes", {
      data: { name: "Glazed carrots", dish_role: "vegetable", payload: { steps: [step] }, ingredients: [ingredient] }
    });
    const recipe = await response.json();
    await page.route("**/api/recipes/seed", (route) => route.fulfill({ json: { ...recipe, id: "seed", read_only: true } }));
    await page.goto("/recipes/seed?cook=1&q=carrots");
    await page.getByRole("button", { name: "退出做饭模式" }).click();
    await expect(page).toHaveURL("/recipes/seed?q=carrots");
    await expect(page.getByText("内置菜谱")).toBeVisible();
    await expect(page.getByRole("button", { name: /^(编辑|删除|☆ 收藏)$/ })).toHaveCount(0);
    const copy = page.waitForResponse((res) => res.url().endsWith("/api/recipes") && res.request().method() === "POST");
    await page.getByRole("button", { name: "复制为可编辑菜谱" }).click();
    const duplicate = await (await copy).json();
    expect(duplicate.read_only).toBe(false);
    await expect(page).toHaveURL(`/recipes/${duplicate.id}?q=carrots`);
    await expect(page.getByRole("heading", { name: "Glaze", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Sauce" })).toBeVisible();
    await page.getByRole("button", { name: "编辑", exact: true }).click();
    await page.getByRole("textbox", { name: "步骤 1" }).fill("Stir slowly");
    const update = page.waitForResponse((res) => res.request().method() === "PUT" && res.url().endsWith(`/api/recipes/${duplicate.id}`));
    await page.getByRole("button", { name: "保存修改" }).click();
    const saved = await update;
    expect(saved.request().postDataJSON().updated_at).toBe(duplicate.updated_at);
    expect(await saved.json()).toMatchObject({
      cook_minutes: null,
      payload: { steps: [{ ...step, instruction: "Stir slowly" }] },
      ingredients: [ingredient]
    });
  });

  test("preserves filters and scroll across desktop and phone navigation and auto loads more", async ({ page }) => {
    const tag = uniqueSuffix();
    await signUpAndCreateFamily(page, `分页家${tag}`);
    const name = `第二页自动加载-${tag}`;
    const created = await page.request.post("/api/recipes", {
      data: { name, dish_role: "meat", payload: { steps: [{ step_no: 1, instruction: "Serve" }] } }
    });
    const recipe = await created.json();

    const page1Items = Array.from({ length: 18 }, (_, i) => ({
      id: `p1-${i}`,
      name: `第一页菜谱-${i}`,
      description: "",
      dish_role: "meat",
      cook_minutes: 15,
      servings: 2,
      favorite: false,
      cover_thumb: null
    }));

    let page2Requested = false;
    await page.route("**/api/recipes/p1-0", (route) => route.fulfill({ json: { ...recipe, ...page1Items[0] } }));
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
          body: JSON.stringify({ items: [recipe], next_cursor: null })
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ items: page1Items, next_cursor: "page-2" })
      });
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/recipes?q=菜谱");
    await page.getByRole("button", { name: "荤菜", exact: true }).click();
    const results = page.getByRole("region", { name: "菜谱列表" });
    await expect(results.getByText("第一页菜谱-0")).toBeVisible();
    await expect(page.getByRole("heading", { name: "第一页菜谱-0" })).toBeVisible();
    expect(page2Requested).toBe(false);

    await results.evaluate((list) => list.scrollTo(0, list.scrollHeight));
    const lastLink = results.getByRole("link", { name: new RegExp(name) });
    await expect(lastLink).toBeVisible();
    await expect(page.getByText("已显示全部 19 道菜谱")).toBeVisible();
    expect(page2Requested).toBe(true);
    await lastLink.scrollIntoViewIfNeeded();
    const desktopScroll = await results.evaluate((list) => list.scrollTop);
    expect(desktopScroll).toBeGreaterThan(0);
    await lastLink.click();
    await expect(page).toHaveURL(`/recipes/${recipe.id}?q=${encodeURIComponent("菜谱")}&dish_role=meat`);
    await expect(page.getByRole("heading", { name })).toBeVisible();
    await expect(lastLink).toHaveAttribute("aria-current", "page");
    await expect(lastLink).toBeInViewport();
    expect(await results.evaluate((list) => list.scrollTop)).toBe(desktopScroll);
    await page.goBack();
    await expect(page.getByRole("heading", { name: "第一页菜谱-0" })).toBeVisible();
    await expect(lastLink).toBeFocused();
    expect(await results.evaluate((list) => list.scrollTop)).toBe(desktopScroll);

    await page.setViewportSize({ width: 375, height: 780 });
    await expect(page.getByRole("article")).toBeHidden();
    await lastLink.scrollIntoViewIfNeeded();
    const mobileScroll = await page.evaluate(() => window.scrollY);
    expect(mobileScroll).toBeGreaterThan(0);
    await lastLink.click();
    await expect(results).toBeHidden();
    await expect(page.getByRole("heading", { name })).toBeInViewport();
    const back = page.getByRole("link", { name: "返回菜谱列表" });
    await page.setViewportSize({ width: 1024, height: 780 });
    await expect(results).toBeVisible();
    await expect(back).toBeHidden();
    await page.setViewportSize({ width: 1023, height: 780 });
    await expect(results).toBeHidden();
    await expect(back).toBeVisible();
    await page.setViewportSize({ width: 375, height: 780 });
    await back.click();
    await expect(lastLink).toBeInViewport();
    await expect(lastLink).toBeFocused();
    await expect(page.getByRole("searchbox")).toHaveValue("菜谱");
    await expect(page.getByRole("button", { name: "荤菜", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(mobileScroll);
  });
});
