"use client";

import { useCallback } from "react";
import { useLocale as useNextIntlLocale } from "next-intl";
import { useRouter } from "next/navigation";
import { LOCALE_STORAGE_KEY, type SupportedLocale } from "@/i18n";

export function useLocale() {
  const locale = useNextIntlLocale() as SupportedLocale;
  const router = useRouter();

  const setLocale = useCallback(
    (lang: SupportedLocale) => {
      document.cookie = `${LOCALE_STORAGE_KEY}=${lang};path=/;max-age=31536000;SameSite=Lax`;
      localStorage.setItem(LOCALE_STORAGE_KEY, lang);
      router.refresh();
    },
    [router]
  );

  return { locale, setLocale } as const;
}