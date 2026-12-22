export const LOCALE_STORAGE_KEY = "menu_today.locale";
export const SUPPORTED_LOCALES = ["zh", "en"] as const;
export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];
export const DEFAULT_LOCALE: SupportedLocale = "zh";

export const LOCALE_LABELS: Record<SupportedLocale, string> = {
  zh: "中文",
  en: "English"
};

export function isSupportedLocale(value: string | undefined | null): value is SupportedLocale {
  return value === "zh" || value === "en";
}
