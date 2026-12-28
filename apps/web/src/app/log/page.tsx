"use client";

import React, { useRef, useState } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import {
  deleteApiLogsByIdMutation,
  getApiLogsOptions,
  getApiLogsQueryKey,
  getApiMenuByDateOptions,
  getApiRecipesInfiniteOptions,
  getApiReviewQueryKey,
  postApiLogsMutation,
  putApiLogsByIdMutation,
  type GetApiLogsResponse
} from "@menu-today/api-client";
import type { LogMealSlot } from "@menu-today/domain/schemas";
import { BackLink } from "@/components/back-link";
import { useHouseholdDate } from "@/components/app-shell";
import { useConfirmDialog } from "@/components/confirm-dialog";

const SLOT_KEYS: LogMealSlot[] = ["breakfast", "lunch", "dinner", "snack"];
type Entry = GetApiLogsResponse["items"][number];
type Dish = Pick<Entry, "name" | "recipe_id">;
const emptyDish: Dish = { name: "", recipe_id: null };
const emptyDetails = { servings: "1", rating: "", note: "" };
type Fields = typeof emptyDetails & { date?: string; meal: LogMealSlot };

export default function LogPage() {
  const queryClient = useQueryClient();
  const t = useTranslations();
  const today = useHouseholdDate();
  const { ask, confirmDialog } = useConfirmDialog();
  const dateInput = useRef<HTMLInputElement>(null);
  const [dish, setDish] = useState<Dish>(emptyDish);
  const [draft, setDraft] = useState<Fields>({ meal: "dinner", ...emptyDetails });
  const [editing, setEditing] = useState<{ log: Entry; fields: Fields }>();
  const { date = today, meal, servings, rating, note } = editing?.fields ?? draft;
  const name = (editing?.log ?? dish).name.trim();

  function change(fields: Partial<Fields>) {
    if (editing) setEditing({ ...editing, fields: { ...editing.fields, ...fields } });
    else setDraft({ ...draft, ...fields });
  }

  const menuQuery = useQuery({
    ...getApiMenuByDateOptions({ path: { date } }),
    enabled: Boolean(date) && !editing
  });
  const menu = menuQuery.data?.menu;
  const planned = menu ? Object.values(menu.slots).flat() : [];
  const search = dish.recipe_id ? "" : dish.name.trim();
  const recipesQuery = useInfiniteQuery({
    ...getApiRecipesInfiniteOptions({ query: { q: search, limit: 8 } }),
    initialPageParam: {},
    getNextPageParam: (page) => page.next_cursor ?? undefined,
    enabled: Boolean(search) && !editing
  });
  const logsQuery = useQuery(getApiLogsOptions());
  const logs = logsQuery.data?.items ?? [];
  const recent = new Map<string, Dish>();
  for (const log of logs) {
    const key = log.recipe_id ?? `name:${log.name}`;
    if (!recent.has(key)) recent.set(key, log);
    if (recent.size === 5) break;
  }

  function invalidateLogsAndReview() {
    return Promise.all([
      queryClient.invalidateQueries({ queryKey: getApiLogsQueryKey() }),
      queryClient.invalidateQueries({ queryKey: getApiReviewQueryKey() })
    ]);
  }

  const createMutation = useMutation({
    ...postApiLogsMutation(),
    onSuccess: () => {
      setDish(emptyDish);
      setDraft({ ...draft, ...emptyDetails });
      return invalidateLogsAndReview();
    }
  });
  const updateMutation = useMutation({
    ...putApiLogsByIdMutation(),
    onSuccess: () => {
      setEditing(undefined);
      return invalidateLogsAndReview();
    },
    onError: (error) => {
      if (error.code === "VERSION_CONFLICT") return invalidateLogsAndReview();
    }
  });

  const deleteMutation = useMutation({
    ...deleteApiLogsByIdMutation(),
    onSuccess: invalidateLogsAndReview
  });

  const saveMutation = editing ? updateMutation : createMutation;
  const busy = createMutation.isPending || updateMutation.isPending || deleteMutation.isPending;
  const canSave = Boolean(name && date) && Number(servings) > 0;

  function editLog(log: Entry) {
    updateMutation.reset();
    setEditing({
      log,
      fields: {
        date: log.date,
        meal: log.meal,
        servings: String(log.servings_eaten),
        rating: String(log.rating ?? ""),
        note: log.note ?? ""
      }
    });
    dateInput.current?.focus();
  }

  async function deleteLog(log: Entry) {
    const confirmed = await ask({
      title: t("log.delete_title", { name: log.name }),
      message: `${log.date} · ${t(`meal_slot.${log.meal}`)} · ${log.member_name ?? t("common.unknown")}`,
      confirmLabel: t("common.delete"),
      destructive: true
    });
    if (confirmed) deleteMutation.mutate({ path: { id: log.id } });
  }

  function saveLog(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !canSave) return;
    const details = {
      servings_eaten: Number(servings),
      rating: rating ? Number(rating) : null,
      note: note.trim() || null
    };
    if (editing) {
      updateMutation.mutate({
        path: { id: editing.log.id },
        body: { date, meal, ...details, updated_at: editing.log.updated_at }
      });
      return;
    }
    createMutation.mutate({
      body: {
        request_id: crypto.randomUUID(),
        date,
        meal,
        items: [{ name, recipe_id: dish.recipe_id, ...details }]
      }
    });
  }

  return (
    <div className="space-y-8">
      <div>
        <BackLink href="/" label={t("nav.home")} />
        <h1 className="text-3xl font-bold tracking-tight">{t("log.title")}</h1>
      </div>

      <form onSubmit={saveLog} className="card card-border bg-card p-4 sm:p-6">
        <h2 className="font-bold text-lg break-words">
          {editing ? t("log.edit_entry", { name }) : t("log.add_title")}
        </h2>
        <fieldset disabled={busy} className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-4">
          <label className="fieldset min-w-0">
            <span className="fieldset-legend">{t("log.date_label")}</span>
            <input
              ref={dateInput}
              type="date"
              required
              value={date}
              onChange={(e) => change({ date: e.target.value })}
              className="input min-w-0 w-full px-2"
            />
          </label>
          <label className="fieldset min-w-0">
            <span className="fieldset-legend">{t("log.meal_label")}</span>
            <select
              value={meal}
              onChange={(e) => change({ meal: e.target.value as LogMealSlot })}
              className="select w-full"
            >
              {SLOT_KEYS.map((k) => (
                <option key={k} value={k}>
                  {t(`meal_slot.${k}`)}
                </option>
              ))}
            </select>
          </label>

          {!editing && (
            <div className="col-span-full space-y-2 sm:order-1">
              {menuQuery.isError && (
                <p role="alert" className="text-sm text-error">{menuQuery.error.message || t("common.load_failed")}</p>
              )}
              {planned.length > 0 && (
                <div role="group" aria-label={t("log.planned")} className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold">{t("log.planned")}</span>
                  {planned.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className="btn btn-sm btn-soft btn-primary max-w-full"
                      onClick={() => {
                        change({ meal: item.slot });
                        setDish({ name: item.recipe_name, recipe_id: item.recipe_id });
                      }}
                    >
                      {t(`meal_slot.${item.slot}`)}
                      <span className="truncate">{item.recipe_name}</span>
                    </button>
                  ))}
                </div>
              )}
              {recent.size > 0 && (
                <div role="group" aria-label={t("log.recent_dishes")} className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold">{t("log.recent_dishes")}</span>
                  {Array.from(recent, ([key, item]) => (
                    <button key={key} type="button" className="btn btn-sm max-w-full" onClick={() => setDish(item)}>
                      <span className="truncate">{item.name}</span>
                    </button>
                  ))}
                </div>
              )}
              <label className="fieldset">
                <span className="fieldset-legend">{t("log.dish_name")}</span>
                <input
                  type="text"
                  required
                  maxLength={160}
                  value={dish.name}
                  onChange={(e) => setDish({ name: e.target.value, recipe_id: null })}
                  placeholder={t("log.dish_placeholder")}
                  className="input w-full"
                />
              </label>
              {dish.recipe_id && (
                <button type="button" className="btn btn-sm btn-soft btn-primary" onClick={() => setDish({ ...dish, recipe_id: null })}>
                  {t("log.unlink")}
                </button>
              )}
              {search && (
                <div className="space-y-2" role="group" aria-label={t("log.search_results")}>
                  <p className="text-sm opacity-70">{t("log.no_recipe")}</p>
                  {recipesQuery.isPending && <p role="status">{t("common.loading")}</p>}
                  {recipesQuery.isError && (
                    <p role="alert" className="text-sm text-error">{recipesQuery.error.message || t("common.load_failed")}</p>
                  )}
                  <div className="flex max-h-40 flex-wrap gap-2 overflow-y-auto p-1.5 -m-1.5">
                    {recipesQuery.data?.pages.flatMap((page) => page.items).map((recipe) => (
                      <button
                        key={recipe.id}
                        type="button"
                        className="btn btn-sm max-w-full"
                        onClick={() => setDish({ name: recipe.name, recipe_id: recipe.id })}
                      >
                        <span className="truncate">{recipe.name}</span>
                      </button>
                    ))}
                    {recipesQuery.hasNextPage && (
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        disabled={recipesQuery.isFetchingNextPage}
                        onClick={() => recipesQuery.fetchNextPage()}
                      >
                        {t("common.load_more")}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
          <label className="fieldset min-w-0">
            <span className="fieldset-legend">{t("log.servings_eaten")}</span>
            <input
              type="number"
              required
              min={0}
              max={50}
              step="any"
              value={servings}
              onChange={(e) => change({ servings: e.target.value })}
              className="input w-full"
            />
          </label>

          <label className="fieldset min-w-0">
            <span className="fieldset-legend">{t("log.rating")}</span>
            <select value={rating} onChange={(e) => change({ rating: e.target.value })} className="select w-full">
              <option value="">{t("log.unrated")}</option>
              {[1, 2, 3, 4, 5].map((score) => (
                <option key={score} value={score}>{t("log.score", { score })}</option>
              ))}
            </select>
          </label>
          <div className="order-2 col-span-full flex flex-wrap gap-2">
            <input
              type="text"
              value={note}
              maxLength={500}
              onChange={(e) => change({ note: e.target.value })}
              aria-label={t("log.note")}
              placeholder={t("log.note")}
              className="input w-full sm:flex-1"
            />
            {editing && (
              <button type="button" className="btn btn-ghost" onClick={() => setEditing(undefined)}>{t("common.cancel")}</button>
            )}
            <button
              type="submit"
              disabled={!canSave}
              className="btn btn-primary flex-1 rounded-full sm:flex-none"
            >
              {editing ? t("log.update") : t("log.save")}
            </button>
          </div>
        </fieldset>
        {saveMutation.isError && (
          <p role="alert" className="mt-2 text-sm text-error">
            {saveMutation.error?.code === "VERSION_CONFLICT"
              ? t("log.conflict")
              : saveMutation.error?.message || t("common.save_failed_sentence")}
          </p>
        )}
      </form>

      <section className="space-y-3">
        <h2 className="font-bold text-lg">{t("log.recent")}</h2>
        {logsQuery.isError && (
          <p role="alert" className="text-sm text-error">
            {logsQuery.error?.message || t("common.load_failed")}
          </p>
        )}
        {deleteMutation.isError && (
          <p role="alert" className="text-sm text-error">
            {deleteMutation.error?.message || t("common.save_failed_sentence")}
          </p>
        )}
        {logsQuery.isSuccess && logs.length === 0 ? (
          <p className="text-sm opacity-60">{t("log.no_logs")}</p>
        ) : (
          <div className="space-y-2">
            {logs.map((log) => (
              <div
                key={log.id}
                className="card card-border bg-card p-4 gap-2 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-1 break-words">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{log.name}</span>
                    <span className="badge badge-xs badge-secondary">
                      {t(`meal_slot.${log.meal}`)}
                    </span>
                    <span className="text-xs opacity-60">{log.date}</span>
                    <span className="text-sm">{log.member_name ?? t("common.unknown")}</span>
                    <span className="text-sm">{t("log.servings", { n: log.servings_eaten })}</span>
                    {log.rating && <span className="text-sm">★ {log.rating}</span>}
                  </div>
                  <p className="text-sm opacity-70">
                    {log.nutrition_snapshot && log.nutrition_snapshot.kcal !== null
                      ? `${log.nutrition_snapshot.kcal} kcal · ${t("log.sodium", { n: log.nutrition_snapshot.sodium_mg ?? t("common.unknown") })}`
                      : t("log.kcal_missing")}
                  </p>
                  {log.note && <p className="text-sm">{log.note}</p>}
                </div>
                <div className="flex shrink-0 justify-end gap-1">
                  <button
                    type="button"
                    disabled={busy || Boolean(editing)}
                    aria-label={t("log.edit_entry", { name: log.name })}
                    onClick={() => editLog(log)}
                    className="btn btn-sm btn-ghost"
                  >
                    {t("common.edit")}
                  </button>
                  <button
                    type="button"
                    disabled={busy || Boolean(editing)}
                    aria-label={t("log.delete_entry", { name: log.name })}
                    onClick={() => deleteLog(log)}
                    className="btn btn-sm btn-ghost text-error"
                  >
                    {t("common.delete")}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
      {confirmDialog}
    </div>
  );
}
