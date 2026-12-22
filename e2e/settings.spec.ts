import { expect, test } from "@playwright/test";
import { signUpAndCreateFamily, uniqueSuffix } from "./helpers.js";

test.describe("settings preferences and backup", () => {
  test("saves household preferences and survives a reload", async ({ page }) => {
    const tag = uniqueSuffix();
    await signUpAndCreateFamily(page, `偏好家${tag}`);

    await page.goto("/settings");
    await expect(page.getByText("偏好、忌口与目标")).toBeVisible();

    const avoidDaysInput = page.locator("label.fieldset", { hasText: "近期不重样天数" }).locator("input");
    await avoidDaysInput.fill("7");
    const kcalInput = page.locator("label.fieldset", { hasText: "每日能量目标" }).locator("input");
    await kcalInput.fill("2200");
    await page.getByRole("button", { name: "保存设置" }).click();
    await page.waitForResponse(
      (res) => res.url().includes("/api/settings") && res.request().method() === "PUT"
    );
    await page.reload();
    await expect(page.locator("label.fieldset", { hasText: "近期不重样天数" }).locator("input")).toHaveValue("7");
    await expect(page.locator("label.fieldset", { hasText: "每日能量目标" }).locator("input")).toHaveValue("2200");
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
