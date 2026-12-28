import { expect, test } from "@playwright/test";
import { signUpAndCreateFamily, uniqueSuffix } from "./helpers.js";

test.describe("settings preferences and backup", () => {
  test("previews light and dark palettes, restores the selection and returns to system colors", async ({ page }) => {
    await signUpAndCreateFamily(page, `主题家${uniqueSuffix()}`);
    await page.goto("/settings");
    const picker = page.locator("summary", { hasText: "选择主题" });
    await picker.click();
    const palettes = new Set<string>();
    for (const name of ["茶室", "市集", "烘焙坊", "晚宴"]) {
      await page.getByRole("button", { name, exact: true }).click();
      const group = page.getByRole("radiogroup", { name });
      await expect(group.getByRole("radio")).toHaveCount(16);
      const previews = await group.locator("[data-theme]").evaluateAll((tiles) =>
        tiles.map((tile) => ({
          mode: getComputedStyle(tile).colorScheme,
          paper: getComputedStyle(tile).backgroundColor,
          primary: getComputedStyle(tile.querySelector(".bg-primary")!).backgroundColor
        }))
      );
      for (const [index, preview] of previews.entries()) {
        expect(preview.mode).toBe(index % 2 === 0 ? "light" : "dark");
        palettes.add(`${preview.paper}:${preview.primary}`);
      }
    }
    expect(palettes.size).toBe(64);
    const root = page.locator("html");
    await expect(root).not.toHaveAttribute("data-theme");
    await page.getByText("鱼子酱·夜", { exact: true }).click();
    await expect(root).toHaveAttribute("data-theme", "supper-caviar-dark");
    await expect(root).toHaveCSS("color-scheme", "dark");
    await page.reload();
    await expect(picker).toContainText("鱼子酱·夜");
    await picker.click();
    await expect(page.getByRole("radio", { name: "鱼子酱·夜" })).toBeChecked();
    await page.getByRole("button", { name: "编辑部", exact: true }).click();
    await page.getByText("抹茶", { exact: true }).click();
    await expect(root).toHaveAttribute("data-theme", "editorial-matcha");
    await page.getByRole("button", { name: "跟随系统", exact: true }).click();
    await page.emulateMedia({ colorScheme: "dark" });
    await page.reload();
    await expect(picker).toContainText("跟随系统");
    await expect(root).not.toHaveAttribute("data-theme");
    await expect(root).toHaveCSS("color-scheme", "dark");
  });

  test("saves household preferences and survives a reload", async ({ page }) => {
    const tag = uniqueSuffix();
    await signUpAndCreateFamily(page, `偏好家${tag}`);

    await page.goto("/settings");
    await expect(page.getByText("偏好、忌口与目标")).toBeVisible();

    const avoidDaysInput = page.locator("label.fieldset", { hasText: "近期不重样天数" }).locator("input");
    await avoidDaysInput.fill("7");
    const kcalInput = page.locator("label.fieldset", { hasText: "每日能量目标" }).locator("input");
    await kcalInput.fill("2200");
    const saved = page.waitForResponse(
      (res) => res.url().includes("/api/settings") && res.request().method() === "PUT"
    );
    await page.getByRole("button", { name: "保存设置" }).click();
    expect((await saved).ok()).toBe(true);
    await page.reload();
    await expect(page.locator("label.fieldset", { hasText: "近期不重样天数" }).locator("input")).toHaveValue("7");
    await expect(page.locator("label.fieldset", { hasText: "每日能量目标" }).locator("input")).toHaveValue("2200");
  });

  test("keeps a draft across avatar refetches and compares it with conflicting revisions", async ({ page }) => {
    await signUpAndCreateFamily(page, `Household ${uniqueSuffix()}`);
    await page.goto("/settings");
    const days = page.getByLabel("近期不重样天数");
    const save = page.getByRole("button", { name: "保存设置" });
    const conflict = page.getByRole("form", { name: "偏好、忌口与目标" }).getByRole("alert");
    await days.fill("7");
    const original = await (await page.request.get("/api/settings")).json();
    const changed = await page.request.put("/api/settings", {
      data: { ...original.settings, updated_at: original.updated_at, avoid_days: 12 }
    });
    expect(changed.ok()).toBe(true);
    await page.getByRole("button", { name: "更换头像" }).click();
    const avatar = page.getByRole("button", { name: "头像：micah" });
    await avatar.click();
    await expect(avatar).toHaveAttribute("aria-pressed", "true");
    await expect(days).toHaveValue("7");
    await expect(conflict).toContainText("你的草稿：7");
    await expect(conflict).toContainText("已保存：12");
    await expect(save).toBeDisabled();
    const reload = page.getByRole("button", { name: "放弃草稿并重新加载" });
    await reload.click();
    await expect(days).toHaveValue("12");
    await expect(reload).toHaveCount(0);

    const latest = await changed.json();
    await days.fill("3");
    const concurrent = await page.request.put("/api/settings", {
      data: { ...latest.settings, updated_at: latest.updated_at, avoid_days: 9 }
    });
    expect(concurrent.ok()).toBe(true);
    const write = page.waitForResponse((res) => res.url().endsWith("/api/settings") && res.request().method() === "PUT");
    await save.click();
    const response = await write;
    expect(response.request().postDataJSON().updated_at).toBe(latest.updated_at);
    expect(response.status()).toBe(409);
    await expect(conflict).toContainText("已保存：9");
    await expect(days).toHaveValue("3");
    await reload.click();
    await expect(days).toHaveValue("9");
  });

  test("requires a full location, preserves real zeroes and clears all three fields together", async ({ page }) => {
    await signUpAndCreateFamily(page, `Household ${uniqueSuffix()}`);
    await page.goto("/settings");
    const city = page.getByLabel("所在城市");
    const latitude = page.getByLabel("纬度");
    const longitude = page.getByLabel("经度");
    const save = page.getByRole("button", { name: "保存设置" });
    await city.fill("Origin");
    await expect(page.getByRole("form", { name: "偏好、忌口与目标" }).getByRole("alert")).toContainText("请填写城市");
    await expect(save).toBeDisabled();
    await latitude.fill("0");
    await expect(save).toBeDisabled();
    await longitude.fill("181");
    await expect(save).toBeDisabled();
    await longitude.fill("0");
    await latitude.fill("-91");
    await expect(save).toBeDisabled();
    await latitude.fill("0");
    await city.fill(" ");
    await expect(save).toBeDisabled();
    await city.fill("Origin");
    await expect(save).toBeEnabled();
    const saved = page.waitForResponse((res) => res.url().endsWith("/api/settings") && res.request().method() === "PUT");
    await longitude.press("Enter");
    expect((await saved).ok()).toBe(true);
    await expect(save).toBeDisabled();
    await page.reload();
    await expect(city).toHaveValue("Origin");
    await expect(latitude).toHaveValue("0");
    await expect(longitude).toHaveValue("0");
    await city.clear();
    await latitude.clear();
    await expect(save).toBeDisabled();
    await longitude.clear();
    await save.click();
    await expect(save).toBeDisabled();
    await expect.poll(async () => (await (await page.request.get("/api/settings")).json()).settings.location).toBeNull();
  });

  test("supports narrow settings navigation, pressed choices and confirmed pantry deletion", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await signUpAndCreateFamily(page, `Household ${uniqueSuffix()}`);
    await page.goto("/settings");
    const nuts = page.getByRole("button", { name: "坚果", exact: true });
    await expect(nuts).toHaveAttribute("aria-pressed", "false");
    await nuts.press("Space");
    await expect(nuts).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("navigation", { name: "设置分区" }).getByRole("link", { name: "常备食材" }).click();
    await expect(page).toHaveURL(/#pantry$/);
    await expect(page.getByRole("heading", { name: "家里常备食材" })).toBeInViewport();
    const item = "Lentils".repeat(12);
    const food = page.getByRole("textbox", { name: "食材名", exact: true });
    await food.fill(item);
    await food.press("Enter");
    const remove = page.getByRole("button", { name: `移除${item}` });
    await expect(remove).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await remove.click();
    await expect(page.getByRole("heading", { name: "移除这项常备食材？" })).toBeVisible();
    await page.getByRole("button", { name: "取消", exact: true }).click();
    await expect(remove).toBeVisible();
    await remove.click();
    await page.getByRole("button", { name: "删除", exact: true }).click();
    await expect(remove).toHaveCount(0);
  });

  test("exports a portable backup archive as a download", async ({ page }) => {
    const tag = uniqueSuffix();
    await signUpAndCreateFamily(page, `备份家${tag}`);

    await page.goto("/settings");
    await expect(page.getByText("数据备份与恢复")).toBeVisible();

    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "导出 .tar.zst 备份" }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^menutoday-\d{8}-\d{6}\.tar\.zst$/);
    await expect(page.getByText(/已导出 menutoday-/)).toBeVisible({ timeout: 15_000 });
  });
});
