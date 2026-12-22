import { expect, test } from "@playwright/test";

test.describe("menutoday core E2E flow", () => {
  test("bootstrap sign-up -> capture -> recipes/cook mode -> menu/pin/share -> logged-out /s/[token] -> log/review -> settings", async ({
    page,
    browser
  }) => {
    await page.goto("/login");
    await expect(page.getByText("menutoday")).toBeVisible();

    await page.getByPlaceholder("name@example.com").fill("chef@home.local");
    await page.getByPlaceholder("至少 6 位").fill("secret123");
    const signInButton = page.getByRole("button", { name: "登录", exact: true });
    if (await signInButton.isVisible().catch(() => false)) {
      await signInButton.click();
      try {
        await page.waitForURL("**/", { timeout: 5000 });
      } catch {
        await page
          .getByRole("button", { name: "新增家庭成员？点击注册" })
          .click();
        await page.getByPlaceholder("例如：Supe").fill("家庭主厨");
        await page.getByPlaceholder("name@example.com").fill("chef@home.local");
        await page.getByPlaceholder("至少 6 位").fill("secret123");
        await page.getByRole("button", { name: "创建成员账号" }).click();
      }
    } else {
      await page.getByPlaceholder("例如：Supe").fill("家庭主厨");
      await page.getByRole("button", { name: "创建成员账号" }).click();
    }

    await page.waitForURL((url) => url.pathname === "/" || url.pathname === "/onboarding");
    if (new URL(page.url()).pathname === "/onboarding") {
      await page.getByPlaceholder("家庭名称，例如：张家").fill("测试家庭");
      await page.getByRole("button", { name: "创建家庭" }).click();
      await page.waitForURL("**/");
    }
    await expect(page.getByRole("heading", { name: "今日菜单" })).toBeVisible();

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
    expect((await saveResponse).status()).toBe(200);

    await page.goto("/recipes");
    await expect(page.getByText("番茄炒蛋").first()).toBeVisible();
    await page.getByText("番茄炒蛋").first().click();
    await expect(page.getByRole("button", { name: "进入做饭模式" })).toBeVisible();
    await page.getByRole("button", { name: "进入做饭模式" }).click();
    await expect(page.getByText("做饭模式 · 屏幕常亮")).toBeVisible();
    await page.getByRole("button", { name: "退出做饭模式" }).click();

    const menuDate = new Date(
      Date.now() + (1 + Math.floor(Math.random() * 90)) * 86_400_000
    )
      .toISOString()
      .slice(0, 10);
    await page.goto(`/menu/${menuDate}`);
    const pinButton = page.getByRole("button", { name: "固定菜单" });
    if (await pinButton.isVisible().catch(() => false)) {
      await pinButton.click();
    } else {
      await page.getByRole("button", { name: "生成菜单" }).click();
      await page.getByRole("button", { name: "智能", exact: true }).click();
      await expect(pinButton).toBeVisible();
      await pinButton.click();
    }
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
    await page.getByRole("button", { name: "保存记录" }).click();

    await page.goto("/review");
    await expect(page.getByText("饮食回顾")).toBeVisible();

    await page.goto("/settings");
    await expect(page.getByText("数据备份与恢复")).toBeVisible();
    await expect(page.getByText("饭搭子记忆")).toBeVisible();
    await expect(page.getByText("邀请链接", { exact: true })).toBeVisible();
  });
});
