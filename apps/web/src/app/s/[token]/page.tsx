import React from "react";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { fetchPublicShareSsr } from "@menu-today/api-client";
import type { PublicShareResponse } from "@menu-today/domain/schemas";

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

  return (
    <div className="max-w-4xl mx-auto px-4 py-10 space-y-8">
      <header className="space-y-1 border-b border-base-300 pb-6">
        <p className="eyebrow">{t("share.view_only")}</p>
        <h1 className="text-3xl font-bold tracking-tight">
          {t("share.title", { date: snap.date })}
        </h1>
        <p className="text-sm opacity-70">
          {t("share.balance_score", { n: snap.balance.plan_score })}
          {snap.balance.kcal_total !== null
            ? ` · ${t("share.kcal_total", { n: snap.balance.kcal_total })}`
            : ""}
          {snap.balance.sodium_mg !== null
            ? ` · ${t("share.sodium_total", { n: snap.balance.sodium_mg })}`
            : ""}
        </p>
      </header>

      <section className="grid gap-5 md:grid-cols-3">
        {(["breakfast", "lunch", "dinner"] as const).map((slot) => (
          <div key={slot} className="card card-border bg-card p-5 space-y-3">
            <h2 className="font-bold text-lg">{t(`meal_slot.${slot}`)}</h2>
            {snap.slots[slot].length === 0 ? (
              <p className="text-xs opacity-50">{t("share.not_planned")}</p>
            ) : (
              snap.slots[slot].map((dish) => (
                <div key={dish.recipe_id} className="p-3 rounded bg-base-100 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-sm">{dish.name}</span>
                    <span className="badge badge-xs badge-secondary">
                      {t(`dish_role.${dish.dish_role}`)}
                    </span>
                  </div>
                  <p className="text-xs opacity-65">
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

      <section className="card card-border bg-card p-6 space-y-4">
        <h2 className="text-xl font-bold">{t("share.shopping_title")}</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          {snap.shopping_groups.map((group) => (
            <div key={group.market_aisle} className="space-y-1.5">
              <h3 className="text-xs font-semibold uppercase tracking-wider opacity-65">
                {t(`market_aisle.${group.market_aisle}`)}
              </h3>
              <ul className="text-sm space-y-1">
                {group.items.map((item) => (
                  <li key={item.food_key} className="flex justify-between gap-2">
                    <span className="min-w-0 break-words">{item.name}</span>
                    <span className="opacity-70 text-right shrink-0">
                      {item.total_grams ? `${item.total_grams}g` : t("common.to_taste")}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
