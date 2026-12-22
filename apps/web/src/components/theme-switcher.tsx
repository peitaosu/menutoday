"use client";

import React, { useEffect, useState } from "react";
import { useTranslations } from "next-intl";

const STORAGE_KEY = "menu_today.theme";

const THEME_KEYS = {
  "": "system",
  "editorial-warm": "editorial_warm",
  "editorial-dark": "editorial_dark",
  "editorial-saffron": "editorial_saffron",
  "editorial-saffron-dark": "editorial_saffron_dark",
  "editorial-matcha": "editorial_matcha",
  "editorial-matcha-dark": "editorial_matcha_dark",
  "editorial-plum": "editorial_plum",
  "editorial-plum-dark": "editorial_plum_dark",
  "editorial-cocoa": "editorial_cocoa",
  "editorial-cocoa-dark": "editorial_cocoa_dark",
  "editorial-cinnabar": "editorial_cinnabar",
  "editorial-cinnabar-dark": "editorial_cinnabar_dark",
  autumn: "autumn",
  retro: "retro",
  coffee: "coffee"
} as const;

type ThemeValue = keyof typeof THEME_KEYS;

const THEMES = Object.keys(THEME_KEYS) as ThemeValue[];

export function ThemeSwitcher() {
  const [theme, setTheme] = useState<string>("");
  const t = useTranslations();

  useEffect(() => {
    setTheme(localStorage.getItem(STORAGE_KEY) ?? "");
  }, []);

  const apply = (value: string) => {
    setTheme(value);
    if (value) {
      localStorage.setItem(STORAGE_KEY, value);
      document.documentElement.dataset.theme = value;
    } else {
      localStorage.removeItem(STORAGE_KEY);
      delete document.documentElement.dataset.theme;
    }
  };

  return (
    <select
      className="select select-sm w-full"
      value={theme}
      onChange={(e) => apply(e.target.value)}
      aria-label={t("theme.choose")}
    >
      {THEMES.map((value) => (
        <option key={value} value={value}>
          {t(`theme.${THEME_KEYS[value]}`)}
        </option>
      ))}
    </select>
  );
}