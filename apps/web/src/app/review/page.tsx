"use client";

import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { getApiReview } from "@menu-today/api-client";

export default function ReviewPage() {
  const [days, setDays] = useState(14);
  const t = useTranslations();

  const reviewQuery = useQuery({
    queryKey: ["review", days],
    queryFn: async () => {
      const res = await getApiReview({ query: { days } });
      return res.data ?? null;
    }
  });

  const data = reviewQuery.data;

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">{t("review.title")}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {[7, 14, 30].map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setDays(d)}
              className={`btn btn-xs rounded-full ${
                days === d ? "btn-primary" : "btn-ghost bg-base-200"
              }`}
            >
              {t("review.days", { d })}
            </button>
          ))}
        </div>
      </div>

      {data && (
        <>
          <section className="grid grid-cols-2 sm:grid-cols-3 gap-4">
            <div className="card card-border bg-card p-5">
              <p className="eyebrow">{t("review.unique_dishes")}</p>
              <p className="text-2xl font-bold mt-1">{data.unique_dishes_count}</p>
            </div>
            <div className="card card-border bg-card p-5">
              <p className="eyebrow">{t("review.uncosted_logs")}</p>
              <p className="text-2xl font-bold mt-1">{data.uncosted_logs_count}</p>
            </div>
            <div className="card card-border bg-card p-5 col-span-2 sm:col-span-1">
              <p className="eyebrow">{t("review.window")}</p>
              <p className="text-sm font-semibold mt-2">
                {data.start_date} ~ {data.end_date}
              </p>
            </div>
          </section>

          <section className="card card-border bg-card p-6 space-y-4">
            <h2 className="font-bold text-lg">{t("review.pagoda_title")}</h2>
            <div className="grid gap-3 sm:grid-cols-2">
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
                  <span
                    className={`badge badge-xs ${
                      g.status === "met"
                        ? "badge-success"
                        : g.status === "high"
                          ? "badge-error"
                          : "badge-warning"
                    }`}
                  >
                    {g.status === "met" ? t("review.status_met") : g.status === "high" ? t("review.status_high") : t("review.status_low")}
                  </span>
                </div>
              ))}
            </div>
          </section>

          <section className="card card-border bg-card p-6 space-y-3">
            <h2 className="font-bold text-lg">{t("review.top_dishes")}</h2>
            {data.top_dishes.length === 0 ? (
              <p className="text-sm opacity-60">{t("review.no_records")}</p>
            ) : (
              <ul className="divide-y divide-base-200">
                {data.top_dishes.map((dish) => (
                  <li
                    key={`${dish.name}-${dish.recipe_id ?? "raw"}`}
                    className="py-2 flex items-center justify-between text-sm"
                  >
                    <span>{dish.name}</span>
                    <span className="opacity-70">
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
