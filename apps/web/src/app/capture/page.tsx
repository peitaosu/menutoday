"use client";

import React, { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  deleteApiCaptureDraftsById,
  getApiCaptureDrafts,
  getApiFoods,
  getPhotoUrl,
  postApiCaptureDrafts,
  postApiCaptureExtract,
  postApiCaptureExtractByIdClarify,
  postApiCaptureSave,
  postApiCaptureSearch,
  type UploadedPhotoDescriptor
} from "@menu-today/api-client";
import { PhotoDropzone } from "@/components/photo-dropzone";
import { useTranslations, type useTranslations as useTranslationsFn } from "next-intl";
import { DISH_ROLE_LABELS, type DishRole, type RecipeSummary } from "@menu-today/domain/schemas";
import type {
  CaptureClarifyQuestion,
  CaptureExtraction,
  CapturePreview
} from "@menu-today/domain/schemas";

const DISH_ROLES: DishRole[] = [
  "meat",
  "vegetable",
  "mixed",
  "soup",
  "staple",
  "cold_dish",
  "dessert",
  "drink",
  "condiment"
];

type TranslateFn = ReturnType<typeof useTranslationsFn>;

function extractErrorMessage(err: unknown, fallback: string): string {
  const e = err as { message?: string; code?: string } | undefined;
  return e?.message ?? fallback;
}

function dishRoleLabel(role: string, t: TranslateFn): string {
  const key = `dish_role.${role}`;
  return t.has(key) ? t(key) : role;
}

function fieldLabel(field: string, t: TranslateFn): string {
  const key = `capture_field.${field}`;
  return t.has(key) ? t(key) : field;
}

type SearchCandidate =
  | {
      key: string;
      kind: "library";
      id: string;
      name: string;
      sourceLabel: string;
      description: string;
      meta: string[];
    }
  | {
      key: string;
      kind: "web" | "knowledge";
      name: string;
      sourceLabel: string;
      description: string;
      meta: string[];
      preview: CapturePreview;
    };

function previewCandidate(
  kind: "web" | "knowledge",
  idx: number,
  preview: CapturePreview,
  t: TranslateFn
): SearchCandidate {
  const meta = [
    dishRoleLabel(preview.recipe.dish_role, t),
    t("capture.steps_count", { n: preview.recipe.steps.length }),
    t("capture.ingredients_count", { n: preview.ingredients.length }),
    preview.recipe.cook_minutes !== null
      ? t("common.cook_minutes", { n: preview.recipe.cook_minutes })
      : null,
    t("common.servings_label", { n: preview.recipe.servings })
  ].filter((x): x is string => Boolean(x));
  return {
    key: `${kind}-${idx}`,
    kind,
    name: preview.recipe.name || t("common.untitled_recipe"),
    sourceLabel: preview.recipe.source_name ?? preview.recipe.source_url ?? "",
    description: preview.recipe.description,
    meta,
    preview
  };
}

function libraryCandidate(
  summary: RecipeSummary,
  idx: number,
  t: TranslateFn
): SearchCandidate {
  const meta = [
    dishRoleLabel(summary.dish_role, t),
    summary.cook_minutes !== null
      ? t("common.cook_minutes", { n: summary.cook_minutes })
      : null,
    t("common.servings_label", { n: summary.servings }),
    summary.favorite ? t("common.favorite") : null
  ].filter((x): x is string => Boolean(x));
  return {
    key: `library-${summary.id}`,
    kind: "library",
    id: summary.id,
    name: summary.name,
    sourceLabel: summary.source_name ?? "",
    description: summary.description,
    meta
  };
}

function CandidateDetailBody({
  candidate,
  maxSteps = 6
}: {
  candidate: SearchCandidate;
  maxSteps?: number;
}) {
  const t = useTranslations();
  if (candidate.kind === "library") {
    return (
      <div className="space-y-1">
        {candidate.description && (
          <p className="text-xs opacity-80">{candidate.description}</p>
        )}
        <p className="text-xs opacity-70">
          {t("capture.in_library_note")}
        </p>
      </div>
    );
  }
  const preview = candidate.preview;
  const shownSteps = preview.recipe.steps.slice(0, maxSteps);
  return (
    <div className="space-y-2">
      {preview.recipe.description && (
        <p className="text-xs opacity-80">{preview.recipe.description}</p>
      )}
      {preview.ingredients.length > 0 && (
        <div>
          <p className="text-xs font-semibold opacity-70">{t("common.ingredients")}</p>
          <ul className="text-xs opacity-80 list-disc list-inside">
            {preview.ingredients.map((ing, idx) => (
              <li key={`${ing.raw_name}-${idx}`}>
                {ing.raw_name} {ing.raw_amount_text}
              </li>
            ))}
          </ul>
        </div>
      )}
      {shownSteps.length > 0 && (
        <div>
          <p className="text-xs font-semibold opacity-70">
            {preview.recipe.steps.length > maxSteps
              ? t("capture.steps_partial", {
                  a: maxSteps,
                  b: preview.recipe.steps.length
                })
              : t("common.steps")}
          </p>
          <ol className="text-xs opacity-80 list-decimal list-inside">
            {shownSteps.map((s) => (
              <li key={s.step_no}>{s.instruction}</li>
            ))}
          </ol>
        </div>
      )}
      {preview.ai_completed_fields.length > 0 && (
        <p className="text-xs">
          <span className="badge badge-xs badge-warning mr-1">{t("capture.ai_filled_badge")}</span>
          {preview.ai_completed_fields
            .map((f) => fieldLabel(f, t))
            .join(t("common.list_separator"))}
        </p>
      )}
    </div>
  );
}

function CaptureContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const t = useTranslations();

  const [dumpText, setDumpText] = useState("");
  const [photos, setPhotos] = useState<UploadedPhotoDescriptor[]>([]);
  const [clipboardHint, setClipboardHint] = useState<string | null>(null);
  const [extraction, setExtraction] = useState<CaptureExtraction | null>(null);
  const [dishRole, setDishRole] = useState<DishRole>("mixed");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [aliasMap, setAliasMap] = useState<Record<string, string>>({});
  const [searchInput, setSearchInput] = useState("");
  const [expandedCandidate, setExpandedCandidate] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    const qText = searchParams.get("text");
    const qUrl = searchParams.get("url");
    if (qUrl) setDumpText(qUrl);
    if (qText) setDumpText(qText);
  }, [searchParams]);

  useEffect(() => {
    const checkClipboard = async () => {
      try {
        if (!navigator.clipboard?.readText) return;
        const text = (await navigator.clipboard.readText()).trim();
        if (/^https:\/\//.test(text) && text !== dumpText) {
          setClipboardHint(text);
        }
      } catch {
        return;
      }
    };
    window.addEventListener("focus", checkClipboard);
    return () => window.removeEventListener("focus", checkClipboard);
  }, [dumpText]);

  const draftsQuery = useQuery({
    queryKey: ["capture-drafts"],
    queryFn: async () => {
      const res = await getApiCaptureDrafts();
      return res.data?.items ?? [];
    }
  });

  const foodsQuery = useQuery({
    queryKey: ["foods-capture"],
    queryFn: async () => {
      const res = await getApiFoods({ query: { limit: 200 } });
      return res.data?.items ?? [];
    }
  });

  const adoptPreview = (preview: CapturePreview) => {
    setExtraction({
      extraction_id: "",
      preview,
      questions: []
    });
    setDishRole(preview.recipe.dish_role);
    setAliasMap({});
    setAnswers({});
    setFeedback(null);
    requestAnimationFrame(() => {
      document
        .getElementById("capture-preview")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  };

  const extractMutation = useMutation({
    mutationFn: async () => {
      setFeedback(null);
      setExtraction(null);
      const trimmed = dumpText.trim();
      const isBareUrl = /^https?:\/\/\S+$/i.test(trimmed);
      const res = await postApiCaptureExtract({
        body: {
          url: isBareUrl ? trimmed : undefined,
          text: isBareUrl ? undefined : trimmed || undefined,
          photos: photos
        }
      });
      if (res.error) {
        throw new Error(extractErrorMessage(res.error, t("capture.extract_failed")));
      }
      return res.data ?? null;
    },
    onSuccess: (data) => {
      if (data) {
        setExtraction(data);
        setDishRole(data.preview.recipe.dish_role);
        setAnswers({});
      }
    },
    onError: (err) => {
      setFeedback(extractErrorMessage(err, t("capture.extract_failed")));
    }
  });

  const clarifyMutation = useMutation({
    mutationFn: async () => {
      if (!extraction || !extraction.extraction_id) return null;
      const payload = extraction.questions
        .map((q) => ({ id: q.id, answer: answers[q.id]?.trim() ?? "" }))
        .filter((a) => a.answer.length > 0);
      if (payload.length === 0) return null;
      const res = await postApiCaptureExtractByIdClarify({
        path: { id: extraction.extraction_id },
        body: { answers: payload }
      });
      if (res.error) {
        throw new Error(extractErrorMessage(res.error, t("capture.clarify_failed")));
      }
      return res.data ?? null;
    },
    onSuccess: (data) => {
      if (data) {
        setExtraction(data);
        setDishRole(data.preview.recipe.dish_role);
        setAnswers({});
      }
    },
    onError: (err) => {
      setFeedback(extractErrorMessage(err, t("capture.clarify_failed_retry")));
    }
  });

  const searchMutation = useMutation({
    mutationFn: async () => {
      setFeedback(null);
      setExpandedCandidate(null);
      const res = await postApiCaptureSearch({
        body: { query: searchInput.trim() }
      });
      if (res.error) {
        throw new Error(extractErrorMessage(res.error, t("capture.search_failed")));
      }
      return res.data ?? null;
    },
    onError: (err) => {
      setFeedback(extractErrorMessage(err, t("capture.search_failed_retry")));
    }
  });

  const saveRecipeMutation = useMutation({
    mutationFn: async () => {
      if (!extraction) return null;
      const preview = extraction.preview;
      const aliasBindings = Object.entries(aliasMap)
        .filter(([, foodId]) => Boolean(foodId))
        .map(([alias, food_id]) => ({ alias, food_id }));

      const res = await postApiCaptureSave({
        body: {
          request_id: `cap-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          alias_bindings: aliasBindings,
          ai_completed_fields: preview.ai_completed_fields,
          recipe: {
            name: preview.recipe.name,
            description: preview.recipe.description,
            dish_role: dishRole,
            prep_minutes: preview.recipe.prep_minutes,
            cook_minutes: preview.recipe.cook_minutes,
            servings: preview.recipe.servings,
            seasons: preview.recipe.seasons,
            tags: preview.recipe.tags,
            payload: {
              steps: preview.recipe.steps,
              notes: preview.recipe.notes
            },
            ingredients: preview.ingredients.map((ing, idx) => ({
              food_id: aliasMap[ing.raw_name] ?? ing.matched_food_id,
              raw_name: ing.raw_name,
              raw_amount_text: ing.raw_amount_text,
              raw_unit: ing.raw_unit,
              grams: ing.grams,
              input_state: ing.input_state,
              group_label: ing.group_label,
              optional: ing.optional,
              sort: idx
            })),
            photos: preview.recipe.photos,
            source_name: preview.recipe.source_name,
            source_url: preview.recipe.source_url,
            source_raw: preview.recipe.source_raw
          }
        }
      });
      if (res.error) {
        throw new Error(extractErrorMessage(res.error, t("common.save_failed_sentence")));
      }
      return res.data ?? null;
    },
    onSuccess: (saved) => {
      if (saved) {
        router.push(`/recipes/${saved.id}`);
      }
    },
    onError: (err) => {
      setFeedback(extractErrorMessage(err, t("capture.save_failed_retry")));
    }
  });

  const saveDraftMutation = useMutation({
    mutationFn: async () => {
      const name =
        extraction?.preview.recipe.name ||
        dumpText.split("\n")[0]?.trim() ||
        searchInput.trim() ||
        t("capture.draft_name_placeholder");
      const res = await postApiCaptureDrafts({
        body: {
          request_id: `draft-${Date.now()}`,
          kind: "recipe_idea",
          name,
          narration: dumpText.trim() || null,
          payload: extraction ? (extraction.preview as never) : undefined
        }
      });
      if (res.error) {
        throw new Error(extractErrorMessage(res.error, t("capture.draft_failed")));
      }
      return res.data ?? null;
    },
    onSuccess: () => {
      setFeedback(t("capture.draft_saved"));
      void queryClient.invalidateQueries({ queryKey: ["capture-drafts"] });
    },
    onError: (err) => {
      setFeedback(extractErrorMessage(err, t("capture.draft_failed_retry")));
    }
  });

  const preview = extraction?.preview ?? null;
  const questions: CaptureClarifyQuestion[] = extraction?.questions ?? [];

  const renderQuestionControl = (q: CaptureClarifyQuestion) => {
    const value = answers[q.id] ?? "";
    if (q.options && q.options.length > 0) {
      return (
        <select
          value={value}
          onChange={(e) =>
            setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))
          }
          className="select select-sm w-full"
        >
          <option value="">{t("common.select_placeholder")}</option>
          {q.options.map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </select>
      );
    }
    if (q.kind === "dish_role") {
      return (
        <select
          value={value}
          onChange={(e) =>
            setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))
          }
          className="select select-sm w-full"
        >
          <option value="">{t("common.select_placeholder")}</option>
          {DISH_ROLES.map((role) => (
            <option key={role} value={role}>
              {t(`dish_role.${role}`)}
            </option>
          ))}
        </select>
      );
    }
    if (q.kind === "servings") {
      return (
        <input
          type="number"
          min={1}
          value={value}
          onChange={(e) =>
            setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))
          }
          placeholder={t("capture.servings_placeholder")}
          className="input input-sm w-full"
        />
      );
    }
    if (q.kind === "steps") {
      return (
        <textarea
          rows={3}
          value={value}
          onChange={(e) =>
            setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))
          }
          placeholder={t("capture.steps_placeholder")}
          className="textarea w-full"
        />
      );
    }
    return (
      <input
        type="text"
        value={value}
        onChange={(e) =>
          setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))
        }
        className="input input-sm w-full"
      />
    );
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">{t("capture.title")}</h1>
        </div>
      </div>

      {clipboardHint && (
        <div className="alert bg-secondary text-secondary-content flex items-center justify-between">
          <span className="text-sm truncate">
            {t("capture.clipboard_link", { url: clipboardHint })}
          </span>
          <button
            type="button"
            onClick={() => {
              setDumpText(clipboardHint);
              setClipboardHint(null);
            }}
            className="btn btn-xs btn-primary rounded-full"
          >
            {t("capture.fill_input")}
          </button>
        </div>
      )}

      <section className="card card-border bg-card p-6 space-y-4">
        <h2 className="font-bold text-lg">{t("capture.drop_title")}</h2>
        <p className="text-sm opacity-65">
          {t("capture.drop_hint")}
        </p>
        <textarea
          rows={5}
          value={dumpText}
          onChange={(e) => setDumpText(e.target.value)}
          placeholder={t("capture.text_placeholder")}
          className="textarea w-full"
        />
        <PhotoDropzone
          photos={photos}
          onPhotosChange={setPhotos}
          onError={(message) => setFeedback(message)}
        />
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={extractMutation.isPending || (!dumpText.trim() && photos.length === 0)}
            onClick={() => extractMutation.mutate()}
            className="btn btn-primary btn-sm rounded-full"
          >
            {extractMutation.isPending ? t("capture.extracting") : t("capture.extract")}
          </button>
          <button
            type="button"
            disabled={saveDraftMutation.isPending}
            onClick={() => saveDraftMutation.mutate()}
            className="btn btn-outline btn-sm rounded-full"
          >
            {t("capture.save_draft")}
          </button>
        </div>
        {feedback && <p className="text-sm text-warning">{feedback}</p>}
      </section>

      {questions.length > 0 && (
        <section className="card card-border bg-card p-6 space-y-4 border-primary">
          <h2 className="font-bold text-lg">{t("capture.questions_title")}</h2>
          <div className="space-y-3">
            {questions.map((q) => (
              <div key={q.id} className="space-y-1">
                <p className="text-sm font-medium">{q.question}</p>
                {renderQuestionControl(q)}
              </div>
            ))}
          </div>
          <button
            type="button"
            disabled={clarifyMutation.isPending}
            onClick={() => clarifyMutation.mutate()}
            className="btn btn-primary btn-sm rounded-full"
          >
            {clarifyMutation.isPending ? t("capture.organizing") : t("capture.submit_answers")}
          </button>
        </section>
      )}

      {preview && (
        <section
          id="capture-preview"
          className="card card-border bg-card p-6 space-y-4 border-primary"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="eyebrow">{t("capture.preview_eyebrow")}</p>
              <h2 className="text-xl font-bold">{preview.recipe.name || t("common.untitled_recipe")}</h2>
              {preview.recipe.source_url && (
                <a
                  href={preview.recipe.source_url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs opacity-60 underline"
                >
                  {preview.recipe.source_name ?? preview.recipe.source_url}
                </a>
              )}
            </div>
            <select
              value={dishRole}
              onChange={(e) => setDishRole(e.target.value as DishRole)}
              className="select select-sm"
            >
              {DISH_ROLES.map((role) => (
                <option key={role} value={role}>
                  {t(`dish_role.${role}`)}
                </option>
              ))}
            </select>
          </div>

          {preview.ai_completed_fields.length > 0 && (
            <div className="alert bg-secondary text-secondary-content text-sm">
              <span>
                {t("capture.ai_confirmed_note")}
                {preview.ai_completed_fields
                  .map((f) => fieldLabel(f, t))
                  .join(t("common.list_separator"))}
              </span>
            </div>
          )}

          {preview.recipe.description && (
            <p className="text-sm opacity-80">{preview.recipe.description}</p>
          )}

          <div className="flex flex-wrap gap-3 text-xs opacity-70">
            <span>{t("capture.servings_meta", { n: preview.recipe.servings })}</span>
            {preview.recipe.prep_minutes !== null && (
              <span>{t("common.prep_minutes", { n: preview.recipe.prep_minutes })}</span>
            )}
            {preview.recipe.cook_minutes !== null && (
              <span>{t("common.cook_minutes", { n: preview.recipe.cook_minutes })}</span>
            )}
            {preview.recipe.tags.map((t) => (
              <span key={t} className="badge badge-xs badge-ghost">
                {t}
              </span>
            ))}
          </div>

          {preview.recipe.photos.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {preview.recipe.photos.map((p) => (
                <img
                  key={p.webp_path}
                  src={getPhotoUrl(p.thumb_path)}
                  alt={preview.recipe.name}
                  className="w-20 h-20 object-cover rounded-lg border border-base-300"
                />
              ))}
            </div>
          )}

          {preview.ingredients.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-semibold opacity-70">{t("capture.ingredient_matching")}</p>
              <ul className="space-y-1.5">
                {preview.ingredients.map((ing, idx) => (
                  <li
                    key={`${ing.raw_name}-${idx}`}
                    className="flex flex-wrap items-center justify-between gap-2 text-sm p-2 rounded bg-base-100"
                  >
                    <span>
                      {ing.raw_name} {ing.raw_amount_text}
                    </span>
                    {ing.confidence === "exact" ? (
                      <span className="badge badge-xs badge-success">
                        {t("capture.matched", { name: ing.matched_food_name ?? "" })}
                      </span>
                    ) : (
                      <select
                        value={aliasMap[ing.raw_name] ?? ing.matched_food_id ?? ""}
                        onChange={(e) =>
                          setAliasMap((prev) => ({
                            ...prev,
                            [ing.raw_name]: e.target.value
                          }))
                        }
                        className="select select-xs"
                      >
                        <option value="">{t("capture.skip_binding")}</option>
                        {(foodsQuery.data ?? []).map((f) => (
                          <option key={f.id} value={f.id}>
                            {t("capture.bind_to", { name: f.name })}
                          </option>
                        ))}
                      </select>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {preview.recipe.steps.length > 0 && (
            <div className="space-y-1">
              <p className="text-xs font-semibold opacity-70">
                {t("capture.steps_prefix", { n: preview.recipe.steps.length })}
              </p>
              <ol className="list-decimal list-inside text-sm space-y-1">
                {preview.recipe.steps.map((s) => (
                  <li key={s.step_no}>{s.instruction}</li>
                ))}
              </ol>
            </div>
          )}

          {preview.recipe.notes && (
            <p className="text-sm opacity-70">{t("capture.tips_prefix", { n: preview.recipe.notes })}</p>
          )}

          <button
            type="button"
            disabled={saveRecipeMutation.isPending}
            onClick={() => saveRecipeMutation.mutate()}
            className="btn btn-primary rounded-full"
          >
            {t("capture.confirm_save")}
          </button>
        </section>
      )}

      <section className="card card-border bg-card p-6 space-y-3">
        <h2 className="font-bold text-lg">{t("capture.search_title")}</h2>
        <div className="flex gap-2">
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder={t("capture.search_placeholder")}
            className="input input-sm flex-1"
          />
          <button
            type="button"
            disabled={searchMutation.isPending || !searchInput.trim()}
            onClick={() => searchMutation.mutate()}
            className="btn btn-sm btn-outline rounded-full"
          >
            {searchMutation.isPending ? t("capture.searching") : t("capture.search")}
          </button>
        </div>
        {searchMutation.data && (
          <div className="space-y-2 text-sm">
            <p className="text-xs opacity-60">
              {t("capture.search_hint")}
            </p>
            {[
              ...(searchMutation.data.library_matches ?? []).map((m, idx) =>
                libraryCandidate(m, idx, t)
              ),
              ...(searchMutation.data.summarized_recipes ?? []).map((c, idx) =>
                previewCandidate(
                  (searchMutation.data.web_sources ?? []).length > 0 ? "web" : "knowledge",
                  idx,
                  c,
                  t
                )
              )
            ].map((cand) => {
              const expanded = expandedCandidate === cand.key;
              const kindLabel =
                cand.kind === "library"
                  ? t("capture.kind_library")
                  : cand.kind === "web"
                    ? t("capture.kind_web")
                    : t("capture.kind_knowledge");
              return (
                <div
                  key={cand.key}
                  className={`rounded-lg border transition-colors ${
                    cand.kind === "knowledge"
                      ? "border-secondary bg-secondary text-secondary-content"
                      : "border-base-300 bg-base-100"
                  }`}
                >
                  <div
                    className="flex items-center justify-between gap-2 p-3 cursor-pointer"
                    onClick={() => setExpandedCandidate(expanded ? null : cand.key)}
                  >
                    <div className="min-w-0">
                      <p className="font-medium truncate">
                        {cand.name}
                        <span className="badge badge-xs ml-2 align-middle">{kindLabel}</span>
                      </p>
                      {cand.sourceLabel && (
                        <p className="text-xs opacity-65 truncate">{cand.sourceLabel}</p>
                      )}
                      <p className="text-xs opacity-65">{cand.meta.join(" · ")}</p>
                    </div>
                    {cand.kind === "library" ? (
                      <a
                        href={`/recipes/${cand.id}`}
                        onClick={(e) => e.stopPropagation()}
                        className="btn btn-xs btn-ghost shrink-0"
                      >
                        {t("capture.open_recipe")}
                      </a>
                    ) : (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          adoptPreview(cand.preview);
                        }}
                        className="btn btn-xs btn-primary rounded-full shrink-0"
                      >
                        {t("capture.use_version")}
                      </button>
                    )}
                  </div>
                  {expanded && (
                    <div className="px-3 pb-3 pt-2 border-t border-base-300/60">
                      <CandidateDetailBody candidate={cand} />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="card card-border bg-card p-6 space-y-3">
        <h2 className="font-bold text-lg">{t("capture.drafts_title")}</h2>
        {(draftsQuery.data ?? []).length === 0 ? (
          <p className="text-sm opacity-60">{t("capture.drafts_empty")}</p>
        ) : (
          <ul className="divide-y divide-base-200">
            {(draftsQuery.data ?? []).map((draft) => (
              <li
                key={draft.id}
                className="py-2 flex items-center justify-between text-sm"
              >
                <div>
                  <p className="font-medium">{draft.name}</p>
                  {draft.source_url && (
                    <p className="text-xs opacity-60">{draft.source_url}</p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await deleteApiCaptureDraftsById({ path: { id: draft.id } });
                    void queryClient.invalidateQueries({ queryKey: ["capture-drafts"] });
                  }}
                  className="btn btn-xs btn-ghost text-error"
                >
                  {t("common.delete")}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export default function CapturePage() {
  const t = useTranslations();
  return (
    <Suspense fallback={<div className="py-12 text-center">{t("common.loading")}</div>}>
      <CaptureContent />
    </Suspense>
  );
}