"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getApiMenuByDate,
  getApiShoppingByDate,
  postApiMenuByDateGenerate,
  postApiMenuByDatePin,
  postApiMenuByDateSwap,
  deleteApiMenuByDate,
  putApiMenuByDate,
  putApiMenuByDateShare,
  putApiShoppingByDateChecks
} from "@menu-today/api-client";
import { useTranslations } from "next-intl";
import { type GenerateMode, type MealSlot } from "@menu-today/domain/schemas";
import { useConfirmDialog } from "@/components/confirm-dialog";
import { CalendarDays } from "lucide-react";

export default function MenuDatePage() {
  const params = useParams<{ date: string }>();
  const router = useRouter();
  const date = params.date;
  const queryClient = useQueryClient();
  const t = useTranslations();
  const [mode, setMode] = useState<GenerateMode>("balanced");
  const [conflictMsg, setConflictMsg] = useState<string | null>(null);
  const dateInputRef = useRef<HTMLInputElement>(null);
  const [modeMenuOpen, setModeMenuOpen] = useState(false);
  const { ask, confirmDialog } = useConfirmDialog();
  const modeMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!modeMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (
        modeMenuRef.current &&
        !modeMenuRef.current.contains(e.target as Node)
      ) {
        setModeMenuOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [modeMenuOpen]);

  const menuQuery = useQuery({
    queryKey: ["menu", date],
    queryFn: async () => {
      const res = await getApiMenuByDate({ path: { date } });
      return res.data ?? null;
    }
  });

  const shoppingQuery = useQuery({
    queryKey: ["shopping", date],
    queryFn: async () => {
      const res = await getApiShoppingByDate({ path: { date } });
      return res.data ?? null;
    }
  });

  const menu = menuQuery.data?.menu ?? null;

  const generateMutation = useMutation({
    mutationFn: async (nextMode: GenerateMode) => {
      const res = await postApiMenuByDateGenerate({
        path: { date },
        body: { mode: nextMode, updated_at: menu?.updated_at }
      });
      if (res.error) throw res.error;
      return res.data;
    },
    onSuccess: () => {
      setConflictMsg(null);
      void queryClient.invalidateQueries({ queryKey: ["menu", date] });
      void queryClient.invalidateQueries({ queryKey: ["shopping", date] });
    },
    onError: () => setConflictMsg(t("menu.conflict"))
  });

  const pinMutation = useMutation({
    mutationFn: async () => {
      if (!menu) return;
      const res = await postApiMenuByDatePin({
        path: { date },
        body: { updated_at: menu.updated_at }
      });
      if (res.error) throw res.error;
      return res.data;
    },
    onSuccess: () => {
      setConflictMsg(null);
      void queryClient.invalidateQueries({ queryKey: ["menu", date] });
    }
  });

  const scaleMutation = useMutation({
    mutationFn: async (nextScale: number) => {
      if (!menu) return;
      const res = await putApiMenuByDate({
        path: { date },
        body: { servings_scale: nextScale, updated_at: menu.updated_at }
      });
      if (res.error) throw res.error;
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["menu", date] });
      void queryClient.invalidateQueries({ queryKey: ["shopping", date] });
    }
  });

  const discardMutation = useMutation({
    mutationFn: async () => {
      const res = await deleteApiMenuByDate({ path: { date } });
      if (res.error) throw res.error;
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["menu", date] });
      void queryClient.invalidateQueries({ queryKey: ["shopping", date] });
    }
  });

  const swapMutation = useMutation({
    mutationFn: async (payload: { slot: MealSlot; recipeId: string }) => {
      if (!menu) return;
      const res = await postApiMenuByDateSwap({
        path: { date },
        body: {
          slot: payload.slot,
          replace_recipe_id: payload.recipeId,
          mode,
          updated_at: menu.updated_at
        }
      });
      if (res.error) throw res.error;
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["menu", date] });
      void queryClient.invalidateQueries({ queryKey: ["shopping", date] });
    }
  });

  const shareMutation = useMutation({
    mutationFn: async (action: "create" | "rotate" | "revoke") => {
      const res = await putApiMenuByDateShare({
        path: { date },
        body: { action, expires_in_hours: 168 }
      });
      return res.data?.share ?? null;
    },
    onSuccess: async (share) => {
      void queryClient.invalidateQueries({ queryKey: ["menu", date] });
      if (share && typeof window !== "undefined") {
        const shareUrl = `${window.location.origin}/s/${share.token}`;
        if (navigator.share) {
          try {
            await navigator.share({ title: t("share.title", { date }), url: shareUrl });
          } catch {
            return;
          }
        }
      }
    }
  });

  const checkMutation = useMutation({
    mutationFn: async (payload: { food_key: string; checked: boolean }) => {
      await putApiShoppingByDateChecks({
        path: { date },
        body: {
          checks: [
            {
              food_key: payload.food_key,
              checked: payload.checked,
              client_ts: Date.now()
            }
          ]
        }
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["shopping", date] });
    }
  });

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="eyebrow">{t("menu.eyebrow")}</p>
          <div className="flex items-center gap-3 mt-1">
            <h1 className="text-3xl font-bold tracking-tight">{date}</h1>
            <input
              ref={dateInputRef}
              type="date"
              value={date}
              onChange={(e) => {
                if (e.target.value) router.push(`/menu/${e.target.value}`);
              }}
              className="sr-only"
              tabIndex={-1}
            />
            <button
              type="button"
              onClick={() => dateInputRef.current?.showPicker()}
              className="btn btn-xs btn-ghost btn-circle"
              aria-label={t("menu.pick_date")}
            >
              <CalendarDays className="size-4" />
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div ref={modeMenuRef} className="relative">
            <button
              type="button"
              disabled={generateMutation.isPending}
              onClick={() => setModeMenuOpen((v) => !v)}
              className="btn btn-sm btn-primary rounded-full"
            >
              {t("menu.generate")}
            </button>
            {modeMenuOpen && (
              <div className="absolute right-0 top-full z-10 mt-1 flex w-full flex-col gap-1">
                {(["balanced", "smart", "random"] as const).map((value) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => {
                      setModeMenuOpen(false);
                      setMode(value);
                      generateMutation.mutate(value);
                    }}
                    className={`btn btn-sm rounded-full ${
                      mode === value ? "btn-primary" : "btn-ghost bg-base-200"
                    }`}
                  >
                    {t(`generate_mode.${value}`)}
                  </button>
                ))}
              </div>
            )}
          </div>
          {menu && menu.status !== "pinned" && (
            <button
              type="button"
              disabled={pinMutation.isPending}
              onClick={() => pinMutation.mutate()}
              className="btn btn-sm btn-outline rounded-full"
            >
              {t("menu.pin")}
            </button>
          )}
          {menu && (
            <button
              type="button"
              disabled={shareMutation.isPending}
              onClick={() =>
                shareMutation.mutate(menu.active_share ? "rotate" : "create")
              }
              className="btn btn-sm btn-secondary rounded-full"
            >
              {menu.active_share ? t("menu.refresh_share") : t("menu.share")}
            </button>
          )}
          {menu && (
            <button
              type="button"
              disabled={discardMutation.isPending}
              onClick={async () => {
                const confirmed = await ask({
                  eyebrow: t("menu.discard"),
                  title: t("menu.discard_title", { date }),
                  message:
                    menu.status === "pinned"
                      ? t("menu.discard_pinned_message")
                      : t("menu.discard_draft_message"),
                  confirmLabel: t("menu.discard_confirm"),
                  destructive: true
                });
                if (confirmed) discardMutation.mutate();
              }}
              className="btn btn-sm btn-ghost text-error rounded-full"
            >
              {t("menu.discard")}
            </button>
          )}
          {menu && (
            <button
              type="button"
              onClick={() => window.print()}
              className="btn btn-sm btn-ghost rounded-full print:hidden"
            >
              {t("menu.print")}
            </button>
          )}
        </div>
      </div>

      {menu?.active_share && (
        <div className="card card-border bg-card p-3 flex flex-row flex-wrap items-center justify-between gap-2 text-xs">
          <span>
            {t("menu.public_link")}
            <Link
              href={`/s/${menu.active_share.token}`}
              className="underline text-primary ml-1"
            >
              /s/{menu.active_share.token.slice(0, 12)}...
            </Link>
          </span>
          <button
            type="button"
            onClick={() => shareMutation.mutate("revoke")}
            className="btn btn-xs btn-ghost text-error"
          >
            {t("menu.revoke_share")}
          </button>
        </div>
      )}

      {conflictMsg && <div className="alert alert-warning text-sm">{conflictMsg}</div>}

      {menu && (
        <section className="card card-border bg-card p-5 flex flex-row flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <p className="eyebrow">
              {menu.status === "pinned" ? t("common.pinned") : t("common.draft")}
            </p>
            <p className="text-sm">
              {t("menu.kcal_prefix")}{menu.balance.kcal_total ?? t("menu.tbd")} / {menu.balance.kcal_target} kcal
              {" · "}
              {t("menu.sodium_prefix")}{menu.balance.sodium_mg ?? t("menu.tbd")} / {menu.balance.sodium_limit_mg} mg
              {" · "}
              {t("menu.balance_prefix")}{menu.balance.plan_score}
            </p>
          </div>
          <div className="flex items-center gap-2 text-sm">
            <span className="opacity-70">{t("menu.servings_scale")}</span>
            {[0.5, 1, 1.5, 2].map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => scaleMutation.mutate(s)}
                className={`btn btn-xs rounded-full ${
                  menu.servings_scale === s ? "btn-primary" : "btn-ghost"
                }`}
              >
                {s}x
              </button>
            ))}
          </div>
        </section>
      )}

      {menu && (
        <section className="grid gap-4 md:grid-cols-3">
          {(["breakfast", "lunch", "dinner"] as const).map((slot) => (
            <div key={slot} className="card card-border bg-card p-5 space-y-3">
              <h2 className="font-bold">{t(`meal_slot.${slot}`)}</h2>
              {menu.slots[slot].length === 0 ? (
                <p className="text-xs opacity-50">{t("menu.empty_slot")}</p>
              ) : (
                menu.slots[slot].map((item) => (
                  <div
                    key={item.id}
                    className="p-3 rounded-lg bg-base-100 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <Link
                        href={`/recipes/${item.recipe_id}`}
                        className="font-semibold text-sm hover:text-primary"
                      >
                        {item.recipe_name}
                      </Link>
                      <span className="badge badge-xs badge-secondary">
                        {t(`dish_role.${item.dish_role}`)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-xs opacity-70">
                      <span>{item.cook_minutes ? t("common.minutes", { n: item.cook_minutes }) : t("menu.time_unset")}</span>
                      <button
                        type="button"
                        onClick={() =>
                          swapMutation.mutate({ slot, recipeId: item.recipe_id })
                        }
                        className="btn btn-xs btn-ghost"
                      >
                        {t("menu.swap")}
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          ))}
        </section>
      )}

      <section className="card card-border bg-card p-6 space-y-4">
        <div>
          <h2 className="text-xl font-bold">{t("menu.shopping_title")}</h2>
        </div>

        {!shoppingQuery.data || shoppingQuery.data.groups.length === 0 ? (
          <p className="text-sm opacity-60">{t("menu.shopping_hint")}</p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            {shoppingQuery.data.groups.map((group) => (
              <div key={group.market_aisle} className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider opacity-65">
                  {t(`market_aisle.${group.market_aisle}`)}
                </h3>
                <ul className="space-y-1.5">
                  {group.items.map((item) => (
                    <li
                      key={item.food_key}
                      className="flex items-center justify-between gap-2 p-2 rounded-lg bg-base-100"
                    >
                      <label className="label flex-1 min-w-0 gap-2 whitespace-normal">
                        <input
                          type="checkbox"
                          className="checkbox checkbox-sm checkbox-primary"
                          checked={item.checked}
                          onChange={(e) =>
                            checkMutation.mutate({
                              food_key: item.food_key,
                              checked: e.target.checked
                            })
                          }
                        />
                        <span
                          className={`text-sm break-words ${
                            item.checked ? "line-through opacity-50" : ""
                          }`}
                        >
                          {item.name}
                        </span>
                        {item.in_pantry && (
                          <span className="badge badge-xs badge-ghost">{t("menu.in_pantry")}</span>
                        )}
                      </label>
                      <span className="text-xs opacity-70 text-right break-words min-w-0">
                        {item.total_grams ? `${item.total_grams}g` : ""}
                        {item.unconvertible.length > 0
                          ? ` ${item.unconvertible.map((u) => u.raw_amount_text).join("+")}`
                          : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </section>

      {confirmDialog}
    </div>
  );
}
