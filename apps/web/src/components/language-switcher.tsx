"use client";

import { useLocale } from "@/hooks/useLocale";
import { LOCALE_LABELS, SUPPORTED_LOCALES } from "@/i18n";

export function LanguageSwitcher({ className }: { className?: string }) {
  const { locale, setLocale } = useLocale();
  return (
    <div className={`join ${className ?? ""}`}>
      {SUPPORTED_LOCALES.map((lang) => (
        <button
          key={lang}
          type="button"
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