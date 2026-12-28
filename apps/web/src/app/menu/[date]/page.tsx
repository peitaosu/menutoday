"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getApiMenuByDateOptions,
  getApiShoppingByDateOptions,
  postApiMenuByDateGenerateMutation,
  postApiMenuByDatePinMutation,
  postApiMenuByDateSwapMutation,
  deleteApiMenuByDateMutation,
  putApiMenuByDateMutation,
  putApiMenuByDateShareMutation,
  putApiShoppingByDateChecksMutation
} from "@menu-today/api-client";
import { useFormatter, useTranslations } from "next-intl";
import type { GenerateMode, ShoppingItem } from "@menu-today/domain/schemas";
import { useConfirmDialog } from "@/components/confirm-dialog";
import { ShoppingAisles, type ShoppingEdits } from "@/components/shopping-aisles";
import { useMenuWrite } from "@/hooks/useMenuWrite";

function DailyShopping({ date, menuReady }: { date: string; menuReady: boolean }) {
  const t = useTranslations();
  const client = useQueryClient();
  const path = { date };
  const options = getApiShoppingByDateOptions({ path });
  const list = useQuery({
    ...options,
    staleTime: 0,
    refetchInterval: 4_000,
    refetchOnReconnect: "always"
  });
  const [edits, setEdits] = useState<ShoppingEdits>({});
  const lastTimestamp = useRef(0);
  const ready = menuReady && Boolean(list.data);
  useEffect(() => {
    if (ready && window.location.hash === "#shopping") {
      const shopping = document.getElementById("shopping");
      shopping?.focus({ preventScroll: true });
      shopping?.scrollIntoView();
    }
  }, [ready]);

  const mutation = useMutation({
    ...putApiShoppingByDateChecksMutation(),
    onSettled: async (data, error, { body }) => {
      const [change] = body.checks;
      const saved = data?.checks.find((check) => check.food_key === change.food_key);
      if (saved) {
        await client.cancelQueries({ queryKey: options.queryKey });
        client.setQueryData(options.queryKey, (current) => current && ({
          ...current,
          groups: current.groups.map((group) => ({
            ...group,
            items: group.items.map((item) => item.food_key === saved.food_key && item.client_ts <= saved.client_ts
              ? { ...item, checked: saved.checked, client_ts: saved.client_ts }
              : item)
          }))
        }));
      }
      setEdits((current) => {
        if (current[change.food_key]?.client_ts !== change.client_ts) return current;
        const next = { ...current };
        if (error || !saved) next[change.food_key] = { ...change, failed: true };
        else delete next[change.food_key];
        return next;
      });
    }
  });

  function check(item: ShoppingItem, checked: boolean) {
    lastTimestamp.current = Math.max(Date.now(), item.client_ts + 1, lastTimestamp.current + 1);
    const change = { food_key: item.food_key, checked, client_ts: lastTimestamp.current };
    setEdits((current) => ({ ...current, [item.food_key]: change }));
    mutation.mutate({ path, body: { checks: [change] } });
  }

  return (
    <section
      id="shopping"
      tabIndex={-1}
      aria-labelledby="shopping-title"
      className="card card-border bg-card only:col-span-full p-4 space-y-4 print:block print:p-0 print:border-0"
    >
      <h2 id="shopping-title" className="text-xl font-bold">{t("menu.shopping_title")}</h2>
      {list.isLoading && <p className="text-sm print:hidden">{t("common.loading")}</p>}
      {(list.isError || list.isPaused || mutation.isPaused) && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 text-sm text-error print:hidden">
          {t("menu.sync_paused")}
          <button type="button" className="btn btn-ghost" onClick={() => void list.refetch()}>{t("menu.retry")}</button>
        </div>
      )}
      {list.data && (list.data.groups.length === 0 ? (
        <p className="text-sm opacity-60">{t("menu.shopping_hint")}</p>
      ) : (
        <ShoppingAisles groups={list.data.groups} edits={edits} onCheck={check} />
      ))}
    </section>
  );
}

export default function MenuDatePage() {
  const params = useParams<{ date: string }>();
  const router = useRouter();
  const date = params.date;
  const t = useTranslations();
  const format = useFormatter();
  const [mode, setMode] = useState<GenerateMode>("balanced");
  const { error, handlers } = useMenuWrite();
  const [shareStatus, setShareStatus] = useState("");
  const [modeMenuOpen, setModeMenuOpen] = useState(false);
  const { ask, confirmDialog } = useConfirmDialog();
  const modeMenuRef = useRef<HTMLDivElement>(null);
  const generateButton = useRef<HTMLButtonElement>(null);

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

  const path = { date };
  const menuQuery = useQuery(getApiMenuByDateOptions({ path }));
  const menu = menuQuery.data?.menu;
  const share = menu?.active_share;
  const generateMutation = useMutation({ ...postApiMenuByDateGenerateMutation(), ...handlers });
  const pinMutation = useMutation({ ...postApiMenuByDatePinMutation(), ...handlers });
  const scaleMutation = useMutation({ ...putApiMenuByDateMutation(), ...handlers });
  const discardMutation = useMutation({ ...deleteApiMenuByDateMutation(), ...handlers });
  const swapMutation = useMutation({ ...postApiMenuByDateSwapMutation(), ...handlers });
  const shareMutation = useMutation({ ...putApiMenuByDateShareMutation(), ...handlers });

  function closeModes() {
    setModeMenuOpen(false);
    generateButton.current?.focus();
  }

  async function generate(value: GenerateMode) {
    closeModes();
    if (menu) {
      const confirmed = await ask({
        eyebrow: t(`generate_mode.${value}`),
        title: t("menu.replace_title", { date }),
        message: menu.status === "pinned" ? t("menu.replace_pinned") : t("menu.replace_draft"),
        confirmLabel: t("menu.replace_confirm"),
        destructive: true
      });
      if (!confirmed) return;
    }
    setMode(value);
    generateMutation.mutate({ path, body: { mode: value, updated_at: menu?.updated_at } });
  }

  async function sendLink(action: "copy" | "share") {
    if (!share) return;
    const url = `${window.location.origin}/s/${share.token}`;
    setShareStatus("");
    try {
      if (action === "share") {
        await navigator.share({ title: t("share.title", { date }), url });
      } else {
        await navigator.clipboard.writeText(url);
        setShareStatus(t("menu.copied"));
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setShareStatus(action === "copy" ? t("menu.copy_failed") : t("menu.share_failed"));
    }
  }

  return (
    <div className="space-y-5 print:bg-white print:text-black print:[&_.card]:bg-white print:[&_.card]:shadow-none">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold tracking-tight">
            {t("menu.eyebrow")} <span className="hidden print:inline">{date}</span>
          </h1>
          <input
            type="date"
            aria-label={t("menu.pick_date")}
            value={date}
            onChange={(e) => {
              if (e.target.value && e.target.validity.valid) router.push(`/menu/${e.target.value}`);
            }}
            className="input w-auto min-h-11 text-lg print:hidden"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 max-sm:[&_button]:min-h-11 print:hidden">
          <div
            ref={modeMenuRef}
            className="relative"
            onBlur={({ currentTarget, relatedTarget }) => {
              if (relatedTarget && !currentTarget.contains(relatedTarget) && !relatedTarget.contains(currentTarget)) {
                setModeMenuOpen(false);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") closeModes();
              if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
              e.preventDefault();
              const buttons = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>("#generate-modes button"));
              if (!buttons.length) {
                setModeMenuOpen(true);
                return;
              }
              const index = buttons.indexOf(e.target as HTMLButtonElement);
              const step = e.key === "ArrowDown" ? 1 : -1;
              buttons[(index + step + buttons.length) % buttons.length].focus();
            }}
          >
            <button
              ref={generateButton}
              type="button"
              aria-expanded={modeMenuOpen}
              aria-controls={modeMenuOpen ? "generate-modes" : undefined}
              disabled={generateMutation.isPending || !menuQuery.data}
              onClick={() => setModeMenuOpen((v) => !v)}
              className="btn btn-primary rounded-full"
            >
              {t("menu.generate")}
            </button>
            {modeMenuOpen && (
              <div id="generate-modes" className="absolute left-0 top-full z-10 mt-1 flex min-w-full flex-col rounded-box bg-card p-1 shadow-lg">
                {(["balanced", "smart", "random"] as const).map((value) => (
                  <button
                    key={value}
                    type="button"
                    autoFocus={value === mode}
                    onClick={() => void generate(value)}
                    className={`btn ${mode === value ? "btn-primary" : "btn-ghost"}`}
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
              onClick={() => pinMutation.mutate({ path, body: { updated_at: menu.updated_at } })}
              className="btn btn-sm btn-outline rounded-full"
            >
              {t("menu.pin")}
            </button>
          )}
          {menu && !share && (
            <button
              type="button"
              disabled={shareMutation.isPending}
              onClick={() => {
                setShareStatus("");
                shareMutation.mutate({ path, body: { action: "create", expires_in_hours: 168 } });
              }}
              className="btn btn-sm btn-secondary rounded-full"
            >
              {t("menu.share")}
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
                if (confirmed) discardMutation.mutate({ path, query: { updated_at: menu.updated_at } });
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

      {share && (
        <div className="card card-border bg-card p-4 flex-row flex-wrap items-center justify-between gap-3 text-sm print:hidden">
          <div className="min-w-0 space-y-1">
            <p>
              {t("menu.public_link")}
              <Link href={`/s/${share.token}`} className="underline text-primary wrap-anywhere">/s/{share.token}</Link>
            </p>
            {share.expires_at && (
              <p>
                {t("share.expires", { date: format.dateTime(new Date(share.expires_at), { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }) })}
              </p>
            )}
            {share.menu_version !== menu.current_version && <p>{t("menu.older_share")}</p>}
            <p role="status">{shareStatus}</p>
          </div>
          <fieldset disabled={shareMutation.isPending} className="flex flex-wrap gap-2 min-w-0">
            <button type="button" className="btn btn-secondary" onClick={() => void sendLink("copy")}>
              {t("menu.copy_link")}
            </button>
            {typeof navigator.share === "function" && (
              <button type="button" className="btn btn-outline" onClick={() => void sendLink("share")}>
                {t("menu.share_link")}
              </button>
            )}
            <button
              type="button"
              className="btn btn-ghost"
              onClick={async () => {
                const confirmed = await ask({
                  title: t("menu.replace_link_title"),
                  message: t("menu.replace_link_message"),
                  confirmLabel: t("menu.replace_link"),
                  destructive: true
                });
                if (!confirmed) return;
                setShareStatus("");
                shareMutation.mutate({ path, body: { action: "rotate", expires_in_hours: 168 } });
              }}
            >
              {t("menu.replace_link")}
            </button>
            <button
              type="button"
              onClick={() => shareMutation.mutate({ path, body: { action: "revoke" } })}
              className="btn btn-ghost text-error"
            >
              {t("menu.revoke_share")}
            </button>
          </fieldset>
        </div>
      )}

      {error && <p role="alert" className="alert alert-error text-sm print:hidden">{error}</p>}
      {menuQuery.isError && <p role="alert" className="text-error print:hidden">{t("common.load_failed")}</p>}

      {menu && (
        <section className="card card-border bg-card p-4 flex-row flex-wrap items-center justify-between gap-4 print:p-0 print:border-0">
          <div className="space-y-1">
            <p className="eyebrow print:text-black">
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
          <div className="flex flex-wrap items-center gap-1 text-sm">
            <span>{t("menu.servings_scale")}</span>
            <span className="hidden print:inline">{menu.servings_scale}x</span>
            {[0.5, 1, 1.5, 2].map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={menu.servings_scale === s}
                disabled={scaleMutation.isPending}
                onClick={() => scaleMutation.mutate({ path, body: { servings_scale: s, updated_at: menu.updated_at } })}
                className={`btn btn-sm min-h-11 min-w-11 rounded-full print:hidden ${
                  menu.servings_scale === s ? "btn-primary" : "btn-ghost"
                }`}
              >
                {s}x
              </button>
            ))}
          </div>
        </section>
      )}

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(20rem,1fr)] print:block print:space-y-5">
        {menu && (
          <section className="space-y-4 print:grid print:grid-cols-3 print:gap-3 print:space-y-0">
            {(["breakfast", "lunch", "dinner"] as const).map((slot) => (
              <div key={slot} className="card card-border bg-card p-4 space-y-3 print:p-2 print:break-inside-avoid">
                <h2 className="font-bold text-lg">{t(`meal_slot.${slot}`)}</h2>
                {menu.slots[slot].length === 0 ? (
                  <p className="text-sm opacity-60 print:opacity-100">{t("menu.empty_slot")}</p>
                ) : (
                  <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] gap-3 print:block print:space-y-3">
                    {menu.slots[slot].map((item) => (
                      <div key={item.id} className="relative rounded-lg bg-base-100 p-3 print:bg-white print:p-0">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <Link
                            href={`/recipes/${item.recipe_id}`}
                            className="font-semibold text-sm wrap-anywhere hover:text-primary after:absolute after:inset-0"
                          >
                            {item.recipe_name}
                          </Link>
                          <span className="badge badge-xs badge-secondary print:bg-white print:text-black">
                            {t(`dish_role.${item.dish_role}`)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-xs">
                          <span>{item.cook_minutes ? t("common.minutes", { n: item.cook_minutes }) : t("menu.time_unset")}</span>
                          <button
                            type="button"
                            disabled={swapMutation.isPending}
                            onClick={() =>
                              swapMutation.mutate({ path, body: { slot, replace_recipe_id: item.recipe_id, mode, updated_at: menu.updated_at } })
                            }
                            className="btn btn-sm btn-ghost min-h-11 relative print:hidden"
                          >
                            {t("menu.swap")}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </section>
        )}
        <DailyShopping key={date} date={date} menuReady={!menuQuery.isPending} />
      </div>

      <div className="print:hidden">{confirmDialog}</div>
    </div>
  );
}
