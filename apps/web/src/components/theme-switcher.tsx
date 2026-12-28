"use client";

import React, { useEffect, useState } from "react";
import { Check, ChevronDown, Croissant, CupSoda, Leaf, Monitor, Utensils, Wine } from "lucide-react";
import { useTranslations } from "next-intl";
import { collections, themes } from "@/themes";

const STORAGE_KEY = "menu_today.theme";

const icons = { tea: CupSoda, market: Leaf, bakery: Croissant, supper: Wine, editorial: Utensils, classic: Utensils };

export function ThemeSwitcher() {
  const [theme, setTheme] = useState("");
  const [collection, setCollection] = useState<typeof collections[number]>(collections[0]);
  const t = useTranslations();
  const current = themes.find((item) => item.value === theme);
  const Icon = icons[collection.key];

  useEffect(() => {
    const saved = localStorage.getItem(STORAGE_KEY);
    const selected = themes.find((item) => item.value === saved);
    if (selected) {
      setTheme(selected.value);
      setCollection(selected.collection);
    }
  }, []);

  const label = (item: typeof collection.themes[number]) => {
    const name = t(`theme.${item.key}`);
    return item.dark ? t("theme.dark", { name }) : name;
  };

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
    <details className="group">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 rounded-field border border-base-300 px-3 text-sm">
        <span className="flex -space-x-1" aria-hidden="true">
          <span className="size-4 rounded-full bg-base-content" />
          <span className="size-4 rounded-full bg-primary" />
          <span className="size-4 rounded-full bg-secondary" />
        </span>
        <span className="sr-only">{t("theme.choose")}: </span>
        {current ? label(current) : t("theme.system")}
        <ChevronDown className="ml-auto size-4 group-open:rotate-180" />
      </summary>
      <div className="flex flex-wrap items-center gap-1.5 py-3">
        <button type="button" className="btn btn-sm rounded-full" aria-pressed={!theme} onClick={() => apply("")}>
          {!theme ? <Check size={14} /> : <Monitor size={14} />}
          {t("theme.system")}
        </button>
        {collections.map((item) => (
          <button
            key={item.key}
            type="button"
            className={`btn btn-sm rounded-full ${collection === item ? "btn-primary" : "btn-ghost"}`}
            aria-pressed={collection === item}
            onClick={() => setCollection(item)}
          >
            {t(`theme.${item.key}`)}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup" aria-label={t(`theme.${collection.key}`)}>
        {collection.themes.map((item) => (
          <label
            key={item.value}
            data-theme={item.value}
            className="relative flex cursor-pointer flex-col gap-2 rounded-box border border-base-300 bg-base-100 p-2.5
              hover:border-primary has-checked:ring-2 has-checked:ring-primary has-focus-visible:outline-2 has-focus-visible:outline-offset-2"
          >
            <input
              className="sr-only"
              type="radio"
              name="theme"
              value={item.value}
              checked={theme === item.value}
              onChange={() => apply(item.value)}
            />
            <span className="flex items-center gap-2 rounded-field bg-card p-1.5" aria-hidden="true">
              <span className="grid size-7 shrink-0 place-items-center rounded-field bg-primary text-primary-content">
                {theme === item.value ? <Check size={16} /> : <Icon size={16} />}
              </span>
              <span className="flex flex-1 flex-col gap-1">
                <span className="h-1 w-3/4 rounded-full bg-base-content" />
                <span className="h-1 w-1/2 rounded-full bg-base-content/30" />
              </span>
              <span className="size-5 rounded-selector bg-secondary" />
            </span>
            <span className="theme-name text-sm font-bold">{label(item)}</span>
          </label>
        ))}
      </div>
    </details>
  );
}