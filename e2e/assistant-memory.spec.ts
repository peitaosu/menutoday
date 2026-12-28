import { expect, test, type Page } from "@playwright/test";
import { DEFAULT_SETTINGS, getHouseholdDate } from "@menu-today/domain/schemas";
import { checkBounds, createRecipeViaUi, signUpAndCreateFamily, uniqueSuffix } from "./helpers.js";

async function createSoup(page: Page, name: string): Promise<string> {
  const response = await page.request.post("/api/recipes", {
    data: {
      name,
      dish_role: "soup",
      cook_minutes: 15,
      payload: { steps: [{ step_no: 1, instruction: "Simmer" }] }
    }
  });
  expect(response.ok()).toBe(true);
  return (await response.json()).id;
}

test.describe("assistant 饭搭子", () => {
  test.use({ timezoneId: "America/Los_Angeles" });

  test("prioritizes the household's next planned meal and confirms draft and pinned replacements", async ({ page }) => {
    await page.clock.setFixedTime(new Date("2027-01-01T09:30:00Z"));
    await signUpAndCreateFamily(page, `Home ${uniqueSuffix()}`);
    await page.setViewportSize({ width: 375, height: 780 });
    const date = "2027-01-01";
    const main = page.getByRole("main");
    const generate = main.getByRole("button", { name: "生成今日均衡菜单" });
    await expect(generate).toBeEnabled();
    await expect(main.getByRole("link", { name: "14天回顾" })).toHaveAttribute("href", "/review");
    await expect(main.getByRole("link", { name: "问饭搭子" })).toHaveAttribute("href", "/assistant");
    await expect(main.getByRole("link", { name: "采买" })).toHaveAttribute("href", `/menu/${date}#shopping`);
    await expect(main.getByRole("link", { name: "快速记录" })).toHaveAttribute("href", "/log");

    const id = await createSoup(page, "Pumpkin soup");
    const url = `/api/menu/${date}`;
    const draft = await page.request.put(url, {
      data: { slots: { breakfast: [{ recipe_id: id }], dinner: [{ recipe_id: id }] } }
    });
    expect(draft.ok()).toBe(true);
    await page.reload();
    const dinner = main.getByRole("region", { name: /晚餐.*下一餐/ });
    await expect(main.getByRole("heading", { level: 2 }).first()).toContainText("晚餐");
    await expect(dinner).toContainText("15 分钟");
    await expect(dinner.getByRole("link", { name: /^Pumpkin soup/ })).toHaveAttribute("href", `/recipes/${id}`);
    await expect(dinner.getByRole("link", { name: /开做.*Pumpkin soup/ })).toHaveAttribute("href", `/recipes/${id}?cook=1`);
    await expect(main.getByRole("region", { name: "早餐" })).toContainText("Pumpkin soup");
    await expect(main.getByRole("region", { name: "午餐" })).toContainText("暂未安排");
    await generate.click();
    await expect(page.getByText("重新生成会替换草稿中的所有餐次。")).toBeVisible();
    await page.getByRole("button", { name: "取消" }).click();
    const pinned = await page.request.post(`${url}/pin`, { data: { updated_at: (await draft.json()).updated_at } });
    expect(pinned.ok()).toBe(true);
    await page.clock.setFixedTime(new Date("2027-01-01T03:30:00Z"));
    await page.reload();
    await expect(dinner).toBeVisible();
    await generate.click();
    await expect(page.getByText("该菜单已固定。", { exact: false })).toBeVisible();
    const replacement = page.waitForRequest(`**${url}/generate`);
    await page.getByRole("button", { name: "替换菜单" }).click();
    expect((await replacement).postDataJSON()).toEqual({ mode: "balanced", updated_at: (await pinned.json()).updated_at });
  });

  test("previews named changes, preserves follow-up text and writes only changed meals", async ({ page }) => {
    await page.clock.setFixedTime(new Date("2027-01-01T03:30:00Z"));
    await signUpAndCreateFamily(page, `Assistant ${uniqueSuffix()}`);
    await page.setViewportSize({ width: 375, height: 780 });
    const date = "2027-01-01";
    const url = `/api/menu/${date}`;
    const original = await createSoup(page, "Tomato soup");
    const proposed = await createSoup(page, "Pea soup");
    const saved = await page.request.put(url, {
      data: {
        slots: {
          breakfast: [{ recipe_id: original, servings_override: 3 }],
          lunch: [{ recipe_id: original }],
          dinner: [{ recipe_id: original }]
        }
      }
    });
    expect(saved.ok()).toBe(true);
    const menu = await saved.json();
    const reply = Promise.withResolvers<void>();
    const recipe = Promise.withResolvers<void>();
    await page.route(`**/api/recipes/${proposed}`, async (route) => {
      await recipe.promise;
      await route.continue();
    });
    await page.route("**/api/assistant/chat", async (route) => {
      await reply.promise;
      await route.fulfill({
        json: {
          reply: "Try a different soup.",
          menu_updated_at: menu.updated_at,
          proposals: {
            memory_drafts: [],
            menu_draft: { date, slots: { breakfast: [], lunch: [], dinner: [proposed] }, rationale: "A lighter dinner" }
          },
          dropped_proposals_count: 0
        }
      });
    });
    await page.goto("/assistant");
    await expect(page.getByText("服务正常")).toBeVisible();
    const input = page.getByRole("textbox", { name: "给饭搭子发消息" });
    await input.fill("Change dinner");
    await input.press("Shift+Enter");
    await expect(input).toHaveValue("Change dinner\n");
    await input.press("Enter");
    await expect(page.getByRole("button", { name: "思考中..." })).toBeDisabled();
    await input.fill("What about tomorrow?");
    reply.resolve();
    const apply = page.getByRole("button", { name: "确认应用到菜单" });
    await expect(apply).toBeDisabled();
    recipe.resolve();
    await expect(page.getByText("当前： Tomato soup")).toBeVisible();
    await expect(page.getByText("建议： Pea soup")).toBeVisible();
    await expect(page.getByText("其他餐次保持不变。")).toBeVisible();
    await expect(input).toHaveValue("What about tomorrow?");
    await checkBounds(page, "menu proposal");
    const write = page.waitForRequest((req) => req.method() === "PUT" && new URL(req.url()).pathname === url);
    await apply.click();
    expect((await write).postDataJSON()).toEqual({ updated_at: menu.updated_at, slots: { dinner: [{ recipe_id: proposed }] } });
    await expect(page.getByText("已将饭搭子的菜单提案应用到当日菜单。")).toBeVisible();
    const { slots } = (await (await page.request.get(url)).json()).menu;
    expect(slots.breakfast).toEqual(menu.slots.breakfast);
    expect(slots.lunch).toEqual(menu.slots.lunch);
    expect(slots.dinner[0].recipe_id).toBe(proposed);
  });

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

    const today = getHouseholdDate(DEFAULT_SETTINGS.timezone);
    await page.goto(`/menu/${today}`);
    await expect(
      page.locator("div.card.card-border", { hasText: "晚餐" }).getByRole("link").first()
    ).toBeVisible();
  });

  test("uses the household day and rejects an outdated menu proposal", async ({ page }) => {
    await page.clock.setFixedTime(new Date("2026-12-31T17:00:00Z"));
    await signUpAndCreateFamily(page, `Household ${uniqueSuffix()}`);
    const date = "2027-01-01";
    await expect(page.getByText(date, { exact: true })).toBeVisible();
    await page.goto("/log");
    await expect(page.locator("input[type=date]")).toHaveValue(date);
    await page.goto("/review");
    await expect(page.getByText(`~ ${date}`)).toBeVisible();
    await createRecipeViaUi(page, `Soup ${uniqueSuffix()}`, ["Tomato 200g"], ["Simmer"]);
    const url = `/api/menu/${date}`;
    const first = await page.request.put(url, { data: { servings_scale: 1 } });
    expect(first.ok()).toBe(true);
    await page.goto("/assistant");
    const propose = async () => {
      await page.getByPlaceholder("跟饭搭子聊聊今天吃什么...").fill("今晚想吃点清淡的鱼");
      await page.getByRole("button", { name: "发送" }).click();
      await expect(page.getByText(`菜单提案（${date}）`)).toBeVisible();
    };
    await propose();
    const changed = await page.request.put(url, { data: { servings_scale: 2, updated_at: (await first.json()).updated_at } });
    expect(changed.ok()).toBe(true);
    const apply = page.getByRole("button", { name: "确认应用到菜单" });
    await apply.click();
    await expect(page.getByRole("main").getByRole("alert")).toContainText("菜单已被其他家庭成员修改");
    await expect(page.getByText("已将饭搭子的菜单提案应用到当日菜单。")).toHaveCount(0);
    expect((await (await page.request.get(url)).json()).menu.slots.dinner).toHaveLength(0);
    await propose();
    await apply.click();
    await expect(page.getByText("已将饭搭子的菜单提案应用到当日菜单。")).toBeVisible();
    expect((await (await page.request.get(url)).json()).menu.slots.dinner).toHaveLength(1);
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
