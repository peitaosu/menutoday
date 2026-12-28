"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  deleteApiMemoriesByIdMutation,
  getApiAssistantStatusOptions,
  getApiMemoriesOptions,
  getApiMenuByDateOptions,
  getApiRecipesByIdOptions,
  patchApiMemoriesByIdMutation,
  postApiAssistantChatMutation,
  postApiMemoriesMutation,
  putApiMenuByDateMutation
} from "@menu-today/api-client";
import { MealSlotSchema } from "@menu-today/domain/schemas";
import { useHouseholdDate } from "@/components/app-shell";
import { useMenuWrite } from "@/hooks/useMenuWrite";
import { useTranslations } from "next-intl";

export default function AssistantPage() {
  const queryClient = useQueryClient();
  const today = useHouseholdDate();
  const t = useTranslations();
  const [message, setMessage] = useState("");
  const { error, handlers } = useMenuWrite();
  const statusQuery = useQuery(getApiAssistantStatusOptions());
  const memoryOptions = getApiMemoriesOptions();
  const memoriesQuery = useQuery(memoryOptions);
  const memories = memoriesQuery.data?.items ?? [];
  const refreshMemories = () => queryClient.invalidateQueries({ queryKey: memoryOptions.queryKey });
  const confirmMemory = useMutation({ ...postApiMemoriesMutation(), onSuccess: refreshMemories });
  const toggleMemory = useMutation({ ...patchApiMemoriesByIdMutation(), onSuccess: refreshMemories });
  const deleteMemory = useMutation({ ...deleteApiMemoriesByIdMutation(), onSuccess: refreshMemories });
  const applyMenuDraft = useMutation({ ...putApiMenuByDateMutation(), ...handlers });

  const chatMutation = useMutation({
    ...postApiAssistantChatMutation(),
    onMutate: () => {
      applyMenuDraft.reset();
      confirmMemory.reset();
    },
    onError: (_, { body }) => setMessage((current) => current || body.message)
  });
  const lastTurn = chatMutation.data;
  const draft = lastTurn?.proposals.menu_draft;
  const menuQuery = useQuery({
    ...getApiMenuByDateOptions({ path: { date: draft?.date ?? today } }),
    enabled: Boolean(draft),
    staleTime: 0
  });
  const changes = MealSlotSchema.options.flatMap((slot) => {
    const ids = [...new Set(draft?.slots[slot])];
    if (!ids.length) return [];
    const current = menuQuery.data?.menu?.slots[slot] ?? [];
    if (ids.length === current.length && current.every((item, i) => item.recipe_id === ids[i])) return [];
    const currentNames = current.map((item) => item.recipe_name).join(t("common.list_separator"));
    return [{ slot, ids, currentNames }];
  });
  const recipeIds = [...new Set(changes.flatMap(({ ids }) => ids))];
  const recipes = useQueries({
    queries: recipeIds.map((id) => getApiRecipesByIdOptions({ path: { id } }))
  });
  const names = new Map(recipes.map(({ data }) => [data?.id, data?.name]));
  const previewFailed = menuQuery.isError || recipes.some((recipe) => recipe.isError);
  const previewReady = !previewFailed && menuQuery.isSuccess && !menuQuery.isFetching && recipeIds.every((id) => names.has(id));
  const canSend = statusQuery.data?.llm_configured && message.trim().length > 0 && !chatMutation.isPending
    && !applyMenuDraft.isPending && !confirmMemory.isPending;

  const send = () => {
    if (!canSend) return;
    chatMutation.mutate({ body: { message: message.trim(), context_date: today, join_point: "chat" } });
    setMessage("");
  };

  const applyDraft = () => {
    if (!draft || !previewReady || !changes.length) return;
    applyMenuDraft.mutate({
      path: { date: draft.date },
      body: {
        updated_at: lastTurn.menu_updated_at,
        slots: Object.fromEntries(changes.map(({ slot, ids }) => [slot, ids.map((recipe_id) => ({ recipe_id }))]))
      }
    });
  };

  return (
    <div className="mx-auto max-w-3xl space-y-5 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-bold tracking-tight">{t("assistant.eyebrow")}</h1>
        {statusQuery.isPending && <span role="status">{t("common.loading")}</span>}
        {statusQuery.data && (
          <span
            className={`badge ${
              statusQuery.data.llm_configured ? "badge-secondary" : "badge-error"
            }`}
          >
            {statusQuery.data.llm_configured ? t("assistant.service_ok") : t("assistant.service_off")}
          </span>
        )}
      </div>

      {statusQuery.data && !statusQuery.data.llm_configured && (
        <div role="status" className="alert alert-warning text-sm">
          {t("assistant.not_enabled")}
        </div>
      )}

      <section className="card card-border bg-card p-4 sm:p-6 space-y-3">
        <p className="text-sm opacity-75">
          {t("assistant.intro")}
        </p>
        <form
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            send();
          }}
        >
          <textarea
            rows={2}
            maxLength={4000}
            enterKeyHint="send"
            aria-label={t("assistant.input_label")}
            aria-describedby="message-help"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return;
              e.preventDefault();
              send();
            }}
            placeholder={t("assistant.input_placeholder")}
            className="textarea w-full min-w-0 resize-y text-base"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span id="message-help" className="text-xs opacity-70">{t("assistant.input_help")}</span>
            <button type="submit" disabled={!canSend} aria-live="polite" className="btn btn-primary min-h-11 rounded-full">
              {chatMutation.isPending ? t("assistant.thinking") : t("assistant.send")}
            </button>
          </div>
        </form>
        {chatMutation.isError && (
          <div role="alert" className="alert alert-error text-sm py-2">{chatMutation.error.message || t("assistant.unavailable")}</div>
        )}
        {statusQuery.isError && <p role="alert" className="text-error">{t("common.load_failed")}</p>}
      </section>

      {lastTurn && (
        <section className="card card-border bg-card p-4 sm:p-6 space-y-4 border-primary">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="eyebrow">{t("assistant.reply_eyebrow")}</h2>
            {lastTurn.dropped_proposals_count > 0 && (
              <span className="text-xs opacity-60">
                {t("assistant.dropped_proposals", { n: lastTurn.dropped_proposals_count })}
              </span>
            )}
          </div>
          <p role="status" className="whitespace-pre-wrap text-sm leading-relaxed">{lastTurn.reply}</p>

          {draft && (
            <div className="p-3 sm:p-4 rounded-lg bg-base-100 space-y-3 text-sm">
              <h3 className="font-semibold">
                {t("assistant.menu_proposal", { date: draft.date })}
              </h3>
              <p className="opacity-75">{draft.rationale}</p>
              {applyMenuDraft.isSuccess ? (
                <p role="status" className="alert alert-success text-sm">{t("assistant.menu_applied")}</p>
              ) : (
                <>
                  {previewFailed && <p role="alert" className="text-error">{t("common.load_failed")}</p>}
                  {!previewFailed && !previewReady && <p role="status">{t("common.loading")}</p>}
                  {previewReady && changes.length > 0 && (
                    <dl className="space-y-3">
                      {changes.map(({ slot, ids, currentNames }) => (
                        <div key={slot} className="grid items-start gap-1 sm:grid-cols-[7rem_1fr]">
                          <dt className="font-semibold">{t(`meal_slot.${slot}`)}</dt>
                          <dd className="space-y-1">
                            <p className="opacity-75">
                              {t("assistant.current")} {currentNames || t("home.nothing_planned")}
                            </p>
                            <p className="font-medium">
                              {t("assistant.proposed")} {ids.map((id) => names.get(id)).join(t("common.list_separator"))}
                            </p>
                          </dd>
                        </div>
                      ))}
                    </dl>
                  )}
                  {previewReady && changes.length < MealSlotSchema.options.length && (
                    <p className="text-xs opacity-75">{changes.length ? t("assistant.other_meals") : t("assistant.no_changes")}</p>
                  )}
                  {applyMenuDraft.isError && <p role="alert" className="alert alert-error text-sm">{error}</p>}
                  <button
                    type="button"
                    disabled={!previewReady || !changes.length || applyMenuDraft.isPending || applyMenuDraft.error?.code === "VERSION_CONFLICT"}
                    onClick={applyDraft}
                    className="btn btn-primary min-h-11 w-full rounded-full sm:w-auto"
                  >
                    {applyMenuDraft.isPending ? t("assistant.applying") : t("assistant.apply_menu")}
                  </button>
                </>
              )}
              <Link href={`/menu/${draft.date}`} className="btn btn-ghost min-h-11 rounded-full">{t("assistant.view_menu")}</Link>
            </div>
          )}

          {lastTurn.proposals.memory_drafts.map((m, idx) => (
            <div
              key={`${m.content}-${idx}`}
              className="rounded-lg bg-base-100 p-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:p-4"
            >
              <div>
                <p className="text-sm font-medium">{t("assistant.memory_proposal", { c: m.content })}</p>
                <p className="text-xs opacity-60">{t("assistant.memory_quote", { q: m.evidence_quote })}</p>
              </div>
              <button
                type="button"
                disabled={confirmMemory.isPending}
                onClick={() => confirmMemory.mutate({ body: { ...m, request_id: crypto.randomUUID(), active: true } })}
                className="btn btn-outline min-h-11 rounded-full shrink-0"
              >
                {t("assistant.confirm_memory")}
              </button>
            </div>
          ))}
          {confirmMemory.isError && <p role="alert" className="text-error">{t("common.save_failed_sentence")}</p>}
          {confirmMemory.isSuccess && <p role="status" className="alert alert-success text-sm">{t("assistant.memory_saved")}</p>}
        </section>
      )}

      <section className="card card-border bg-card p-4 sm:p-6 space-y-3">
        <h2 className="font-bold text-lg">{t("assistant.memories_title")}</h2>
        {memoriesQuery.isPending && <p role="status">{t("common.loading")}</p>}
        {memoriesQuery.isError && <p role="alert" className="text-error">{t("common.load_failed")}</p>}
        {(toggleMemory.isError || deleteMemory.isError) && <p role="alert" className="text-error">{t("common.save_failed_sentence")}</p>}
        {memoriesQuery.isSuccess && memories.length === 0 ? (
          <p className="text-sm opacity-60">{t("assistant.memories_empty")}</p>
        ) : (
          <ul className="divide-y divide-base-200">
            {memories.map((mem) => (
              <li
                key={mem.id}
                className="py-2.5 flex flex-col gap-2 text-sm sm:flex-row sm:items-center sm:justify-between"
              >
                <div>
                  <p className={mem.active ? "font-medium" : "line-through opacity-50"}>
                    {mem.content}
                  </p>
                  <p className="text-xs opacity-60">{t("assistant.quote", { q: mem.evidence_quote })}</p>
                </div>
                <div className="flex shrink-0 gap-1">
                  <button
                    type="button"
                    disabled={toggleMemory.isPending || deleteMemory.isPending}
                    onClick={() => toggleMemory.mutate({ path: { id: mem.id }, body: { active: !mem.active } })}
                    className="btn btn-ghost min-h-11"
                  >
                    {mem.active ? t("assistant.disable") : t("assistant.enable")}
                  </button>
                  <button
                    type="button"
                    disabled={toggleMemory.isPending || deleteMemory.isPending}
                    onClick={() => deleteMemory.mutate({ path: { id: mem.id } })}
                    className="btn btn-ghost min-h-11 text-error"
                  >
                    {t("common.delete")}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
