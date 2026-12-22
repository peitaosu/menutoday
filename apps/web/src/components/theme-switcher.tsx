"use client";

import React, { useEffect, useState } from "react";
import { useTranslations } from "next-intl";

const STORAGE_KEY = "menu_today.theme";

const THEME_KEYS = {
  "": "system",
  "editorial-tomato": "editorial_tomato",
  "editorial-tomato-dark": "editorial_tomato_dark",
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
  "editorial-yuzu": "editorial_yuzu",
  "editorial-yuzu-dark": "editorial_yuzu_dark",
  "editorial-strawberry": "editorial_strawberry",
  "editorial-strawberry-dark": "editorial_strawberry_dark",
  "editorial-blueberry": "editorial_blueberry",
  "editorial-blueberry-dark": "editorial_blueberry_dark",
  "editorial-taro": "editorial_taro",
  "editorial-taro-dark": "editorial_taro_dark",
  "editorial-mint": "editorial_mint",
  "editorial-mint-dark": "editorial_mint_dark",
  "editorial-peach": "editorial_peach",
  "editorial-peach-dark": "editorial_peach_dark",
  "editorial-sesame": "editorial_sesame",
  "editorial-sesame-dark": "editorial_sesame_dark",
  "editorial-pistachio": "editorial_pistachio",
  "editorial-pistachio-dark": "editorial_pistachio_dark",
  "editorial-seasalt": "editorial_seasalt",
  "editorial-seasalt-dark": "editorial_seasalt_dark",
  "editorial-caramel": "editorial_caramel",
  "editorial-caramel-dark": "editorial_caramel_dark",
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