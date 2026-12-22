"use client";

import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import {
  deleteApiLogsById,
  getApiLogs,
  getApiRecipes,
  postApiLogs
} from "@menu-today/api-client";
import type { LogMealSlot } from "@menu-today/domain/schemas";
import { BackLink } from "@/components/back-link";
import { getTodayLocalDate } from "@/components/app-shell";

const SLOT_KEYS: LogMealSlot[] = ["breakfast", "lunch", "dinner", "snack"];

export default function LogPage() {
  const queryClient = useQueryClient();
  const t = useTranslations();
  const [date, setDate] = useState(getTodayLocalDate());
  const [meal, setMeal] = useState<LogMealSlot>("dinner");
  const [name, setName] = useState("");
  const [recipeId, setRecipeId] = useState<string>("");
  const [servingsEaten, setServingsEaten] = useState(1);
  const [rating, setRating] = useState<number>(4);
  const [note, setNote] = useState("");

  const recipesQuery = useQuery({
    queryKey: ["recipes-for-log"],
    queryFn: async () => {
      const res = await getApiRecipes({ query: { limit: 100 } });
      return res.data?.items ?? [];
    }
  });

  const logsQuery = useQuery({
    queryKey: ["logs"],
    queryFn: async () => {
      const res = await getApiLogs();
      return res.data?.items ?? [];
    }
  });

  const createMutation = useMutation({
    mutationFn: async () => {
      const dishName =
        name.trim() ||
        recipesQuery.data?.find((r) => r.id === recipeId)?.name ||
        "";
      if (!dishName) return;
      await postApiLogs({
        body: {
          request_id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          date,
          meal,
          items: [
            {
              name: dishName,
              recipe_id: recipeId || null,
              servings_eaten: servingsEaten,
              rating,
              note: note.trim() || null
            }
          ]
        }
      });
    },
    onSuccess: () => {
      setName("");
      setRecipeId("");
      setNote("");
      void queryClient.invalidateQueries({ queryKey: ["logs"] });
    }
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      await deleteApiLogsById({ path: { id } });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["logs"] });
    }
  });

  return (
    <div className="space-y-8">
      <div>
        <BackLink href="/" label={t("nav.home")} />
        <h1 className="text-3xl font-bold tracking-tight">{t("log.title")}</h1>
      </div>

      <section className="card card-border bg-card p-6 space-y-4">
        <h2 className="font-bold text-lg">{t("log.add_title")}</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="fieldset">
            <span className="fieldset-legend">{t("log.date_label")}</span>
            <input
              type="date"
              required
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="input validator w-full"
            />
            <p className="validator-hint">{t("common.required")}</p>
          </label>
          <label className="fieldset">
            <span className="fieldset-legend">{t("log.meal_label")}</span>
            <select
              value={meal}
              onChange={(e) => setMeal(e.target.value as LogMealSlot)}
              className="select w-full"
            >
              {(SLOT_KEYS).map((k) => (
                <option key={k} value={k}>
                  {t(`meal_slot.${k}`)}
                </option>
              ))}
            </select>
          </label>

          <label className="fieldset">
            <span className="fieldset-legend">{t("log.linked_recipe")}</span>
            <select
              value={recipeId}
              onChange={(e) => {
                setRecipeId(e.target.value);
                const found = recipesQuery.data?.find((r) => r.id === e.target.value);
                if (found) setName(found.name);
              }}
              className="select w-full"
            >
              <option value="">{t("log.no_recipe")}</option>
              {(recipesQuery.data ?? []).map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>

          <label className="fieldset">
            <span className="fieldset-legend">{t("log.dish_name")}</span>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("log.dish_placeholder")}
              className="input validator w-full"
            />
            <p className="validator-hint">{t("common.required")}</p>
          </label>

          <label className="fieldset">
            <span className="fieldset-legend">{t("log.servings_eaten")}</span>
            <input
              type="number"
              min={0.5}
              max={20}
              step={0.5}
              value={servingsEaten}
              onChange={(e) => setServingsEaten(Number(e.target.value))}
              className="input w-full"
            />
          </label>

          <label className="fieldset">
            <span className="fieldset-legend">{t("log.rating")}</span>
            <input
              type="number"
              min={1}
              max={5}
              value={rating}
              onChange={(e) => setRating(Number(e.target.value))}
              className="input w-full"
            />
          </label>
        </div>

        <input
          type="text"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={t("log.note")}
          className="input w-full"
        />

        <button
          type="button"
          disabled={createMutation.isPending || (!name.trim() && !recipeId)}
          onClick={() => createMutation.mutate()}
          className="btn btn-primary rounded-full"
        >
          {t("log.save")}
        </button>
      </section>

      <section className="space-y-3">
        <h2 className="font-bold text-lg">{t("log.recent")}</h2>
        {(logsQuery.data ?? []).length === 0 ? (
          <p className="text-sm opacity-60">{t("log.no_logs")}</p>
        ) : (
          <div className="space-y-2">
            {(logsQuery.data ?? []).map((log) => (
              <div
                key={log.id}
                className="card card-border bg-card p-4 flex flex-row items-center justify-between gap-4"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold">{log.name}</span>
                    <span className="badge badge-xs badge-secondary">
                      {t(`meal_slot.${log.meal}`)}
                    </span>
                    <span className="text-xs opacity-60">{log.date}</span>
                  </div>
                  <p className="text-xs opacity-70 mt-1">
                    {log.nutrition_snapshot?.kcal !== null &&
                    log.nutrition_snapshot !== null
                      ? `${log.nutrition_snapshot.kcal} kcal · ${t("log.sodium", { n: log.nutrition_snapshot.sodium_mg ?? t("common.unknown") })}`
                      : t("log.kcal_missing")}
                    {log.rating ? ` · ★ ${log.rating}` : ""}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => deleteMutation.mutate(log.id)}
                  className="btn btn-xs btn-ghost text-error"
                >
                  {t("common.delete")}
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
