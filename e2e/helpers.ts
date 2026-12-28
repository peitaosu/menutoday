import { expect, type Page } from "@playwright/test";

export async function checkBounds(page: Page, state: string) {
  const failures = await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(requestAnimationFrame);
    const errors = new Set<string>();
    const root = document.documentElement;
    const scope = document.querySelector("dialog[open], details[open] > .dropdown-content") ?? document.body;
    if (root.scrollWidth > root.clientWidth + 1) errors.add(`page width ${root.scrollWidth}`);
    for (const el of [scope, ...scope.querySelectorAll("*")]) {
      if (!(el instanceof HTMLElement) || !el.getClientRects().length || el.closest(".sr-only")) continue;
      const style = getComputedStyle(el);
      if (style.visibility !== "visible") continue;
      const rect = el.getBoundingClientRect();
      const report = (issue: string) => {
        const text = el.innerText.trim().replace(/\s+/g, " ").slice(0, 22);
        errors.add(`${el.localName}.${el.classList[0] ?? el.id} ${text}: ${issue}`);
      };
      if (rect.left < -1 || rect.right > root.clientWidth + 1) report("outside viewport");
      if (style.position === "fixed" && (rect.top < -1 || rect.bottom > root.clientHeight + 1)) report("outside height");
      const parent = el.parentElement;
      if (parent && ["static", "relative"].includes(style.position) && !el.matches("legend") && !el.closest(".truncate, [class*='line-clamp-']")) {
        const layout = getComputedStyle(parent);
        if (layout.display.includes("grid") || layout.display.includes("flex")) {
          const box = parent.getBoundingClientRect();
          const left = box.left + parseFloat(layout.paddingLeft);
          const right = box.right - parseFloat(layout.paddingRight);
          if (rect.left < left - 1 || rect.right > right + 1) report(`exceeds ${parent.classList[0]} width`);
        }
      }
      if (!el.clientWidth || !el.clientHeight || el.matches("input,textarea,select,.truncate,[class*='line-clamp-']")) continue;
      if (el.scrollWidth > el.clientWidth + 1) report(`width ${el.scrollWidth}/${el.clientWidth}`);
      if (el.scrollHeight > el.clientHeight + 1 && !["auto", "scroll"].includes(style.overflowY)) {
        report(`height ${el.scrollHeight}/${el.clientHeight}`);
      }
    }
    return [...errors];
  });
  const { width, height } = page.viewportSize()!;
  expect.soft(failures, `${state} ${width}×${height}`).toEqual([]);
}

export function uniqueSuffix(): string {
  return `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
}

export function uniqueEmail(prefix: string): string {
  return `${prefix}-${uniqueSuffix()}@e2e.local`;
}

export async function openLogin(page: Page, mode: "signin" | "signup"): Promise<void> {
  const health = page.waitForResponse("**/api/health");
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "menutoday", exact: true })).toBeVisible();
  const response = await health;
  expect(response.ok()).toBe(true);
  const { bootstrap_complete } = await response.json();
  const initial = bootstrap_complete ? "登录" : "创建成员账号";
  await expect(page.getByRole("button", { name: initial, exact: true })).toBeVisible();
  if (mode === "signup" && bootstrap_complete) {
    await page.getByRole("button", { name: "新增家庭成员？点击注册" }).click();
  }
  if (mode === "signin" && !bootstrap_complete) {
    await page.getByRole("button", { name: "已有账号？返回登录" }).click();
  }
}

export async function signUpAndCreateFamily(page: Page, familyName: string): Promise<string> {
  const email = await signUpOnly(page);
  await page.getByPlaceholder("家庭名称，例如：张家").fill(familyName);
  await page.getByRole("button", { name: "创建家庭" }).click();
  await page.waitForURL((url) => url.pathname === "/", { timeout: 20_000 });
  await expect(page.getByRole("heading", { name: "今日菜单" })).toBeVisible();
  return email;
}

export async function signUpOnly(page: Page): Promise<string> {
  await openLogin(page, "signup");
  const email = uniqueEmail("member");
  await page.getByPlaceholder("例如：Supe").fill(`成员${uniqueSuffix()}`);
  await page.getByPlaceholder("name@example.com").fill(email);
  await page.getByPlaceholder("至少 6 位").fill("secret123");
  await page.getByRole("button", { name: "创建成员账号" }).click();
  await page.waitForURL("**/onboarding");
  return email;
}

export async function signOut(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "今日菜单" })).toBeVisible();
  await page.locator("header summary").click();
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
  const ingredientNames = page.getByPlaceholder("食材名");
  const ingredientQuantities = page.getByLabel("数量");
  const ingredientUnits = page.getByLabel("单位");
  for (let i = 0; i < ingredients.length; i++) {
    if (i > 0) {
      await page.getByRole("button", { name: "添加食材" }).click();
    }
    const raw = ingredients[i]!;
    const toTasteMatch = raw.match(/^(.+?)\s+(?:适量|少许|to taste)$/i);
    if (toTasteMatch) {
      await ingredientNames.nth(i).fill(toTasteMatch[1]!);
      await ingredientUnits.nth(i).selectOption("");
      continue;
    }
    const structuredMatch = raw.match(/^(.+?)\s+(\d+(?:\.\d+)?|\.\d+)\s*(.+)$/);
    if (structuredMatch) {
      await ingredientNames.nth(i).fill(structuredMatch[1]!);
      await ingredientUnits.nth(i).selectOption(structuredMatch[3]!.trim());
      await ingredientQuantities.nth(i).fill(structuredMatch[2]!);
      continue;
    }
    await ingredientNames.nth(i).fill(raw);
    await ingredientUnits.nth(i).selectOption("");
  }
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
