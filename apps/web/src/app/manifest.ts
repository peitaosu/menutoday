import type { MetadataRoute } from "next";
import { getTranslations } from "next-intl/server";

export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const t = await getTranslations();
  return {
    name: t("app.title"),
    short_name: t("app.app_short_name"),
    description: t("app.description"),
    start_url: "/",
    display: "standalone",
    icons: [{ src: "/pizza.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }],
    background_color: "#faf8f5",
    theme_color: "#e94b2c"
  };
}
