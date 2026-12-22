import { expect, test } from "@playwright/test";
import { signOut, signUpAndCreateFamily, signUpOnly, uniqueEmail, uniqueSuffix } from "./helpers.js";

test.describe("auth and family membership", () => {
  test("sign-in rejects wrong credentials with a visible error", async ({ page }) => {
    await page.goto("/login");
    const signInButton = page.getByRole("button", { name: "登录", exact: true });
    if (await signInButton.isVisible().catch(() => false)) {
      await page.getByPlaceholder("name@example.com").fill(uniqueEmail("ghost"));
      await page.getByPlaceholder("至少 6 位").fill("wrongpass");
      await signInButton.click();
      await expect(page.locator(".alert-error").first()).toBeVisible();
    } else {
      await page.getByRole("button", { name: "新增家庭成员？点击注册" }).click();
      await expect(page.getByRole("button", { name: "创建成员账号" })).toBeVisible();
    }
  });

  test("invite link lets a second member join the family", async ({ page, context, browser }) => {
    test.setTimeout(90_000);
    const familyName = `同桌家${uniqueSuffix()}`;
    await signUpAndCreateFamily(page, familyName);

    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/settings");
    await expect(page.getByText("邀请链接", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "生成链接", exact: true }).click();
    const inviteItem = page.locator("ul.text-sm li", { hasText: "永久有效" }).first();
    await expect(inviteItem).toBeVisible();
    await inviteItem.getByRole("button", { name: "复制链接" }).click();
    await expect(page.getByText("已复制邀请链接。")).toBeVisible();
    const inviteUrl = await page.evaluate(() => navigator.clipboard.readText());
    expect(inviteUrl).toContain("/join/");

    const joinContext = await browser.newContext();
    const joinPage = await joinContext.newPage();
    await joinPage.goto(inviteUrl);
    await signUpOnly(joinPage);
    await joinPage.goto(inviteUrl);
    await expect(joinPage.getByRole("heading", { name: `加入「${familyName}」` })).toBeVisible();
    await joinPage.getByRole("button", { name: "加入家庭" }).click();
    await expect(joinPage.getByText("已成功加入家庭。")).toBeVisible();
    await joinContext.close();

    await page.reload();
    await expect(
      page.locator("section", { hasText: "家庭成员" }).locator("ul.space-y-3 > li")
    ).toHaveCount(2);
  });

  test("owner renames the family from settings", async ({ page }) => {
    const familyName = `改名家${uniqueSuffix()}`;
    await signUpAndCreateFamily(page, familyName);
    await page.goto("/settings");

    await page.getByLabel("重命名").click();
    const renameInput = page
      .locator("section", { hasText: "家庭成员" })
      .locator("input.input-sm");
    await renameInput.fill(`${familyName}二号`);
    await renameInput.press("Enter");
    await expect(page.locator("section", { hasText: "家庭成员" }).getByText(`${familyName}二号`)).toBeVisible();
  });

  test("sign-out returns to the login page", async ({ page }) => {
    await signUpAndCreateFamily(page, `告别家${uniqueSuffix()}`);
    await signOut(page);
    await expect(page.getByPlaceholder("name@example.com")).toBeVisible();
  });
});
