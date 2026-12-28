import { expect, test } from "@playwright/test";
import { checkBounds, signUpAndCreateFamily } from "./helpers.js";

const image = {
  name: "dish.png",
  mimeType: "image/png",
  buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64")
};

test.beforeEach(async ({ page }) => {
  await signUpAndCreateFamily(page, "Capture");
  await page.goto("/capture");
});

test("mobile photo-only drafts resume, update in place and require confirmation to delete", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const field = page.getByRole("textbox", { name: "菜谱文字或链接" });
  const save = page.getByRole("button", { name: "存为灵感草稿" });
  await expect(save).toBeDisabled();
  await expect(page.getByRole("button", { name: "从相册选择" })).toBeVisible();
  await expect(page.getByRole("button", { name: "粘贴文字或链接" })).toBeVisible();
  const picker = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "拍照" }).click();
  const camera = await picker;
  expect(await camera.element().getAttribute("capture")).toBe("environment");
  await camera.setFiles(image);
  const thumbnail = page.getByRole("img", { name: "图片 1" });
  await expect(thumbnail).toBeVisible();
  const source = await thumbnail.getAttribute("src");
  await save.click();
  const resume = page.getByRole("button", { name: "继续编辑" });
  await expect(resume).toBeEnabled();
  await page.reload();
  await resume.click();
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("");
  await expect(thumbnail).toHaveAttribute("src", source!);
  const notes = `${"a".repeat(185)}\nThis is a recipe`;
  await field.fill(notes);
  await page.getByRole("button", { name: "更新草稿" }).click();
  await expect(page.getByText("已保存到「还想做的菜」草稿箱。")).toBeVisible();
  await page.reload();
  await expect(resume).toHaveCount(1);
  await resume.click();
  await expect(field).toHaveValue(notes);
  await expect(thumbnail).toHaveAttribute("src", source!);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const remove = page.getByRole("button", { name: "删除", exact: true });
  await remove.click();
  await page.getByRole("button", { name: "取消", exact: true }).click();
  await expect(resume).toBeVisible();
  await remove.click();
  await page.locator(".modal").getByRole("button", { name: "删除", exact: true }).click();
  await expect(page.getByText("暂无草稿。")).toBeVisible();
});

test("overlapping uploads retain both photos and block extraction and saves until the last response", async ({ page }) => {
  const text = "Tomatoes and eggs";
  await page.getByRole("textbox", { name: "菜谱文字或链接" }).fill(text);
  const extract = page.getByRole("button", { name: "AI 提取", exact: true });
  await extract.click();
  const confirm = page.getByRole("button", { name: "确认入库" });
  await expect(confirm).toBeEnabled();
  const draft = page.getByRole("button", { name: "存为灵感草稿" });
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  let attempts = 0;
  await page.route("**/api/photos", async (route) => {
    const attempt = ++attempts;
    if (attempt === 1) await held;
    if (attempt === 2) return route.abort();
    const sha256 = String(attempt).repeat(64);
    const photo = { sha256, thumb_path: `2026/${sha256}_thumb.webp`, webp_path: `2026/${sha256}.webp`, width: 1, height: 1 };
    return route.fulfill({ status: 201, json: { photos: [photo] } });
  });
  const picker = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: /选择图片|从相册选择/ }).press("Enter");
  await (await picker).setFiles(image);
  await expect(page.getByText("正在上传 1 张图片…")).toBeVisible();
  await page.locator("input[type=file][multiple]").setInputFiles({ ...image, name: "second.png" });
  await expect(page.getByRole("alert").filter({ hasText: "second.png" })).toBeVisible();
  await page.getByRole("button", { name: "重试上传" }).click();
  await expect(page.getByRole("img", { name: "图片 1" })).toBeVisible();
  await expect(extract).toBeDisabled();
  await expect(draft).toBeDisabled();
  await expect(confirm).toBeDisabled();
  release();
  await expect(page.getByRole("img", { name: "图片 2" })).toBeVisible();
  await expect(extract).toBeEnabled();
  await expect(confirm).toBeEnabled();
  await page.getByRole("combobox", { name: "菜品角色" }).selectOption("vegetable");
  await draft.click();
  await expect(page.getByRole("button", { name: "继续编辑" })).toBeEnabled();
  await page.reload();
  await page.getByRole("button", { name: "继续编辑" }).click();
  await expect(page.getByRole("group", { name: "AI 预览" })).toBeFocused();
  await expect(page.getByRole("combobox", { name: "菜品角色" })).toHaveValue("vegetable");
  await expect(page.getByRole("textbox", { name: "菜谱文字或链接" })).toHaveValue(text);
  await expect(page.getByRole("img", { name: /图片 \d/ })).toHaveCount(2);
  const response = page.waitForResponse("**/api/capture/save");
  await confirm.click();
  const saved = await response;
  expect(saved.status()).toBe(200);
  expect((await saved.json()).photos).toHaveLength(2);
  await page.waitForURL("**/recipes/*");
  await page.goto("/capture");
  await expect(page.getByText("暂无草稿。")).toBeVisible();
});

test("keyboard comparison opens independently of choosing a preview", async ({ page }) => {
  await page.getByRole("textbox", { name: "只知道菜名？让 AI 找找" }).fill("番茄炒蛋");
  await page.getByRole("button", { name: "搜索", exact: true }).click();
  const toggle = page.getByRole("button", { name: /番茄炒蛋.*AI 知识版本/ });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.press("Space");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  const detail = page.locator(`#${await toggle.getAttribute("aria-controls")}`);
  await expect(detail).toContainText("打散鸡蛋热油炒熟后与西红柿同炒");
  await checkBounds(page, "capture comparison");
  await toggle.press("Enter");
  await expect(detail).toBeHidden();
  await page.getByRole("button", { name: "选用此版本" }).click();
  const review = page.getByRole("group", { name: "AI 预览" });
  await expect(review).toBeFocused();
  const field = page.getByRole("textbox", { name: "菜谱文字或链接" });
  await page.setViewportSize({ width: 1280, height: 800 });
  expect((await review.boundingBox())!.x).toBeGreaterThan((await field.boundingBox())!.x);
  await checkBounds(page, "split preview");
  await page.setViewportSize({ width: 360, height: 800 });
  expect((await review.boundingBox())!.y).toBeGreaterThan((await field.boundingBox())!.y);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await checkBounds(page, "stacked preview");
});
