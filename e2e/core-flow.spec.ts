import { expect, test } from "@playwright/test";
import { signUpAndCreateFamily } from "./helpers.js";

test.describe("menutoday core E2E flow", () => {
  test("bootstrap sign-up -> capture -> recipes/cook mode -> menu/pin/share -> logged-out /s/[token] -> log/review -> settings", async ({
    page,
    browser
  }) => {
    await signUpAndCreateFamily(page, "测试家庭");

    await page.goto("/capture");
    await page
      .locator("textarea")
      .fill("番茄炒蛋\n食材：\n- 西红柿 200g\n- 鸡蛋 3个\n步骤：\n1. 打散鸡蛋热油炒熟\n2. 下西红柿翻炒出汁回锅鸡蛋");
    await page.getByRole("button", { name: "AI 提取" }).click();
    await expect(page.getByRole("button", { name: "确认入库" })).toBeVisible({ timeout: 15_000 });
    const saveResponse = page.waitForResponse(
      (res) => res.url().includes("/api/capture/save") && res.request().method() === "POST"
    );
    await page.getByRole("button", { name: "确认入库" }).click();
    const saved = await saveResponse;
    expect(saved.status()).toBe(200);
    const recipePath = `/recipes/${(await saved.json()).id}`;
    await page.waitForURL(recipePath);

    await page.goto("/recipes");
    await page.locator(`a[href="${recipePath}"]`).click();
    await expect(page).toHaveURL(recipePath);
    const splitView = page.viewportSize()!.width >= 1024;
    await expect(page.getByRole("region", { name: "菜谱列表" })).toBeVisible({ visible: splitView });
    await expect(page.getByRole("link", { name: "返回菜谱列表" })).toBeVisible({ visible: !splitView });
    await expect(page.getByRole("button", { name: "进入做饭模式" })).toBeVisible();
    await page.evaluate(() => {
      Object.defineProperty(navigator, "wakeLock", {
        value: { request: async () => Object.assign(new EventTarget(), { released: false, release: async () => undefined }) }
      });
    });
    await page.getByRole("button", { name: "进入做饭模式" }).click();
    await expect(page.getByRole("dialog").getByText("做饭模式 · 屏幕常亮")).toBeVisible();
    await page.getByRole("button", { name: "退出做饭模式" }).click();

    const menuDate = new Date(
      Date.now() + (1 + Math.floor(Math.random() * 90)) * 86_400_000
    )
      .toISOString()
      .slice(0, 10);
    await page.goto(`/menu/${menuDate}`);
    const pinButton = page.getByRole("button", { name: "固定菜单" });
    await page.getByRole("button", { name: "生成菜单" }).click();
    await page.getByRole("button", { name: "智能", exact: true }).click();
    await expect(pinButton).toBeVisible();
    await pinButton.click();
    await expect(page.getByText("已固定", { exact: true })).toBeVisible();
    const shareButton = page.getByRole("button", { name: "分享菜单" });
    await expect(shareButton).toBeVisible();
    await shareButton.click();

    const shareLink = page.locator('a[href^="/s/"]').first();
    await expect(shareLink).toBeVisible();
    const shareHref = await shareLink.getAttribute("href");
    expect(shareHref).toBeTruthy();

    const anonContext = await browser.newContext();
    const anonPage = await anonContext.newPage();
    await anonPage.goto(shareHref!);
    await expect(anonPage.getByText(`${menuDate} 家庭菜单`)).toBeVisible();
    await expect(anonPage.getByText("采买清单")).toBeVisible();
    await anonContext.close();

    await page.goto("/log");
    await page.getByPlaceholder("例如：西红柿炒鸡蛋 或 外卖麻辣烫").fill("番茄炒蛋");
    const logged = page.waitForResponse((res) => res.url().endsWith("/api/logs") && res.request().method() === "POST");
    await page.getByRole("button", { name: "保存记录" }).click();
    expect((await logged).ok()).toBe(true);

    await page.goto("/review");
    await expect(page.getByText("饮食回顾")).toBeVisible();

    await page.goto("/settings");
    await expect(page.getByText("数据备份与恢复")).toBeVisible();
    await expect(page.getByText("饭搭子记忆")).toBeVisible();
    await expect(page.getByText("邀请链接", { exact: true })).toBeVisible();
  });
});
