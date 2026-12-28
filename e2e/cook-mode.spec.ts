import { expect, test } from "@playwright/test";
import { signUpAndCreateFamily, uniqueSuffix } from "./helpers.js";

test.beforeEach(async ({ page }) => {
  await signUpAndCreateFamily(page, `Kitchen ${uniqueSuffix()}`);
  const response = await page.request.post("/api/recipes", {
    data: {
      name: "Egg soup",
      dish_role: "soup",
      servings: 1,
      ingredients: [
        { raw_name: "Eggs", raw_amount_text: "2个", raw_unit: "个", grams: 100 },
        { raw_name: "Water", raw_amount_text: "250ml", raw_unit: "ml" },
        { raw_name: "Oil", raw_amount_text: "0.5", raw_unit: "汤匙" },
        { raw_name: "Tofu", raw_amount_text: "50g", raw_unit: "g", grams: 50 },
        { raw_name: "Pepper", raw_amount_text: "1-2 tsp", raw_unit: "tsp" },
        { raw_name: "Salt", raw_amount_text: "适量", optional: true }
      ],
      payload: {
        steps: [
          { step_no: 1, instruction: "Heat water", timer_seconds: 75 },
          { step_no: 2, instruction: "Stir gently. ".repeat(120), timer_seconds: 5 }
        ]
      }
    }
  });
  expect(response.status()).toBe(201);
  await page.goto(`/recipes/${(await response.json()).id}`);
  await expect(page.getByRole("button", { name: "进入做饭模式" })).toBeVisible();
});

test("scales servings, preserves original amounts and keeps a long step usable across layouts", async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1000 });
  await expect(page.getByText("2个 · 100g", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "增加份数" }).click();
  await expect(page.getByText("500ml", { exact: true })).toBeVisible();
  const start = page.getByRole("button", { name: "进入做饭模式" });
  await start.click();
  const dialog = page.getByRole("dialog", { name: "Egg soup" });
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate((el) => el.matches(":modal"))).toBe(true);
  await expect(dialog.getByRole("heading", { name: "步骤 1 / 2" })).toBeFocused();
  await expect(dialog.getByRole("heading", { name: "食材清单 · 2 份" })).toBeVisible();
  for (const amount of ["4个 · 200g", "500ml", "1汤匙", "100g", "原用量：1-2 tsp", "原用量：适量"]) {
    await expect(dialog.getByText(amount, { exact: true })).toBeVisible();
  }

  await page.setViewportSize({ width: 320, height: 568 });
  const disclosure = dialog.getByRole("button", { name: "食材清单 · 2 份" });
  await expect(dialog.getByText("Eggs")).toBeHidden();
  await disclosure.click();
  await expect(dialog.getByText("Eggs")).toBeVisible();
  await disclosure.click();
  const instruction = dialog.getByText("Heat water");
  const fontSize = () => instruction.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const initial = await fontSize();
  await dialog.getByRole("button", { name: "放大步骤文字" }).click();
  expect(await fontSize()).toBeGreaterThan(initial);
  await dialog.getByRole("button", { name: "下一步" }).click();
  await page.setViewportSize({ width: 568, height: 320 });
  const timer = dialog.getByRole("button", { name: "启动计时 · 0:05" });
  await timer.scrollIntoViewIfNeeded();
  await expect(timer).toBeInViewport();
  await expect(dialog.getByRole("button", { name: "上一步" })).toBeInViewport();
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(start).toBeFocused();
});

test("independent timers retain paused time and catch up when the page returns", async ({ page }) => {
  const now = Date.now();
  await page.clock.setFixedTime(new Date(now));
  await page.getByRole("button", { name: "进入做饭模式" }).click();
  const dialog = page.getByRole("dialog");
  const first = dialog.getByRole("group", { name: "步骤 1 计时" });
  const second = dialog.getByRole("group", { name: "步骤 2 计时" });
  await dialog.getByRole("button", { name: "启动计时 · 1:15" }).click();
  await page.clock.setFixedTime(new Date(now + 2500));
  await first.getByRole("button", { name: "暂停" }).click();
  await expect(first.getByRole("timer")).toHaveText("1:13");
  await dialog.getByRole("button", { name: "下一步" }).click();
  await dialog.getByRole("button", { name: "启动计时 · 0:05" }).click();
  await page.clock.setFixedTime(new Date(now + 120_000));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(second.getByRole("status")).toContainText("时间到");
  await expect(first.getByRole("status")).toContainText("已暂停");
  await expect(first.getByRole("timer")).toHaveText("1:13");
  await second.getByRole("button", { name: "关闭计时提示" }).click();
  await first.getByRole("button", { name: "继续" }).click();
  await dialog.getByRole("button", { name: "上一步" }).click();
  await page.clock.setFixedTime(new Date(now + 121_500));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(first.getByRole("timer")).toHaveText("1:11");
  await first.getByRole("button", { name: "取消计时" }).click();
  await expect(dialog.getByRole("timer")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "启动计时 · 1:15" })).toBeVisible();
});

test("reports denied and released screen locks, reacquires on return and releases on exit", async ({ page }) => {
  const locks = await page.evaluateHandle(() => {
    class ScreenLock extends EventTarget {
      released = false;
      async release() {
        this.released = true;
        this.dispatchEvent(new Event("release"));
      }
    }
    const state = { denied: true, lock: new ScreenLock() };
    Object.defineProperty(navigator, "wakeLock", {
      value: {
        async request() {
          if (state.denied) throw new DOMException("Denied", "NotAllowedError");
          state.lock = new ScreenLock();
          return state.lock;
        }
      }
    });
    return state;
  });
  await page.getByRole("button", { name: "进入做饭模式" }).click();
  const dialog = page.getByRole("dialog");
  const off = dialog.getByText("做饭模式 · 屏幕可能休眠");
  const on = dialog.getByText("做饭模式 · 屏幕常亮");
  await expect(off).toBeVisible();
  await locks.evaluate((state) => {
    state.denied = false;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(on).toBeVisible();
  await locks.evaluate((state) => state.lock.release());
  await expect(off).toBeVisible();
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(on).toBeVisible();
  await dialog.getByRole("button", { name: "退出做饭模式" }).click();
  await expect.poll(() => locks.evaluate((state) => state.lock.released)).toBe(true);
});
