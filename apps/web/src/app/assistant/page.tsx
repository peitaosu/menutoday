"use client";

import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  deleteApiMemoriesById,
  getApiAssistantStatus,
  getApiMemories,
  patchApiMemoriesById,
  postApiAssistantChat,
  postApiMemories,
  putApiMenuByDate
} from "@menu-today/api-client";
import type { AssistantChatResponse } from "@menu-today/domain/schemas";
import { getTodayLocalDate } from "@/components/app-shell";
import { useTranslations } from "next-intl";

export default function AssistantPage() {
  const queryClient = useQueryClient();
  const today = getTodayLocalDate();
  const t = useTranslations();
  const [message, setMessage] = useState("");
  const [lastTurn, setLastTurn] = useState<AssistantChatResponse | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);

  const statusQuery = useQuery({
    queryKey: ["assistant-status"],
    queryFn: async () => {
      const res = await getApiAssistantStatus();
      return res.data ?? null;
    }
  });

  const memoriesQuery = useQuery({
    queryKey: ["memories"],
    queryFn: async () => {
      const res = await getApiMemories();
      return res.data?.items ?? [];
    }
  });

  const chatMutation = useMutation({
    mutationFn: async () => {
      setNotice(null);
      setChatError(null);
      const res = await postApiAssistantChat({
        body: {
          message: message.trim(),
          context_date: today,
          join_point: "chat"
        }
      });
      if (!res.data) {
        const err = res.error as { message?: string } | undefined;
        throw new Error(err?.message ?? t("assistant.unavailable"));
      }
      return res.data;
    },
    onSuccess: (data) => {
      if (data) {
        setLastTurn(data as AssistantChatResponse);
        setMessage("");
      }
    },
    onError: (err) => {
      setChatError(err instanceof Error ? err.message : t("assistant.unavailable_short"));
    }
  });

  const applyMenuDraft = useMutation({
    mutationFn: async () => {
      const draft = lastTurn?.proposals.menu_draft;
      if (!draft) return;
      await putApiMenuByDate({
        path: { date: draft.date },
        body: {
          slots: {
            breakfast: draft.slots.breakfast.map((id) => ({ recipe_id: id })),
            lunch: draft.slots.lunch.map((id) => ({ recipe_id: id })),
            dinner: draft.slots.dinner.map((id) => ({ recipe_id: id }))
          }
        }
      });
    },
    onSuccess: () => {
      setNotice(t("assistant.menu_applied"));
      void queryClient.invalidateQueries({ queryKey: ["menu", today] });
    }
  });

  const confirmMemory = useMutation({
    mutationFn: async (item: { content: string; evidence_quote: string }) => {
      await postApiMemories({
        body: {
          request_id: `mem-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          content: item.content,
          evidence_quote: item.evidence_quote,
          active: true
        }
      });
    },
    onSuccess: () => {
      setNotice(t("assistant.memory_saved"));
      void queryClient.invalidateQueries({ queryKey: ["memories"] });
    }
  });

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">{t("assistant.eyebrow")}</h1>
        </div>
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
        <div className="alert alert-warning text-sm">
          {t("assistant.not_enabled")}
        </div>
      )}

      <section className="card card-border bg-card p-6 space-y-4">
        <p className="text-sm opacity-75">
          {t("assistant.intro")}
        </p>
        <div className="flex gap-2">
          <input
            type="text"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && message.trim()) {
                chatMutation.mutate();
              }
            }}
            placeholder={t("assistant.input_placeholder")}
            className="input flex-1"
          />
          <button
            type="button"
            disabled={chatMutation.isPending || !message.trim()}
            onClick={() => chatMutation.mutate()}
            className="btn btn-primary rounded-full"
          >
            {chatMutation.isPending ? t("assistant.thinking") : t("assistant.send")}
          </button>
        </div>
        {chatError && (
          <div className="alert alert-error text-sm py-2">{chatError}</div>
        )}
        {notice && <div className="alert alert-success text-sm py-2">{notice}</div>}
      </section>

      {lastTurn && (
        <section className="card card-border bg-card p-6 space-y-4 border-primary">
          <div className="flex items-center justify-between">
            <p className="eyebrow">{t("assistant.reply_eyebrow")}</p>
            {lastTurn.dropped_proposals_count > 0 && (
              <span className="text-xs opacity-60">
                {t("assistant.dropped_proposals", { n: lastTurn.dropped_proposals_count })}
              </span>
            )}
          </div>
          <p className="text-sm leading-relaxed">{lastTurn.reply}</p>

          {lastTurn.proposals.menu_draft && (
            <div className="p-4 rounded-lg bg-base-100 space-y-2">
              <p className="text-xs font-semibold">
                {t("assistant.menu_proposal", { date: lastTurn.proposals.menu_draft.date })}
              </p>
              <p className="text-xs opacity-75">
                {lastTurn.proposals.menu_draft.rationale}
              </p>
              <button
                type="button"
                disabled={applyMenuDraft.isPending}
                onClick={() => applyMenuDraft.mutate()}
                className="btn btn-xs btn-primary rounded-full"
              >
                {t("assistant.apply_menu")}
              </button>
            </div>
          )}

          {lastTurn.proposals.memory_drafts.map((m, idx) => (
            <div
              key={`${m.content}-${idx}`}
              className="p-4 rounded-lg bg-base-100 flex items-center justify-between gap-4"
            >
              <div>
                <p className="text-sm font-medium">{t("assistant.memory_proposal", { c: m.content })}</p>
                <p className="text-xs opacity-60">{t("assistant.memory_quote", { q: m.evidence_quote })}</p>
              </div>
              <button
                type="button"
                onClick={() => confirmMemory.mutate(m)}
                className="btn btn-xs btn-outline rounded-full shrink-0"
              >
                {t("assistant.confirm_memory")}
              </button>
            </div>
          ))}
        </section>
      )}

      <section className="card card-border bg-card p-6 space-y-3">
        <h2 className="font-bold text-lg">{t("assistant.memories_title")}</h2>
        {(memoriesQuery.data ?? []).length === 0 ? (
          <p className="text-sm opacity-60">{t("assistant.memories_empty")}</p>
        ) : (
          <ul className="divide-y divide-base-200">
            {(memoriesQuery.data ?? []).map((mem) => (
              <li
                key={mem.id}
                className="py-2.5 flex items-center justify-between gap-3 text-sm"
              >
                <div>
                  <p className={mem.active ? "font-medium" : "line-through opacity-50"}>
                    {mem.content}
                  </p>
                  <p className="text-xs opacity-60">{t("assistant.quote", { q: mem.evidence_quote })}</p>
                </div>
                <div className="flex gap-1">
                  <button
                    type="button"
                    onClick={async () => {
                      await patchApiMemoriesById({
                        path: { id: mem.id },
                        body: { active: !mem.active }
                      });
                      void queryClient.invalidateQueries({ queryKey: ["memories"] });
                    }}
                    className="btn btn-xs btn-ghost"
                  >
                    {mem.active ? t("assistant.disable") : t("assistant.enable")}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await deleteApiMemoriesById({ path: { id: mem.id } });
                      void queryClient.invalidateQueries({ queryKey: ["memories"] });
                    }}
                    className="btn btn-xs btn-ghost text-error"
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
