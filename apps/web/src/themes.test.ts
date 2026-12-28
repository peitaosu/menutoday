import { readFileSync } from "node:fs";
import { compile } from "tailwindcss";
import { expect, it } from "vitest";
import themePlugin from "./app/theme-plugin.mjs";
import { SUPPORTED_LOCALES } from "./i18n";
import { collections, themes } from "./themes";

it.each(SUPPORTED_LOCALES)("matches the %s theme labels exactly", (locale) => {
  const file = new URL(`../messages/${locale}.json`, import.meta.url);
  const { theme: messages } = JSON.parse(readFileSync(file, "utf8"));
  const keys = new Set(["choose", "system", "dark", ...collections.map(({ key }) => key), ...themes.map(({ key }) => key)]);
  expect(new Set(Object.keys(messages))).toEqual(keys);
  expect(messages.dark).toContain("{name}");
});

it("registers every saved theme ID once and preserves the system palettes", async () => {
  const compiler = await compile('@plugin "./theme-plugin.mjs";', {
    loadModule: async (path, base) => ({ path, base, module: themePlugin })
  });
  const css = compiler.build([]);
  const rules = [...css.matchAll(/\[data-theme="([^"]+)"\]\s*\{([^}]+)\}/g)];
  const ids = themes.map(({ key, dark }) => key.replace("_", "-") + (dark ? "-dark" : ""));
  expect(new Set(ids).size).toBe(99);
  expect(ids).toHaveLength(99);
  expect(rules.map(([, id]) => id)).toEqual(ids);
  for (const [, id, body] of rules) {
    const dark = id.endsWith("-dark") || id === "coffee";
    expect(body).toContain(`color-scheme: ${dark ? "dark" : "light"};`);
    expect(body).toContain("--color-primary:");
    expect(body).toContain("--color-base-100:");
  }
  expect(css).toMatch(/:where\(:root\)[^{]*\[data-theme="editorial-tomato"\]/);
  const systemDark = css.match(/@media \(prefers-color-scheme: dark\)\s*\{\s*:root:not\(\[data-theme\]\)\s*\{([^}]+)\}/);
  const tomatoDark = rules.find(([, id]) => id === "editorial-tomato-dark");
  expect(systemDark).not.toBeNull();
  expect(systemDark?.[1].replaceAll(/\s/g, "")).toEqual(tomatoDark?.[2].replaceAll(/\s/g, ""));
});

it("applies shared styles to every four-color collection", () => {
  const css = readFileSync(new URL("./app/collections.css", import.meta.url), "utf8");
  const groups = collections.filter(({ themes }) => "palette" in themes[0] && Array.isArray(themes[0].palette.light));
  const selectors = [...css.matchAll(/\[data-theme\^="(\w+)-"\]/g)].map(([, key]) => key);
  expect(selectors.sort()).toEqual([...groups, ...groups].map(({ key }) => key).sort());
});
