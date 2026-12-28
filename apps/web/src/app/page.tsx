"use client";

import React from "react";
import Link from "next/link";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  getApiMenuByDateOptions,
  getPhotoUrl,
  postApiMenuByDateGenerateMutation
} from "@menu-today/api-client";
import { MealSlotSchema } from "@menu-today/domain/schemas";
import { useTranslations } from "next-intl";
import { useHouseholdClock } from "@/components/app-shell";
import { useConfirmDialog } from "@/components/confirm-dialog";
import { useMenuWrite } from "@/hooks/useMenuWrite";

const mealEndHour = { breakfast: 10, lunch: 15, dinner: 24 };

export default function HomePage() {
  const { date: today, hour } = useHouseholdClock();
  const path = { date: today };
  const t = useTranslations();
  const { ask, confirmDialog } = useConfirmDialog();
  const { error, handlers } = useMenuWrite();
  const menuQuery = useQuery(getApiMenuByDateOptions({ path }));
  const generateMutation = useMutation({ ...postApiMenuByDateGenerateMutation(), ...handlers });
  const menu = menuQuery.data?.menu;
  const slots = MealSlotSchema.options;
  const planned = slots.filter((slot) => menu?.slots[slot].length);
  const next = planned.find((slot) => hour < mealEndHour[slot]);
  const orderedSlots = next ? [next, ...slots.filter((slot) => slot !== next)] : slots;
  const empty = planned.length === 0;

  const generate = async () => {
    if (menu) {
      const confirmed = await ask({
        title: t("home.replace_title", { date: today }),
        message: menu.status === "pinned" ? t("home.replace_pinned") : t("home.replace_draft"),
        confirmLabel: t("home.replace_confirm"),
        destructive: true
      });
      if (!confirmed) return;
    }
    generateMutation.mutate({ path, body: { mode: "balanced", updated_at: menu?.updated_at } });
  };

  const generateButton = (
    <button
      type="button"
      disabled={generateMutation.isPending || !menuQuery.data}
      aria-busy={generateMutation.isPending}
      onClick={generate}
      className={`btn min-h-11 rounded-full ${empty ? "btn-primary" : "btn-outline"}`}
    >
      {generateMutation.isPending ? t("home.generating") : t("home.generate_balanced")}
    </button>
  );

  return (
    <div className="space-y-5">
      {confirmDialog}
      <section className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="eyebrow">{today}</p>
          <h1 className="text-3xl font-bold tracking-tight mt-1">{t("home.title")}</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href={`/menu/${today}#shopping`} className="btn btn-secondary min-h-11 flex-1 rounded-full sm:flex-none">
            {t("home.shop")}
          </Link>
          <Link href="/log" className="btn btn-outline min-h-11 flex-1 rounded-full sm:flex-none">
            {t("home.quick_log")}
          </Link>
          <Link href={`/menu/${today}`} className="btn btn-ghost min-h-11 rounded-full">
            {t("home.edit")}
          </Link>
        </div>
      </section>

      {error && <p role="alert" className="alert alert-error text-sm">{error}</p>}
      {menuQuery.isError && <p role="alert" className="text-error">{t("common.load_failed")}</p>}
      {menuQuery.isPending && <p role="status">{t("common.loading")}</p>}
      {menuQuery.data && empty && (
        <section className="card card-dash bg-card items-center gap-4 p-5 text-center sm:p-8">
          <h2 className="text-xl font-bold">{t("home.empty_title")}</h2>
          <p className="max-w-md text-sm opacity-75">{t("home.empty_hint")}</p>
          {generateButton}
        </section>
      )}
      {menu && (
        <>
          <div className={`grid items-start gap-4 ${next ? "sm:grid-cols-2" : "grid-cols-[repeat(auto-fit,minmax(min(100%,19rem),1fr))]"}`}>
            {orderedSlots.map((slot) => {
              const featured = slot === next;
              const dishes = menu.slots[slot];
              return (
                <section
                  key={slot}
                  aria-labelledby={`meal-${slot}`}
                  className={`card card-border min-w-0 gap-3 bg-card p-4 sm:p-5 ${featured ? "border-primary col-span-full" : ""}`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 id={`meal-${slot}`} className="flex items-center gap-2 text-lg font-bold">
                      {t(`meal_slot.${slot}`)}
                      {featured && <span className="badge badge-secondary">{t("home.next_meal")}</span>}
                    </h2>
                    <span className="text-xs opacity-70">{t("home.dishes_count", { n: dishes.length })}</span>
                  </div>
                  {dishes.length === 0 ? (
                    <p className="text-sm opacity-70">{t("home.nothing_planned")}</p>
                  ) : (
                    <ul className="grid items-start gap-3 grid-cols-[repeat(auto-fit,minmax(min(100%,21rem),1fr))]">
                      {dishes.map((item) => (
                        <li key={item.id} className="flex min-w-0 items-center gap-2 rounded-xl bg-base-100 p-2">
                          <Link
                            href={`/recipes/${item.recipe_id}`}
                            className="flex min-w-0 flex-1 items-center gap-3 rounded-lg hover:text-primary"
                          >
                            {item.cover_thumb && (
                              <img
                                src={getPhotoUrl(item.cover_thumb)}
                                alt=""
                                className={`size-16 shrink-0 rounded-lg object-cover ${featured ? "sm:size-24" : ""}`}
                              />
                            )}
                            <div className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
                              <p className="font-semibold">{item.recipe_name}</p>
                              <p className="text-xs opacity-75">
                                {t(`dish_role.${item.dish_role}`)} ·{" "}
                                {item.cook_minutes !== null ? t("common.minutes", { n: item.cook_minutes }) : t("menu.time_unset")}
                              </p>
                              {item.reasons.length > 0 && (
                                <p className="line-clamp-2 text-xs opacity-70">{item.reasons.map((r) => r.label).join(" · ")}</p>
                              )}
                            </div>
                          </Link>
                          <Link
                            href={`/recipes/${item.recipe_id}?cook=1`}
                            className={`btn min-h-11 shrink-0 rounded-full px-3 ${featured ? "btn-primary" : "btn-ghost"}`}
                          >
                            {t("home.cook")}<span className="sr-only"> {item.recipe_name}</span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              );
            })}
          </div>
          <section className="card card-border flex-row flex-wrap items-center justify-between gap-4 bg-card p-4 sm:p-5">
            <div className="flex items-center gap-4">
              <div
                className="radial-progress shrink-0 text-primary text-sm font-bold"
                style={{ ["--value" as string]: menu.balance.plan_score }}
                role="progressbar"
                aria-label={t("home.balance_score")}
                aria-valuenow={menu.balance.plan_score}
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
            {!empty && generateButton}
          </section>
        </>
      )}
      <div className="flex flex-wrap gap-2">
        <Link href="/review" className="btn btn-ghost min-h-11 rounded-full">
          {t("home.review_14d")}
        </Link>
        <Link href="/assistant" className="btn btn-secondary min-h-11 rounded-full">
          {t("home.ask_assistant")}
        </Link>
      </div>
    </div>
  );
}
