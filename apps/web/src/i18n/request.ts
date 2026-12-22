import { getRequestConfig } from "next-intl/server";
import { cookies } from "next/headers";
import { LOCALE_STORAGE_KEY, SUPPORTED_LOCALES, DEFAULT_LOCALE } from ".";

export default getRequestConfig(async () => {
  const store = await cookies();
  const cookieLocale = store.get(LOCALE_STORAGE_KEY)?.value;
  const locale =
    cookieLocale && SUPPORTED_LOCALES.includes(cookieLocale as never)
      ? cookieLocale
      : DEFAULT_LOCALE;

  return {
    locale,
    messages: (await import(`../../messages/${locale}.json`)).default
  };
});
