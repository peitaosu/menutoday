import React from "react";
import type { Metadata } from "next";
import { getFormatter, getTranslations } from "next-intl/server";
import { fetchPublicShareSsr } from "@menu-today/api-client";
import type { PublicShareResponse } from "@menu-today/domain/schemas";
import { ShoppingAisles } from "@/components/shopping-aisles";

const INTERNAL_API = process.env.INTERNAL_API_URL ?? "http://127.0.0.1:3001";

async function loadPublicShare(token: string) {
  try {
    return await fetchPublicShareSsr<PublicShareResponse>(token, INTERNAL_API);
  } catch {
    return { status: 500, data: null };
  }
}

export async function generateMetadata({
  params
}: {
  params: Promise<{ token: string }>;
}): Promise<Metadata> {
  const { token } = await params;
  const t = await getTranslations();
  const { data } = await loadPublicShare(token);
  if (!data) {
    return { title: t("share.metadata_title") };
  }
  const dishNames = [
    ...data.snapshot.slots.breakfast,
    ...data.snapshot.slots.lunch,
    ...data.snapshot.slots.dinner
  ]
    .map((d) => d.name)
    .join(" · ");

  return {
    title: t("share.title", { date: data.snapshot.date }),
    description: dishNames || t("share.fallback_description"),
    openGraph: {
      title: t("share.title", { date: data.snapshot.date }),
      description: dishNames || t("share.fallback_description"),
      type: "article",
      images: [`/s/${encodeURIComponent(token)}/opengraph-image`]
    }
  };
}

export default async function PublicSharePage({
  params
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const t = await getTranslations();
  const { status, data } = await loadPublicShare(token);

  if (!data) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="card card-border bg-card p-8 max-w-md text-center space-y-2">
          <p className="eyebrow">{t("share.eyebrow")}</p>
          <h1 className="text-xl font-bold">
            {status === 410 ? t("share.expired_or_revoked") : t("share.not_found")}
          </h1>
        </div>
      </div>
    );
  }

  const snap = data.snapshot;
  const format = await getFormatter();

  return (
    <div className="max-w-4xl mx-auto px-4 py-10 space-y-8 print:p-0 print:space-y-4 print:bg-white print:text-black">
      <header className="space-y-1 border-b border-base-300 pb-6 print:pb-2">
        <p className="eyebrow print:hidden">{t("share.view_only")}</p>
        <h1 className="text-3xl font-bold tracking-tight">
          {t("share.title", { date: snap.date })}
        </h1>
        {data.expires_at && (
          <p className="text-sm print:hidden">
            {t("share.expires", { date: format.dateTime(new Date(data.expires_at), { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }) })}
          </p>
        )}
        <p className="text-sm opacity-70 print:opacity-100">
          {t("share.balance_score", { n: snap.balance.plan_score })}
          {snap.balance.kcal_total !== null
            ? ` · ${t("share.kcal_total", { n: snap.balance.kcal_total })}`
            : ""}
          {snap.balance.sodium_mg !== null
            ? ` · ${t("share.sodium_total", { n: snap.balance.sodium_mg })}`
            : ""}
        </p>
      </header>

      <section className="grid items-start gap-5 md:grid-cols-3 print:grid-cols-3 print:gap-3">
        {(["breakfast", "lunch", "dinner"] as const).map((slot) => (
          <div key={slot} className="card card-border bg-card p-5 space-y-3 print:bg-white print:p-2 print:break-inside-avoid">
            <h2 className="font-bold text-lg">{t(`meal_slot.${slot}`)}</h2>
            {snap.slots[slot].length === 0 ? (
              <p className="text-xs opacity-50 print:opacity-100">{t("share.not_planned")}</p>
            ) : (
              snap.slots[slot].map((dish) => (
                <div key={dish.recipe_id} className="p-3 rounded bg-base-100 space-y-1 print:bg-white print:p-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-sm wrap-anywhere">{dish.name}</span>
                    <span className="badge badge-xs badge-secondary print:bg-white print:text-black">
                      {t(`dish_role.${dish.dish_role}`)}
                    </span>
                  </div>
                  <p className="text-xs opacity-65 print:opacity-100">
                    {t("common.servings_label", { n: dish.servings })}
                    {dish.cook_minutes !== null
                      ? ` · ${t("common.minutes", { n: dish.cook_minutes })}`
                      : ""}
                  </p>
                </div>
              ))
            )}
          </div>
        ))}
      </section>

      <section className="card card-border bg-card p-4 md:p-6 space-y-4 print:block print:bg-white print:p-0 print:border-0">
        <h2 className="text-xl font-bold">{t("share.shopping_title")}</h2>
        <ShoppingAisles groups={snap.shopping_groups} />
      </section>
    </div>
  );
}
