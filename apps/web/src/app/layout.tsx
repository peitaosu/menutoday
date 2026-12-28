import type { Metadata, Viewport } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getTranslations } from "next-intl/server";
import "./globals.css";
import { Providers } from "@/components/providers";
import { AppShell } from "@/components/app-shell";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return {
    title: t("app.title"),
    description: t("app.description"),
    manifest: "/manifest.webmanifest"
  };
}

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#faf8f5" },
    { media: "(prefers-color-scheme: dark)", color: "#1b1512" }
  ]
};

const themeBootstrap = `try{const t=localStorage.getItem("menu_today.theme");if(t)document.documentElement.dataset.theme=t}catch(e){}`;

export default async function RootLayout({
  children
}: {
  children: React.ReactNode;
}) {
  const locale = await getLocale();

  return (
    <html
      lang={locale === "zh" ? "zh-CN" : locale}
      className="scroll-pt-20 scroll-pb-[calc(5rem+env(safe-area-inset-bottom))] short:scroll-pt-4"
      suppressHydrationWarning
    >
      <body className="bg-base-100 text-base-content wrap-anywhere">
        <script dangerouslySetInnerHTML={{ __html: themeBootstrap }} />
        <NextIntlClientProvider>
          <Providers>
            <AppShell>{children}</AppShell>
          </Providers>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
