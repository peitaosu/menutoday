"use client";

import React from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getApiMenuByDate,
  getPhotoUrl,
  postApiMenuByDateGenerate
} from "@menu-today/api-client";
import { useTranslations } from "next-intl";
import { getTodayLocalDate } from "@/components/app-shell";

export default function HomePage() {
  const today = getTodayLocalDate();
  const queryClient = useQueryClient();
  const t = useTranslations();

  const menuQuery = useQuery({
    queryKey: ["menu", today],
    queryFn: async () => {
      const res = await getApiMenuByDate({ path: { date: today } });
      return res.data ?? null;
    }
  });

  const generateMutation = useMutation({
    mutationFn: async (mode: "balanced" | "smart" | "random") => {
      const res = await postApiMenuByDateGenerate({
        path: { date: today },
        body: {
          mode,
          updated_at: menuQuery.data?.menu?.updated_at
        }
      });
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["menu", today] });
    }
  });

  const menu = menuQuery.data?.menu ?? null;

  return (
    <div className="space-y-8">
      <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="eyebrow">{today}</p>
          <h1 className="text-3xl font-bold tracking-tight mt-1">{t("home.title")}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={generateMutation.isPending}
            onClick={() => generateMutation.mutate("balanced")}
            className="btn btn-primary btn-sm rounded-full"
          >
            {generateMutation.isPending ? t("home.generating") : t("home.generate_balanced")}
          </button>
          <Link href={`/menu/${today}`} className="btn btn-sm btn-outline rounded-full">
            {t("home.edit_and_shopping")}
          </Link>
          <Link href="/log" className="btn btn-sm btn-ghost rounded-full">
            {t("home.quick_log")}
          </Link>
        </div>
      </section>

      {menu ? (
        <>
          <section className="card card-border bg-card p-5 flex flex-row flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div
                className="radial-progress text-primary text-sm font-bold"
                style={{ ["--value" as string]: menu.balance.plan_score }}
                role="progressbar"
              >
                {menu.balance.plan_score}
              </div>
              <div>
                <p className="eyebrow">{t("home.balance_score")}</p>
                <p className="font-semibold">
                  {menu.balance.kcal_total !== null
                    ? `${menu.balance.kcal_total} / ${menu.balance.kcal_target} kcal`
                    : t("home.kcal_partial")}
                </p>
                <p className="text-xs opacity-70">
                  {t("home.sodium_prefix")}
                  {menu.balance.sodium_mg !== null
                    ? `${menu.balance.sodium_mg} / ${menu.balance.sodium_limit_mg} mg`
                    : t("home.sodium_partial")}
                  {" · "}
                  {t("home.status_prefix")}{menu.status === "pinned" ? t("common.pinned") : t("common.draft")}
                </p>
              </div>
            </div>
            <div className="flex gap-2">
              <Link href="/review" className="btn btn-xs btn-ghost">
                {t("home.review_14d")}
              </Link>
              <Link href="/assistant" className="btn btn-xs btn-secondary">
                {t("home.ask_assistant")}
              </Link>
            </div>
          </section>

          <section className="grid gap-5 md:grid-cols-3">
            {(["breakfast", "lunch", "dinner"] as const).map((slot) => (
              <div key={slot} className="card card-border bg-card p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="font-bold text-lg">{t(`meal_slot.${slot}`)}</h2>
                  <span className="text-xs opacity-60">
                    {t("home.dishes_count", { n: menu.slots[slot].length })}
                  </span>
                </div>
                {menu.slots[slot].length === 0 ? (
                  <p className="text-sm opacity-50 border border-dashed border-base-300 rounded-lg p-4 text-center">
                    {t("home.nothing_planned")}
                  </p>
                ) : (
                  <div className="space-y-3">
                    {menu.slots[slot].map((item) => (
                      <Link
                        key={item.id}
                        href={`/recipes/${item.recipe_id}`}
                        className="block p-3 rounded-lg bg-base-100 hover:bg-base-200 transition-colors"
                      >
                        {item.cover_thumb && (
                          <img
                            src={getPhotoUrl(item.cover_thumb)}
                            alt={item.recipe_name}
                            className="w-full h-28 object-cover rounded-md mb-2"
                          />
                        )}
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-sm">
                            {item.recipe_name}
                          </span>
                          <span className="badge badge-xs badge-secondary">
                            {t(`dish_role.${item.dish_role}`)}
                          </span>
                        </div>
                        {item.reasons.length > 0 && (
                          <p className="text-xs opacity-65 mt-1 line-clamp-2">
                            {item.reasons.map((r) => r.label).join(" · ")}
                          </p>
                        )}
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </section>
        </>
      ) : (
        <section className="card card-dash bg-card p-10 text-center space-y-4">
          <h2 className="text-xl font-bold">{t("home.empty_title")}</h2>
          <p className="text-sm opacity-70 max-w-md mx-auto">
            {t("home.empty_hint")}
          </p>
          <button
            type="button"
            onClick={() => generateMutation.mutate("balanced")}
            className="btn btn-primary rounded-full"
          >
            {t("home.generate_now")}
          </button>
        </section>
      )}
    </div>
  );
}
