import { expect, test } from "@playwright/test";
import { openLogin, signOut, signUpAndCreateFamily, signUpOnly, uniqueEmail, uniqueSuffix } from "./helpers.js";

test.describe("auth and family membership", () => {
  test("sign-in rejects wrong credentials with a visible error", async ({ page }) => {
    await openLogin(page, "signin");
    await page.getByPlaceholder("name@example.com").fill(uniqueEmail("ghost"));
    await page.getByPlaceholder("至少 6 位").fill("wrongpass");
    await page.getByRole("button", { name: "登录", exact: true }).click();
    await expect(page.locator(".alert-error").first()).toBeVisible();
    await expect(page.locator("form").getByRole("alert")).toBeVisible();
    await expect(page.getByLabel("邮箱", { exact: true })).toHaveAttribute("autocomplete", "email");
    await expect(page.getByLabel("密码", { exact: true })).toHaveAttribute("autocomplete", "current-password");
    await expect(page.getByRole("button", { name: "中文" })).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "新增家庭成员？点击注册" }).click();
    await expect(page.locator("form").getByRole("alert")).toHaveCount(0);
    await expect(page.getByLabel("密码", { exact: true })).toHaveAttribute("autocomplete", "new-password");
    await expect(page.getByLabel("称呼", { exact: true })).toHaveAttribute("autocomplete", "name");
    const avatar = page.getByRole("button", { name: "头像：micah" });
    await avatar.press("Space");
    await expect(avatar).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "随机换一批" }).click();
    await expect(avatar).toHaveAttribute("aria-pressed", "false");
  });

  test("shows the signed-in account and submits each onboarding form with Enter", async ({ page }) => {
    const email = await signUpOnly(page);
    await expect(page.getByText(email)).toBeVisible();
    const code = page.getByLabel("邀请码或邀请链接");
    await code.fill("not-a-real-invitation");
    await code.press("Enter");
    await expect(page.locator("form").getByRole("alert")).toContainText("邀请链接不存在");
    const name = page.getByLabel("家庭名称");
    await name.fill(`Household ${uniqueSuffix()}`);
    await name.press("Enter");
    await expect(page.getByRole("heading", { name: "今日菜单" })).toBeVisible();
  });

  test("keeps a pasted invitation when switching accounts from onboarding", async ({ page }) => {
    await signUpOnly(page);
    const path = `/join/${uniqueSuffix()}-invite`;
    await page.getByLabel("邀请码或邀请链接").fill(`${new URL(page.url()).origin}${path}?source=email`);
    await page.getByRole("button", { name: "切换账号" }).click();
    await expect(page).toHaveURL((url) => url.pathname === "/login" && url.searchParams.get("redirect") === path);
  });

  test("keeps the invitation when an existing member switches accounts and registers", async ({ page }) => {
    const name = `Household ${uniqueSuffix()}`;
    const owner = await signUpAndCreateFamily(page, name);
    const response = await page.request.post("/api/families/invitations", { data: { expires_in_hours: null } });
    expect(response.ok()).toBe(true);
    const path = `/join/${(await response.json()).token}`;
    await page.goto(path);
    await expect(page.getByText(owner)).toBeVisible();
    await expect(page.getByRole("status")).toContainText("当前账号已加入家庭");
    await expect(page.getByRole("button", { name: "加入家庭" })).toHaveCount(0);
    await page.getByRole("button", { name: "切换账号" }).click();
    await expect(page).toHaveURL((url) => url.pathname === "/login" && url.searchParams.get("redirect") === path);
    await page.getByRole("button", { name: "新增家庭成员？点击注册" }).click();
    const member = uniqueEmail("invite");
    await page.getByLabel("称呼", { exact: true }).fill("New member");
    await page.getByLabel("邮箱", { exact: true }).fill(member);
    const password = page.getByLabel("密码", { exact: true });
    await password.fill("secret123");
    await password.press("Enter");
    await expect(page).toHaveURL(path);
    await expect(page.getByRole("heading", { name: `加入「${name}」` })).toBeVisible();
    await expect(page.getByText(member)).toBeVisible();
    await page.getByRole("button", { name: "加入家庭" }).click();
    await expect(page.getByText("已成功加入家庭。")).toBeVisible();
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
    await inviteItem.getByRole("button", { name: "撤销" }).click();
    await expect(page.getByRole("heading", { name: "撤销这条邀请链接？" })).toBeVisible();
    await page.getByRole("button", { name: "取消" }).click();
    await expect(inviteItem).toBeVisible();
    await inviteItem.getByRole("button", { name: "撤销" }).click();
    await page.locator(".modal-box").getByRole("button", { name: "撤销" }).click();
    await expect(inviteItem).toHaveCount(0);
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
