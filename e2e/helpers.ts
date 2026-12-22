import { expect, type Page } from "@playwright/test";

export function uniqueSuffix(): string {
  return `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
}

export function uniqueEmail(prefix: string): string {
  return `${prefix}-${uniqueSuffix()}@e2e.local`;
}

export async function waitForHydration(page: Page): Promise<void> {
  await page.waitForLoadState("domcontentloaded");
  await page
    .waitForResponse(
      (res) =>
        res.request().method() === "GET" &&
        (res.url().includes("/api/health") || res.url().includes("/api/auth/get-session")),
      { timeout: 30_000 }
    )
    .catch(() => {});
}

export async function signUpAndCreateFamily(page: Page, familyName: string): Promise<string> {
  const email = uniqueEmail("chef");
  await page.goto("/login");
  await waitForHydration(page);

  const signInButton = page.getByRole("button", { name: "登录", exact: true });
  if (await signInButton.isVisible().catch(() => false)) {
    await page.getByRole("button", { name: "新增家庭成员？点击注册" }).click();
    await expect(page.getByRole("button", { name: "创建成员账号" })).toBeVisible();
  }
  await page.getByPlaceholder("例如：Supe").fill(`主厨${uniqueSuffix()}`);
  await page.getByPlaceholder("name@example.com").fill(email);
  await page.getByPlaceholder("至少 6 位").fill("secret123");
  await page.getByRole("button", { name: "创建成员账号" }).click();

  await page.waitForURL((url) => url.pathname === "/onboarding", { timeout: 30_000 });
  await page.getByPlaceholder("家庭名称，例如：张家").fill(familyName);
  await page.getByRole("button", { name: "创建家庭" }).click();
  await page.waitForURL((url) => url.pathname === "/", { timeout: 20_000 });
  await expect(page.getByRole("heading", { name: "今日菜单" })).toBeVisible();
  return email;
}

export async function signUpOnly(page: Page): Promise<void> {
  await page.goto("/login");
  await waitForHydration(page);
  const signInButton = page.getByRole("button", { name: "登录", exact: true });
  if (await signInButton.isVisible().catch(() => false)) {
    await page.getByRole("button", { name: "新增家庭成员？点击注册" }).click();
    await expect(page.getByRole("button", { name: "创建成员账号" })).toBeVisible();
  }
  await page.getByPlaceholder("例如：Supe").fill(`成员${uniqueSuffix()}`);
  await page.getByPlaceholder("name@example.com").fill(uniqueEmail("member"));
  await page.getByPlaceholder("至少 6 位").fill("secret123");
  await page.getByRole("button", { name: "创建成员账号" }).click();
  await page.waitForURL(
    (url) => url.pathname === "/" || url.pathname === "/onboarding",
    { timeout: 30_000 }
  );
}

export async function signOut(page: Page): Promise<void> {
  await page.goto("/");
  const homeHeading = page.getByRole("heading", { name: "今日菜单" });
  try {
    await homeHeading.waitFor({ state: "visible", timeout: 8000 });
  } catch {
    await page.reload();
    await homeHeading.waitFor({ state: "visible", timeout: 20_000 });
  }
  const dropdownTrigger = page
    .locator("header .dropdown")
    .first()
    .locator("[tabindex='0'], button")
    .first();
  await dropdownTrigger.waitFor({ state: "visible", timeout: 15_000 });
  await dropdownTrigger.click({ force: true });
  await page.getByRole("button", { name: "退出登录" }).click();
  await page.waitForURL("**/login", { timeout: 15_000 });
}

export async function createRecipeViaUi(
  page: Page,
  name: string,
  ingredients: string[],
  steps: string[]
): Promise<void> {
  await page.goto("/recipes");
  await expect(page.getByRole("button", { name: "手动新建" })).toBeVisible();
  await page.getByRole("button", { name: "手动新建" }).click();
  await page.locator("fieldset", { hasText: "菜名" }).first().locator("input").fill(name);
  await page.locator("fieldset", { hasText: "食材" }).first().locator("textarea").fill(ingredients.join("\n"));
  const stepInputs = page.getByPlaceholder("这一步做什么...");
  for (let i = 0; i < steps.length; i++) {
    if (i > 0) {
      await page.getByRole("button", { name: "添加步骤" }).click();
    }
    await stepInputs.nth(i).fill(steps[i]!);
  }
  await page.getByRole("button", { name: "保存菜谱" }).click();
  await expect(page.getByText(name).first()).toBeVisible();
}
