import { expect, test } from "@playwright/test";
import { themes } from "../apps/web/src/themes.js";
import { checkBounds, openLogin, signUpAndCreateFamily, signUpOnly, uniqueSuffix } from "./helpers.js";

test("reflows household tasks with long names and both languages", async ({ page, context, baseURL, isMobile }, testInfo) => {
  test.setTimeout(60_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await signUpAndCreateFamily(page, `Kitchen${uniqueSuffix().repeat(3)}`);
  const name = "FamilyRecipe".repeat(6);
  const recipe = await page.request.post("/api/recipes", {
    data: {
      name,
      dish_role: "soup",
      ingredients: [{ raw_name: "Ingredient".repeat(5), raw_amount_text: "2 pieces", raw_unit: "pieces" }],
      payload: { steps: [{ step_no: 1, instruction: "Mix thoroughly. ".repeat(40), timer_seconds: 120 }] }
    }
  });
  expect(recipe.status()).toBe(201);
  const { id } = await recipe.json();
  const href = await page.locator('nav a[href^="/menu/"]:visible').getAttribute("href");
  const date = href!.split("/")[2];
  const menu = await page.request.put(`/api/menu/${date}`, { data: { slots: { dinner: [{ recipe_id: id }] } } });
  expect(menu.ok()).toBe(true);
  const shared = await page.request.put(`/api/menu/${date}/share`, { data: { action: "create", expires_in_hours: 168 } });
  expect(shared.ok()).toBe(true);
  const invite = await page.request.post("/api/families/invitations", { data: { expires_in_hours: null } });
  expect(invite.ok()).toBe(true);
  const sharePath = `/s/${(await shared.json()).share.token}`;
  const invitePath = `/join/${(await invite.json()).token}`;
  const sizes: Record<string, { width: number; height: number }[]> = {
    desktop: [{ width: 1920, height: 1080 }, { width: 1024, height: 568 }, { width: 1024, height: 400 }],
    tablet: [{ width: 1024, height: 768 }, { width: 320, height: 568 }, { width: 768, height: 1024 }],
    phone: [{ width: 640, height: 360 }, { width: 320, height: 568 }],
    android: [{ width: 320, height: 568 }, { width: 568, height: 320 }]
  };
  const original = page.viewportSize()!;
  for (const lang of ["zh", "en"]) {
    await context.addCookies([{ name: "menu_today.locale", value: lang, url: baseURL! }]);
    const routes = ["/", `/menu/${date}`, "/log", "/review", "/assistant", "/settings", "/capture", "/recipes", `/recipes/${id}`, sharePath, invitePath];
    for (const route of routes) {
      await page.setViewportSize(original);
      await page.goto(route);
      await expect(page.locator("html")).toHaveAttribute("lang", lang === "zh" ? "zh-CN" : "en");
      await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
      if (route === "/") await expect(page.locator(`a[href="/recipes/${id}"]`)).toBeVisible();
      if (route.startsWith("/menu/")) await expect(page.locator("#shopping input")).toBeVisible();
      if (route === "/recipes") await expect(page.getByRole("link", { name: new RegExp(name) })).toBeVisible();
      if (route === sharePath) await expect(page.getByText(name)).toBeVisible();
      if (route === "/settings") await page.locator("main summary").click();
      await checkBounds(page, `${lang} ${route}`);
      for (const size of sizes[testInfo.project.name]) {
        await page.setViewportSize(size);
        await checkBounds(page, `${lang} ${route}`);
      }
      if (route === sharePath || route === invitePath) continue;
      const nav = page.locator("header nav a:visible, nav.dock a:visible");
      await expect(nav).toHaveCount(7);
      await expect(page.locator('nav a[aria-current="page"]:visible')).toHaveCount(route === "/settings" ? 0 : 1);
      if (isMobile) {
        const heights = await nav.evaluateAll((items) => items.map((item) => item.getBoundingClientRect().height));
        expect(Math.min(...heights)).toBeGreaterThanOrEqual(44);
      }
      if (route === "/recipes") {
        const listHeight = await page.getByRole("region").evaluate((el) => el.clientHeight);
        expect.soft(listHeight, `${lang} visible results area`).toBeGreaterThanOrEqual(96);
        const card = page.getByRole("link", { name: new RegExp(name) });
        await card.scrollIntoViewIfNeeded();
        await expect(card).toBeInViewport({ ratio: 1 });
        await page.getByRole("button", { name: lang === "en" ? "New manually" : "手动新建" }).click();
        await expect(page.getByRole("dialog")).toBeVisible();
        await checkBounds(page, `${lang} editor`);
        await page.locator("dialog button[type=submit]").scrollIntoViewIfNeeded();
        await expect(page.locator("dialog button[type=submit]")).toBeInViewport({ ratio: 1 });
      }
      if (route === `/recipes/${id}`) {
        await page.getByRole("button", { name: lang === "en" ? "Start cook mode" : "进入做饭模式" }).click();
        await page.getByRole("button", { name: /放大步骤文字|Increase instruction text size/ }).click();
        await page.getByRole("button", { name: /启动计时|Start timer/ }).click();
        await checkBounds(page, `${lang} cooking`);
        await expect(page.locator("dialog footer")).toBeInViewport({ ratio: 1 });
      }
    }
  }
});

test("fits sign-up and onboarding controls on narrow screens", async ({ page, context, baseURL }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openLogin(page, "signin");
  await checkBounds(page, "sign-in");
  const email = page.locator('input[name="email"]');
  const hint = page.locator("#email-hint");
  await expect(hint).toHaveCSS("display", "none");
  await email.fill("invalid");
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await expect(hint).toBeVisible();
  await email.fill("member@example.com");
  await expect(hint).toHaveCSS("display", "none");
  await openLogin(page, "signup");
  await checkBounds(page, "signup");
  await signUpOnly(page);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await checkBounds(page, "onboarding");
  await context.addCookies([{ name: "menu_today.locale", value: "en", url: baseURL! }]);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  for (const size of [{ width: 320, height: 568 }, { width: 568, height: 320 }, { width: 768, height: 1024 }]) {
    await page.setViewportSize(size);
    await checkBounds(page, "onboarding");
  }
});

test("navigates every header and dock destination with visible labels and usable targets", async ({ page, context, baseURL, hasTouch }, testInfo) => {
  await signUpAndCreateFamily(page, `Navigation ${uniqueSuffix()}`);
  const original = page.viewportSize()!;
  const nav = page.locator("header nav a:visible, nav.dock a:visible");
  for (const lang of ["zh", "en"]) {
    await context.addCookies([{ name: "menu_today.locale", value: lang, url: baseURL! }]);
    if (lang === "en") await page.setViewportSize({ width: original.width < 500 ? 320 : 1024, height: 568 });
    if (lang === "zh" && testInfo.project.name === "android") await page.setViewportSize({ width: 568, height: 320 });
    await page.goto("/");
    await expect(nav).toHaveCount(7);
    if (page.viewportSize()!.height < 480) {
      await expect(page.locator("header").first()).toHaveCSS("position", "static");
      await expect(page.locator("nav.dock a").first()).toHaveCSS("flex-direction", "row");
      await expect(page.locator("html")).toHaveCSS("scroll-padding-top", "16px");
    }
    const menu = await page.locator('nav a[href^="/menu/"]:visible').getAttribute("href");
    const paths = [menu, "/capture", "/recipes", "/log", "/review", "/assistant", "/"];
    const labels = lang === "zh"
      ? ["菜单", "收录", "菜谱", "记录", "回顾", "饭搭子", "今日"]
      : ["Menu", "Capture", "Recipes", "Log", "Review", "Meal buddy", "Today"];
    for (const [index, path] of paths.entries()) {
      const link = nav.filter({ hasText: labels[index] });
      await expect(link).toHaveAttribute("href", path!);
      await expect(link.locator("span")).toBeVisible();
      await expect(link).toBeInViewport({ ratio: 1 });
      const box = await link.boundingBox();
      expect(Math.min(box!.width, box!.height)).toBeGreaterThanOrEqual(44);
      if (hasTouch) await link.tap();
      else await link.press("Enter");
      await expect(page).toHaveURL((url) => url.pathname === path);
      await expect(link).toHaveAttribute("aria-current", "page");
      await expect(page.locator("main h1:visible").first()).toBeInViewport();
    }
    await page.locator('main a[href$="#shopping"]').click();
    await expect(page.locator("#shopping")).toBeFocused();
    await expect(page.locator("#shopping-title")).toBeInViewport({ ratio: 1 });
    await page.locator('header > a[href="/"]').click();
    await expect(page).toHaveURL("/");
  }
});

test("supports keyboard shortcuts and lands each settings jump clear of fixed navigation", async ({ page }) => {
  await signUpAndCreateFamily(page, "Settings navigation");
  const skip = page.locator('a[href="#main"]');
  await skip.press("Enter");
  await expect(page.getByRole("main")).toBeFocused();
  const account = page.locator("header summary");
  await account.press("Enter");
  const settings = page.locator('header a[href="/settings"]');
  await settings.press("Escape");
  await expect(settings).toBeHidden();
  await expect(account).toBeFocused();
  await account.click();
  await settings.click();
  await expect(page).toHaveURL("/settings");
  await expect(settings).toBeHidden();
  const sections = ["appearance", "preferences", "pantry", "aliases", "memories", "backup", "family"];
  for (const id of sections) {
    await page.locator(`main nav a[href="#${id}"]`).click();
    await expect(page).toHaveURL(`/settings#${id}`);
    const heading = page.locator(`#${id} h2`).first();
    await expect(heading).toBeInViewport({ ratio: 1 });
    await expect.poll(() => heading.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
    })).toBe(true);
  }
  await account.click();
  await expect(settings).toHaveAttribute("aria-current", "page");
  await settings.click();
  await expect(settings).toBeHidden();
  await expect(page).toHaveURL("/settings");
});

test("keeps recipe filters and account actions available across navigation breakpoints", async ({ page }) => {
  const original = page.viewportSize()!;
  await signUpAndCreateFamily(page, "Shared tablet");
  await page.goto("/recipes?q=tofu");
  const search = page.getByRole("searchbox");
  const account = page.locator("header summary");
  const signOut = page.getByRole("button", { name: "退出登录" });
  for (const width of [767, 768, 820, 1024, 820]) {
    await page.setViewportSize({ width, height: 820 });
    await expect(search).toHaveValue("tofu");
    await expect(page.locator("header nav a:visible")).toHaveCount(width < 1024 ? 2 : 7);
    await expect(page.locator('nav a[href="/recipes"][aria-current="page"]:visible')).toHaveCount(1);
    await expect(account).toBeInViewport();
  }
  await page.setViewportSize(original);
  await account.click();
  await expect(signOut).toBeVisible();
  await checkBounds(page, "account menu");
  const labels = await page.locator("header .dropdown-content li > :is(a, button)").evaluateAll((items) =>
    items.map((item) => {
      const range = document.createRange();
      range.selectNodeContents(item);
      const text = range.getBoundingClientRect();
      const row = item.getBoundingClientRect();
      return { left: text.left, offset: (text.top + text.bottom - row.top - row.bottom) / 2 };
    })
  );
  expect(labels).toHaveLength(2);
  expect(labels[0].left).toBeCloseTo(labels[1].left);
  for (const label of labels) expect(Math.abs(label.offset)).toBeLessThanOrEqual(2);
  await page.getByRole("heading", { name: "菜谱库" }).click();
  await expect(signOut).toBeHidden();
  await account.click();
  await signOut.click();
  await expect(page).toHaveURL(/\/login$/);
});

test("keeps cancel first and restores keyboard focus after Escape", async ({ page }) => {
  await signUpAndCreateFamily(page, "Dialog testing");
  const date = "2032-10-12";
  const created = await page.request.put(`/api/menu/${date}`, { data: { servings_scale: 1 } });
  expect(created.ok()).toBe(true);
  await page.goto(`/menu/${date}`);
  const opener = page.getByRole("button", { name: "丢弃菜单", exact: true });
  await opener.focus();
  await opener.press("Enter");
  const modal = page.getByRole("dialog", { name: `丢弃 ${date} 的菜单？` });
  await expect(modal.getByRole("button", { name: "取消" })).toBeFocused();
  await checkBounds(page, "confirmation");
  await page.keyboard.press("Escape");
  await expect(modal).toBeHidden();
  await expect(opener).toBeFocused();
  await expect(opener).toBeEnabled();
});

test("renders legible normal-size primary actions in every theme", async ({ page }) => {
  await page.goto("/login");
  const failures = await page.evaluate((ids) => {
    const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const label = document.createElement("button");
    label.className = "btn btn-primary";
    const accent = document.createElement("span");
    accent.className = "text-primary bg-base-100";
    document.body.append(label, accent);
    const luminance = (color: string) => {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      const rgb = Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3), (channel) => {
        const c = channel / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
    };
    label.style.transition = "none";
    const errors: string[] = [];
    for (const id of ids) {
      document.documentElement.dataset.theme = id;
      for (const element of [label, accent]) {
        const style = getComputedStyle(element);
        const a = luminance(style.backgroundColor);
        const b = luminance(style.color);
        const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        if (ratio < 4.5) errors.push(`${id} ${element.className}: ${ratio.toFixed(2)}`);
      }
    }
    return errors;
  }, themes.map(({ value }) => value));
  expect(failures).toEqual([]);
});
