"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { getApiReviewOptions } from "@menu-today/api-client";
import { useHouseholdDate } from "@/components/app-shell";

const statusClasses = { met: "badge-success", high: "badge-error", low: "badge-warning" };

export default function ReviewPage() {
  const [days, setDays] = useState(14);
  const t = useTranslations();
  const today = useHouseholdDate();
  const reviewQuery = useQuery(getApiReviewOptions({ query: { days, end_date: today } }));
  const data = reviewQuery.data;
  const loggedDays = data?.daily_totals.filter((day) => day.logs_count > 0).reverse() ?? [];
  const incomplete = loggedDays.length < days || Boolean(data?.missing_pagoda_logs_count);

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">{t("review.title")}</h1>
          {data && <p className="text-sm opacity-70">{t("review.window")}: {data.start_date} ~ {data.end_date}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {[7, 14, 30].map((d) => (
            <button
              key={d}
              type="button"
              aria-pressed={days === d}
              onClick={() => setDays(d)}
              className={`btn btn-sm rounded-full ${
                days === d ? "btn-primary" : "btn-ghost bg-base-200"
              }`}
            >
              {t("review.days", { d })}
            </button>
          ))}
          <Link href="/log" className="btn btn-sm btn-outline rounded-full">{t("log.add_title")}</Link>
        </div>
      </div>

      {reviewQuery.isError && (
        <p role="alert" className="text-sm text-error">
          {reviewQuery.error?.message || t("common.load_failed")}
        </p>
      )}

      {data && (
        <>
          <section className="grid grid-cols-3 gap-2 sm:gap-4">
            <div className="card card-border bg-card p-3 sm:p-5">
              <p className="eyebrow">{t("review.days_logged")}</p>
              <p className="text-2xl font-bold mt-1">{loggedDays.length} / {days}</p>
            </div>
            <div className="card card-border bg-card p-3 sm:p-5">
              <p className="eyebrow">{t("review.unique_dishes")}</p>
              <p className="text-2xl font-bold mt-1">{data.unique_dishes_count}</p>
            </div>
            <div className="card card-border bg-card p-3 sm:p-5">
              <p className="eyebrow">{t("review.uncosted_logs")}</p>
              <p className="text-2xl font-bold mt-1">{data.uncosted_logs_count}</p>
            </div>
          </section>

          {loggedDays.length > 0 && (
            <section className="card card-border bg-card p-4 sm:p-6 space-y-2">
              <h2 className="font-bold text-lg">{t("review.daily")}</h2>
              <p className="text-sm opacity-70">{t("review.daily_hint")}</p>
              <ul className="max-h-80 divide-y divide-base-200 overflow-y-auto">
                {loggedDays.map((day) => (
                  <li key={day.date} className="grid gap-2 py-3 text-sm sm:grid-cols-[1fr_3fr]">
                    <div>
                      <time className="font-semibold">{day.date}</time>
                      {day.uncosted_count > 0 && <p>{t("review.partial", { n: day.uncosted_count })}</p>}
                    </div>
                    <dl className="grid grid-cols-3 gap-2 tabular-nums sm:grid-cols-5">
                      {([
                        [t("review.energy"), day.kcal, "kcal"],
                        [t("recipe.protein"), day.protein_g, "g"],
                        [t("recipe.carbs"), day.carbs_g, "g"],
                        [t("recipe.fat"), day.fat_g, "g"],
                        [t("recipe.sodium"), day.sodium_mg, "mg"]
                      ] as const).map(([label, value, unit]) => (
                        <div key={label}>
                          <dt className="text-xs opacity-70">{label}</dt>
                          <dd className="font-semibold">{value === null ? "—" : `${value} ${unit}`}</dd>
                        </div>
                      ))}
                    </dl>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="card card-border bg-card p-4 sm:p-6 space-y-4">
            <h2 className="font-bold text-lg">{t("review.pagoda_title")}</h2>
            {incomplete && loggedDays.length > 0 && (
              <p className="text-sm font-medium">{t("review.incomplete")}</p>
            )}
            <p className="text-sm opacity-70">
              {t("review.missing_history", {
                roles: data.missing_dish_role_logs_count,
                groups: data.missing_pagoda_logs_count
              })}
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              {data.pagoda_coverage.length === 0 && (
                <p className="col-span-full text-sm opacity-60">{t("review.no_coverage")}</p>
              )}
              {data.pagoda_coverage.map((g) => (
                <div
                  key={g.pagoda_group}
                  className="p-3 rounded-lg bg-base-100 flex items-center justify-between"
                >
                  <div>
                    <p className="font-semibold text-sm">
                      {t(`pagoda_group.${g.pagoda_group}`)}
                    </p>
                    <p className="text-xs opacity-65">
                      {t("review.avg_daily", { n: g.avg_daily_g })}
                      {g.target_min_g !== null ? ` · ${t("review.target_min", { n: g.target_min_g })}` : ""}
                      {g.target_max_g !== null ? ` · ${t("review.target_max", { n: g.target_max_g })}` : ""}
                    </p>
                  </div>
                  {!incomplete && (
                    <span className={`badge badge-sm shrink-0 ${statusClasses[g.status]}`}>
                      {t(`review.status_${g.status}`)}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </section>

          <section className="card card-border bg-card p-4 md:p-6 space-y-3">
            <h2 className="font-bold text-lg">{t("review.top_dishes")}</h2>
            {data.top_dishes.length === 0 ? (
              <p className="text-sm opacity-60">{t("review.no_records")}</p>
            ) : (
              <ul className="divide-y divide-base-200">
                {data.top_dishes.map((dish) => (
                  <li
                    key={`${dish.name}-${dish.recipe_id ?? "raw"}`}
                    className="py-2 flex items-center justify-between gap-2 text-sm"
                  >
                    <span className="min-w-0 break-words">{dish.name}</span>
                    <span className="shrink-0 opacity-70">
                      {t("common.times", { n: dish.count })}
                      {dish.avg_rating ? ` · ★ ${dish.avg_rating}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
