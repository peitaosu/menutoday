"use client";

import { useLocale } from "@/hooks/useLocale";
import { LOCALE_LABELS, SUPPORTED_LOCALES } from "@/i18n";
import { useTranslations } from "next-intl";

export function LanguageSwitcher({ className }: { className?: string }) {
  const { locale, setLocale } = useLocale();
  const t = useTranslations();
  return (
    <div role="group" aria-label={t("common.language")} className={`join ${className ?? ""}`}>
      {SUPPORTED_LOCALES.map((lang) => (
        <button
          key={lang}
          type="button"
          lang={lang}
          aria-pressed={locale === lang}
          onClick={() => setLocale(lang)}
          className={`join-item btn btn-xs ${
            locale === lang ? "btn-primary" : "btn-ghost"
          }`}
        >
          {LOCALE_LABELS[lang]}
        </button>
      ))}
    </div>
  );
}