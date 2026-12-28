import { expect, test } from "@playwright/test";
import { createRecipeViaUi, signUpAndCreateFamily, uniqueSuffix } from "./helpers.js";

function futureDate(): string {
  return new Date(Date.now() + (2 + Math.floor(Math.random() * 90)) * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

test.describe("menu generation, swap, scale, shopping, and discard", () => {
  test("empty Today and Menu cards span the full content width", async ({ page }) => {
    await signUpAndCreateFamily(page, `Empty menu ${uniqueSuffix()}`);
    const today = page.locator("main section").filter({ has: page.getByRole("heading", { name: "今天还没有安排菜单" }) });
    const shopping = page.locator("#shopping");
    for (const card of [today, shopping]) {
      if (card === shopping) await page.locator('nav a[href^="/menu/"]:visible').click();
      await expect(card).toBeVisible();
      for (const width of [375, 1024, 1440]) {
        await page.setViewportSize({ width, height: 800 });
        const edges = await card.evaluate((el) => {
          const content = el.closest("main")!.firstElementChild!.getBoundingClientRect();
          const bounds = el.getBoundingClientRect();
          return { left: bounds.left - content.left, right: content.right - bounds.right };
        });
        expect.soft(edges, `${card === today ? "Today" : "Menu"} at ${width}px`).toEqual({ left: 0, right: 0 });
      }
    }
  });

  test("distinguishes conflicts, unavailable AI and blocked recipes on both generation screens", async ({ page }) => {
    await signUpAndCreateFamily(page, `Generation ${uniqueSuffix()}`);
    const errors = [
      { status: 409, code: "VERSION_CONFLICT", text: "菜单已被其他家庭成员修改" },
      { status: 502, code: "LLM_UNAVAILABLE", text: "菜单服务暂时不可用" },
      { status: 503, code: "LLM_NOT_CONFIGURED", text: "生成菜单需要 AI 服务" },
      { status: 422, code: "VALIDATION_ERROR", text: "没有符合烹饪时长限制的菜谱" }
    ];
    for (const home of [true, false]) {
      if (!home) await page.goto(`/menu/${futureDate()}`);
      for (const { status, code, text } of errors) {
        await page.route("**/api/menu/*/generate", (route) => route.fulfill({
          status,
          json: {
            code,
            message: "Generation rejected",
            field: status === 422 ? "constraints" : undefined,
            unsatisfied_constraints: status === 422 ? ["max_cook_minutes<=1"] : undefined
          }
        }), { times: 1 });
        await page.getByRole("button", { name: home ? "生成今日均衡菜单" : "生成菜单", exact: true }).click();
        if (!home) await page.getByRole("button", { name: "智能", exact: true }).click();
        await expect(page.getByRole("main").getByRole("alert")).toContainText(text);
      }
    }
  });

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
    const saved = page.waitForResponse(`**/api/shopping/${date}/checks`);
    await checkbox.click();
    await expect(checkbox).toBeChecked({ checked: !before });
    expect((await saved).ok()).toBe(true);
    await page.reload();
    const reloadedItem = page.locator("section", { hasText: "采买清单" }).locator("li").first();
    await expect(reloadedItem.locator("input[type='checkbox']")).toBeChecked({ checked: !before, timeout: 10_000 });

    await page.getByRole("button", { name: "固定菜单" }).click();
    await expect(page.getByText("已固定")).toBeVisible();

    await page.getByRole("button", { name: "生成菜单" }).click();
    await page.getByRole("button", { name: "智能", exact: true }).click();
    await expect(page.getByText("菜单已固定。重新生成菜单将替换当天所有已固定的餐次。")).toBeVisible();
    await page.getByRole("button", { name: "取消" }).click();
    await expect(page.getByText("已固定", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "分享菜单" }).click();
    await expect(page.getByText("公开只读链接：")).toBeVisible();
    await page.getByRole("button", { name: "撤销分享" }).click();
    await expect(page.getByText("公开只读链接：")).toHaveCount(0);

    await page.getByRole("button", { name: "丢弃菜单" }).click();
    await page.getByRole("button", { name: "丢弃", exact: true }).click();
    await expect(page.locator("div.card.card-border", { hasText: "晚餐" })).toHaveCount(0, { timeout: 10_000 });
  });
});

test.describe("daily menu on two devices", () => {
  const date = "2031-02-03";

  test.beforeEach(async ({ page }) => {
    await signUpAndCreateFamily(page, `Shopping ${uniqueSuffix()}`);
    const recipe = await page.request.post("/api/recipes", {
      data: {
        name: "Bean soup",
        dish_role: "soup",
        ingredients: [
          { raw_name: "Beans", grams: 100, raw_amount_text: "100g", raw_unit: "g" },
          { raw_name: "Beans", raw_amount_text: "2", raw_unit: "勺" },
          { raw_name: "Stock", raw_amount_text: "200ml", raw_unit: "ml" }
        ],
        payload: { steps: [{ step_no: 1, instruction: "Simmer" }] }
      }
    });
    expect(recipe.status()).toBe(201);
    const menu = await page.request.put(`/api/menu/${date}`, {
      data: { slots: { dinner: [{ recipe_id: (await recipe.json()).id }] } }
    });
    expect(menu.ok()).toBe(true);
  });

  test("scrolls to mobile shopping, retries failed checks and reconciles late responses and remote checks", async ({ page, context }) => {
    await page.setViewportSize({ width: 360, height: 570 });
    await page.goto(`/menu/${date}#shopping`);
    const shopping = page.locator("#shopping");
    const beans = shopping.getByRole("checkbox", { name: /Beans/ });
    const quantity = shopping.getByText("100g + 2勺", { exact: true });
    await expect(beans).toBeInViewport();
    await expect(shopping.getByText("还需买 2 项")).toBeVisible();
    const checks = `/api/shopping/${date}/checks`;
    await page.route(`**${checks}`, (route) => route.fulfill({
      status: 503,
      json: { code: "UNAVAILABLE", message: "Unavailable" }
    }), { times: 1 });
    await quantity.click();
    await expect(shopping.getByRole("alert")).toContainText("保存失败");
    await expect(beans).not.toBeChecked();
    const retry = page.waitForResponse(`**${checks}`);
    await shopping.getByRole("button", { name: "重试" }).click();
    const response = await retry;
    expect(response.ok()).toBe(true);
    const [saved] = (await response.json()).checks;
    await expect(beans).toBeChecked();
    await expect(shopping.getByText("还需买 1 项")).toBeVisible();

    let release!: () => void;
    const hold = new Promise<void>((resolve) => { release = resolve; });
    await page.route(`**${checks}`, async (route) => {
      const result = await route.fetch();
      await hold;
      await route.fulfill({ response: result });
    }, { times: 1 });
    const sent = page.waitForRequest(`**${checks}`);
    await quantity.click();
    await sent;
    await expect(beans).not.toBeChecked();
    const latest = page.waitForResponse(`**${checks}`);
    await beans.click();
    expect((await latest).ok()).toBe(true);
    const delayed = page.waitForResponse(`**${checks}`);
    release();
    await delayed;
    await expect(beans).toBeChecked();

    const remote = await page.request.put(checks, {
      data: { checks: [{ food_key: saved.food_key, checked: false, client_ts: Date.now() + 60_000 }] }
    });
    expect(remote.ok()).toBe(true);
    await expect(beans).not.toBeChecked({ timeout: 10_000 });
    await context.setOffline(true);
    await beans.click();
    await expect(beans).toBeChecked();
    await expect(shopping.getByRole("alert")).toContainText("同步已暂停");
    const reconnected = page.waitForResponse(`**${checks}`);
    await context.setOffline(false);
    const synced = await reconnected;
    expect((await synced.json()).checks[0].checked).toBe(true);
    await expect(shopping.getByRole("alert")).toHaveCount(0);
  });

  test("supports date and keyboard controls, confirms regeneration and keeps links until explicit replacement", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.addInitScript(() => {
      navigator.share = async (data) => {
        if (navigator.userActivation.isActive) document.documentElement.dataset.sharedUrl = data?.url;
      };
    });
    await page.goto("/menu/2031-02-02");
    const picker = page.getByLabel("选择日期");
    await expect(picker).toBeVisible();
    await picker.fill(date);
    await expect(page).toHaveURL(`/menu/${date}`);
    await expect(page.getByRole("link", { name: "Bean soup" })).toBeVisible();
    const generate = page.getByRole("button", { name: "生成菜单", exact: true });
    await generate.press("Enter");
    await expect(page.getByRole("button", { name: "均衡", exact: true })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("button", { name: "智能", exact: true })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(generate).toBeFocused();
    await generate.press("Enter");
    await page.keyboard.press("Enter");
    await expect(page.getByText("重新生成菜单将替换草稿中的所有餐次。")).toBeVisible();
    await page.getByRole("button", { name: "取消" }).click();

    await page.getByRole("button", { name: "分享菜单" }).click();
    const link = page.locator('a[href^="/s/"]');
    await expect(link).toBeVisible();
    const href = await link.getAttribute("href");
    const url = new URL(href!, page.url()).href;
    await expect(page.getByText(/链接有效期至/)).toBeVisible();
    await expect(page.locator("html")).not.toHaveAttribute("data-shared-url");
    await page.getByRole("button", { name: "复制链接" }).click();
    await expect(page.getByText("链接已复制")).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(url);
    await page.getByRole("button", { name: "分享当前链接" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-shared-url", url);
    await expect(link).toHaveAttribute("href", href!);

    await page.emulateMedia({ media: "print" });
    await expect(page.getByRole("main").locator("button:visible, input:visible")).toHaveCount(0);
    await expect(link).toBeHidden();
    await expect(page.getByText(/链接有效期至/)).toBeHidden();
    await expect(page.getByText("100g + 2勺", { exact: true })).toBeVisible();
    await page.emulateMedia({ media: "screen" });
    const reader = await context.newPage();
    await reader.goto(url);
    await expect(reader.getByText("100g + 2勺", { exact: true })).toBeVisible();
    await expect(reader.getByText("200ml", { exact: true })).toBeVisible();
    await expect(reader.getByText(/链接有效期至/)).toBeVisible();
    await expect(reader.getByRole("checkbox")).toHaveCount(0);
    await reader.close();

    const replace = page.getByRole("button", { name: "替换链接", exact: true });
    await replace.click();
    await expect(page.getByText(/所有旧链接将立即失效/)).toBeVisible();
    await page.getByRole("button", { name: "取消" }).click();
    await expect(link).toHaveAttribute("href", href!);
    await replace.click();
    await page.locator(".modal-box").getByRole("button", { name: "替换链接", exact: true }).click();
    await expect(link).not.toHaveAttribute("href", href!);
    await page.goto(url);
    await expect(page.getByText("该分享链接已过期或已撤销")).toBeVisible();
  });
});
