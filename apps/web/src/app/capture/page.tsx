"use client";

import React, { Suspense, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronDown, ClipboardPaste } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  deleteApiCaptureDraftsByIdMutation,
  getApiCaptureDraftsOptions,
  getApiCaptureDraftsQueryKey,
  getApiFoodsOptions,
  getApiFoodsAliasesQueryKey,
  getApiRecipesQueryKey,
  getPhotoUrl,
  postApiCaptureDraftsMutation,
  postApiCaptureExtractMutation,
  postApiCaptureExtractByIdClarifyMutation,
  postApiCaptureSaveMutation,
  postApiCaptureSearchMutation,
  putApiCaptureDraftsByIdMutation,
  type UploadedPhotoDescriptor
} from "@menu-today/api-client";
import { useConfirmDialog } from "@/components/confirm-dialog";
import { PhotoDropzone } from "@/components/photo-dropzone";
import { useTranslations, type useTranslations as useTranslationsFn } from "next-intl";
import {
  CapturePreviewSchema,
  type CaptureClarifyQuestion,
  type CaptureExtraction,
  type CapturePreview,
  type DishRole,
  type Draft,
  type RecipeSummary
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
    preview.recipe.dish_role ? dishRoleLabel(preview.recipe.dish_role, t) : null,
    t("capture.steps_count", { n: preview.recipe.steps.length }),
    t("capture.ingredients_count", { n: preview.ingredients.length }),
    preview.recipe.cook_minutes !== null
      ? t("common.cook_minutes", { n: preview.recipe.cook_minutes })
      : null,
    preview.recipe.servings !== null ? t("common.servings_label", { n: preview.recipe.servings }) : null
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

  const { ask, confirmDialog } = useConfirmDialog();
  const intake = useRef<HTMLTextAreaElement>(null);
  const review = useRef<HTMLDivElement>(null);
  const [dumpText, setDumpText] = useState(() => searchParams.get("text") || searchParams.get("url") || "");
  const [photos, setPhotos] = useState<UploadedPhotoDescriptor[]>([]);
  const [uploading, setUploading] = useState(false);
  const [activeDraft, setActiveDraft] = useState<Draft | null>(null);
  const [dirty, setDirty] = useState(Boolean(dumpText));
  const [extraction, setExtraction] = useState<CaptureExtraction | null>(null);
  const [dishRole, setDishRole] = useState<DishRole | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [aliasMap, setAliasMap] = useState<Record<string, string>>({});
  const [searchInput, setSearchInput] = useState("");
  const [expandedCandidate, setExpandedCandidate] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const draftsQuery = useQuery(getApiCaptureDraftsOptions());
  const foodsQuery = useQuery(getApiFoodsOptions({ query: { limit: 200 } }));
  const refreshDrafts = () => queryClient.invalidateQueries({ queryKey: getApiCaptureDraftsQueryKey() });

  const markChanged = () => {
    setDirty(true);
    setFeedback(null);
  };

  const paste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      const field = intake.current;
      if (!field || field.disabled) return;
      if (!text.trim() || field.value.length - (field.selectionEnd - field.selectionStart) + text.length > field.maxLength) {
        setFeedback(t("capture.paste_failed"));
      } else {
        field.setRangeText(text, field.selectionStart, field.selectionEnd, "end");
        setDumpText(field.value);
        markChanged();
      }
    } catch {
      setFeedback(t("capture.paste_failed"));
    }
    intake.current?.focus();
  };

  const saveRecipeMutation = useMutation({
    ...postApiCaptureSaveMutation(),
    onSuccess: (saved, { body }) => {
      void queryClient.invalidateQueries({ queryKey: getApiRecipesQueryKey() });
      if (body.draft_id) void refreshDrafts();
      if (body.alias_bindings?.length) {
        void queryClient.invalidateQueries({ queryKey: getApiFoodsAliasesQueryKey() });
      }
      router.push(`/recipes/${saved.id}`);
    },
    onError: (error) => {
      if (error.code === "VERSION_CONFLICT") void refreshDrafts();
    }
  });

  const applyExtraction = (data: CaptureExtraction) => {
    markChanged();
    setExtraction(data);
    setDishRole(data.preview.recipe.dish_role);
    setAnswers({});
    setAliasMap({});
    saveRecipeMutation.reset();
    requestAnimationFrame(() => review.current?.focus());
  };

  const extractMutation = useMutation({
    ...postApiCaptureExtractMutation(),
    onSuccess: applyExtraction,
    onError: () => setFeedback(t("capture.extract_failed"))
  });

  const clarifyMutation = useMutation({
    ...postApiCaptureExtractByIdClarifyMutation(),
    onSuccess: applyExtraction
  });

  const questions = extraction?.questions ?? [];
  const submittedAnswers = questions
    .map((q) => ({ id: q.id, answer: answers[q.id]?.trim() ?? "" }))
    .filter((a) => a.answer.length > 0);
  const preview = extraction && {
    ...extraction.preview,
    can_save_recipe:
      extraction.preview.recipe.name.length > 0 &&
      extraction.preview.recipe.steps.length >= 1 &&
      dishRole !== null &&
      extraction.preview.recipe.servings !== null,
    recipe: {
      ...extraction.preview.recipe,
      dish_role: dishRole,
      photos: photos.map((photo, sort) => ({ ...photo, sort }))
    }
  };

  const extract = (prior?: CapturePreview) => {
    setFeedback(null);
    clarifyMutation.reset();
    const trimmed = dumpText.trim();
    const isBareUrl = /^https?:\/\/\S+$/i.test(trimmed);
    extractMutation.mutate({
      body: {
        url: isBareUrl ? trimmed : undefined,
        text: isBareUrl ? undefined : trimmed || undefined,
        photos,
        prior: prior
          ? {
              preview: {
                ...prior,
                recipe: {
                  ...prior.recipe,
                  dish_role: prior.recipe.dish_role ?? undefined,
                  servings: prior.recipe.servings ?? undefined
                }
              },
              answers: submittedAnswers
            }
          : undefined
      }
    });
  };

  const searchMutation = useMutation({
    ...postApiCaptureSearchMutation(),
    onMutate: () => {
      setFeedback(null);
      setExpandedCandidate(null);
    }
  });

  const bindings = Object.entries(aliasMap).map(([alias, food_id]) => ({ alias, food_id }));
  const saveRecipe = (preview: CapturePreview) => {
    const { steps, notes, ...recipe } = preview.recipe;
    if (!recipe.dish_role || recipe.servings === null) return;
    saveRecipeMutation.mutate({
      body: {
        request_id: crypto.randomUUID(),
        draft_id: activeDraft?.id,
        draft_updated_at: activeDraft?.updated_at,
        alias_bindings: bindings.filter((binding) => binding.food_id),
        ai_completed_fields: preview.ai_completed_fields,
        recipe: {
          ...recipe,
          dish_role: recipe.dish_role,
          servings: recipe.servings,
          payload: { steps, notes },
          ingredients: preview.ingredients.map((ing, sort) => ({
            food_id: (aliasMap[ing.raw_name] ?? ing.matched_food_id) || null,
            raw_name: ing.raw_name,
            raw_amount_text: ing.raw_amount_text,
            raw_unit: ing.raw_unit,
            grams: ing.grams,
            input_state: ing.input_state,
            group_label: ing.group_label,
            optional: ing.optional,
            sort
          }))
        }
      }
    });
  };

  const draftSaved = (draft: Draft) => {
    setActiveDraft(draft);
    setDirty(false);
    setFeedback(t("capture.draft_saved"));
    return refreshDrafts();
  };
  const saveDraftMutation = useMutation({
    ...postApiCaptureDraftsMutation(),
    onSuccess: draftSaved,
    onError: () => setFeedback(t("capture.draft_failed_retry"))
  });
  const updateDraft = useMutation({
    ...putApiCaptureDraftsByIdMutation(),
    onSuccess: draftSaved,
    onError: (error) => {
      const stale = error.code === "VERSION_CONFLICT" || error.code === "NOT_FOUND";
      setFeedback(stale ? t("capture.draft_conflict") : t("capture.draft_failed_retry"));
      if (stale) void refreshDrafts();
    }
  });
  const deleteDraft = useMutation({
    ...deleteApiCaptureDraftsByIdMutation(),
    onSuccess: (_, { path }) => {
      if (activeDraft?.id === path.id) {
        setActiveDraft(null);
        markChanged();
      }
      return refreshDrafts();
    }
  });

  const busy = extractMutation.isPending || clarifyMutation.isPending || saveRecipeMutation.isPending ||
    saveDraftMutation.isPending || updateDraft.isPending || deleteDraft.isPending;
  const locked = busy || uploading;
  const hasInput = Boolean(dumpText.trim() || photos.length);

  const saveDraft = () => {
    setFeedback(null);
    const name = preview?.recipe.name || dumpText.trim().split("\n")[0] || t("capture.draft_name_placeholder");
    const body = {
      name: name.slice(0, 160),
      narration: dumpText || null,
      source_url: preview?.recipe.source_url ?? null,
      payload: preview ? {
        ...preview,
        recipe: {
          ...preview.recipe,
          dish_role: preview.recipe.dish_role ?? undefined,
          servings: preview.recipe.servings ?? undefined
        },
        questions,
        answers: submittedAnswers,
        alias_bindings: bindings.map(({ alias, food_id }) => ({ alias, food_id: food_id || null }))
      } : { photos }
    };
    if (activeDraft) {
      updateDraft.mutate({ path: { id: activeDraft.id }, body: { ...body, updated_at: activeDraft.updated_at } });
    } else {
      saveDraftMutation.mutate({ body: { ...body, request_id: crypto.randomUUID(), kind: "recipe_idea" } });
    }
  };

  const openDraft = async (draft: Draft | null) => {
    if (dirty && (hasInput || preview)) {
      const discard = await ask({
        title: t("capture.replace_title"),
        message: t("capture.replace_message"),
        confirmLabel: t("capture.replace")
      });
      if (!discard) return;
    }
    const payload = draft?.payload;
    const parsed = CapturePreviewSchema.safeParse(payload);
    const restored = parsed.success ? parsed.data : null;
    setActiveDraft(draft);
    setDumpText(draft?.narration ?? draft?.source_url ?? "");
    setPhotos(payload?.recipe?.photos ?? payload?.photos ?? []);
    setExtraction(restored ? { extraction_id: "", preview: restored, questions: payload?.questions ?? [] } : null);
    setDishRole(restored?.recipe.dish_role ?? null);
    setAnswers(Object.fromEntries((payload?.answers ?? []).map(({ id, answer }) => [id, answer])));
    setAliasMap(Object.fromEntries((payload?.alias_bindings ?? []).map(({ alias, food_id }) => [alias, food_id ?? ""])));
    setFeedback(null);
    setDirty(false);
    setSearchInput("");
    searchMutation.reset();
    clarifyMutation.reset();
    saveRecipeMutation.reset();
    requestAnimationFrame(() => (restored ? review : intake).current?.focus());
  };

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
          maxLength={500}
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
        maxLength={500}
        value={value}
        onChange={(e) =>
          setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))
        }
        className="input input-sm w-full"
      />
    );
  };

  return (
    <div className="grid min-w-0 items-start gap-5 [overflow-wrap:anywhere] lg:grid-cols-2 lg:gap-6">
      <header className="flex flex-wrap items-center justify-between gap-3 lg:col-span-2">
        <h1 className="text-3xl font-bold tracking-tight">{t("capture.title")}</h1>
        {(activeDraft || preview) && (
          <button type="button" className="btn btn-sm btn-ghost" disabled={locked} onClick={() => void openDraft(null)}>
            {t("capture.start_new")}
          </button>
        )}
      </header>

      <section className="card card-border min-w-0 bg-card p-4 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold text-lg">{t("capture.drop_title")}</h2>
          <button type="button" className="btn btn-outline btn-sm" disabled={busy} onClick={() => void paste()}>
            <ClipboardPaste className="size-4" />
            {t("capture.paste")}
          </button>
        </div>
        {activeDraft && <p className="text-sm font-medium">{t("capture.editing", { name: activeDraft.name })}</p>}
        <p id="capture-hint" className="text-sm opacity-70">{t("capture.drop_hint")}</p>
        <PhotoDropzone
          key={activeDraft?.id}
          photos={photos}
          maxPhotos={5}
          disabled={busy}
          onPhotosChange={(next) => {
            setPhotos(next);
            markChanged();
          }}
          onUploadingChange={setUploading}
          onError={setFeedback}
        >
          <textarea
            ref={intake}
            aria-label={t("capture.text_label")}
            aria-describedby="capture-hint"
            rows={5}
            maxLength={40000}
            disabled={busy}
            value={dumpText}
            onChange={(e) => {
              setDumpText(e.target.value);
              markChanged();
            }}
            placeholder={t("capture.text_placeholder")}
            className="textarea min-w-0 w-full scroll-mt-24 text-base sm:text-sm"
          />
        </PhotoDropzone>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={locked || !hasInput}
            onClick={() => extract()}
            className="btn btn-primary rounded-full"
          >
            {extractMutation.isPending ? t("capture.extracting") : t("capture.extract")}
          </button>
          <button
            type="button"
            disabled={locked || (!hasInput && !preview)}
            onClick={saveDraft}
            className="btn btn-outline rounded-full"
          >
            {activeDraft ? t("capture.update_draft") : t("capture.save_draft")}
          </button>
        </div>
        {feedback && <p role="status" className="text-sm">{feedback}</p>}
      </section>

      <div
        ref={review}
        hidden={!preview}
        role="group"
        tabIndex={-1}
        aria-label={t("capture.preview_eyebrow")}
        onChange={markChanged}
        className="min-w-0 scroll-mt-24 space-y-5 rounded-box focus-visible:outline-primary lg:col-start-2 lg:row-start-2 lg:row-span-3"
      >
        {preview && extraction && questions.length > 0 && (
          <fieldset disabled={busy} className="card card-border min-w-0 bg-card p-4 sm:p-6 space-y-4 border-primary">
            <h2 className="font-bold text-lg">{t("capture.questions_title")}</h2>
            <div className="space-y-3">
              {questions.map((q) => (
                <label key={q.id} className="block space-y-1">
                  <span className="text-sm font-medium">{q.question}</span>
                  {renderQuestionControl(q)}
                </label>
              ))}
            </div>
            {clarifyMutation.isError && <p role="alert" className="text-sm text-error">{t("capture.clarify_failed_retry")}</p>}
            <button
              type="button"
              disabled={locked || !submittedAnswers.length}
              onClick={() => {
                if (!extraction.extraction_id) {
                  extract(preview);
                } else {
                  clarifyMutation.mutate({ path: { id: extraction.extraction_id }, body: { answers: submittedAnswers } });
                }
              }}
              className="btn btn-primary btn-sm rounded-full"
            >
              {clarifyMutation.isPending ? t("capture.organizing") : t("capture.submit_answers")}
            </button>
          </fieldset>
        )}

        {preview && <fieldset
          id="capture-preview"
          disabled={busy}
          className="card card-border min-w-0 bg-card p-4 sm:p-6 space-y-4 border-primary"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="eyebrow">{t("capture.preview_eyebrow")}</p>
              <h2 className="text-xl font-bold">{preview.recipe.name || t("common.untitled_recipe")}</h2>
              {preview.recipe.source_url?.startsWith("https://") && (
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
              aria-label={t("capture_field.dish_role")}
              value={dishRole ?? ""}
              onChange={(e) => setDishRole((e.target.value || null) as DishRole | null)}
              className="select select-sm min-w-0 max-w-full"
            >
              <option value="">{t("common.select_placeholder")}</option>
              {DISH_ROLES.map((role) => (
                <option key={role} value={role}>
                  {t(`dish_role.${role}`)}
                </option>
              ))}
            </select>
          </div>

          {preview.ai_completed_fields.length > 0 && (
            <div className="alert flex bg-secondary text-secondary-content text-sm">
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
            {preview.recipe.servings !== null && (
              <span>{t("capture.servings_meta", { n: preview.recipe.servings })}</span>
            )}
            {preview.recipe.prep_minutes !== null && (
              <span>{t("common.prep_minutes", { n: preview.recipe.prep_minutes })}</span>
            )}
            {preview.recipe.cook_minutes !== null && (
              <span>{t("common.cook_minutes", { n: preview.recipe.cook_minutes })}</span>
            )}
            {preview.recipe.tags.map((t) => (
              <span key={t} className="badge badge-xs badge-ghost max-w-full h-auto whitespace-normal">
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
              {foodsQuery.isError && <p role="alert" className="text-sm text-error">{t("common.load_failed")}</p>}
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
                      <span className="badge badge-xs badge-success max-w-full h-auto whitespace-normal">
                        {t("capture.matched", { name: ing.matched_food_name ?? "" })}
                      </span>
                    ) : (
                      <select
                        aria-label={t("capture.binding_label", { name: ing.raw_name })}
                        value={aliasMap[ing.raw_name] ?? ing.matched_food_id ?? ""}
                        onChange={(e) =>
                          setAliasMap((prev) => ({
                            ...prev,
                            [ing.raw_name]: e.target.value
                          }))
                        }
                        className="select select-sm min-w-0 max-w-full"
                      >
                        <option value="">{t("capture.skip_binding")}</option>
                        {foodsQuery.data?.items.map((f) => (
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

          {saveRecipeMutation.isError && (
            <p role="alert" className="text-sm text-error">
              {saveRecipeMutation.error.code === "VERSION_CONFLICT" ? t("capture.draft_conflict") : t("capture.save_failed_retry")}
            </p>
          )}
          {!preview.can_save_recipe && <p className="text-sm">{t("capture.incomplete")}</p>}
          <button
            type="button"
            disabled={locked || !preview.can_save_recipe}
            onClick={() => saveRecipe(preview)}
            className="btn btn-primary rounded-full"
          >
            {t("capture.confirm_save")}
          </button>
        </fieldset>}
      </div>

      <section className="card card-border min-w-0 bg-card p-4 sm:p-6 space-y-3">
        <h2 className="font-bold text-lg">{t("capture.search_title")}</h2>
        <div className="flex gap-2">
          <input
            type="text"
            aria-label={t("capture.search_title")}
            maxLength={160}
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder={t("capture.search_placeholder")}
            className="input input-sm min-w-0 flex-1"
          />
          <button
            type="button"
            disabled={searchMutation.isPending || !searchInput.trim()}
            onClick={() => searchMutation.mutate({ body: { query: searchInput.trim() } })}
            className="btn btn-sm btn-outline rounded-full"
          >
            {searchMutation.isPending ? t("capture.searching") : t("capture.search")}
          </button>
        </div>
        {searchMutation.isError && <p role="alert" className="text-sm text-error">{t("capture.search_failed_retry")}</p>}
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
              const kindLabel = t(`capture.kind_${cand.kind}`);
              const detailId = `capture-detail-${cand.key}`;
              return (
                <div
                  key={cand.key}
                  className={`rounded-lg border transition-colors ${
                    cand.kind === "knowledge"
                      ? "border-secondary bg-secondary text-secondary-content"
                      : "border-base-300 bg-base-100"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 p-3">
                    <button
                      type="button"
                      aria-expanded={expanded}
                      aria-controls={detailId}
                      onClick={() => setExpandedCandidate(expanded ? null : cand.key)}
                      className="flex min-w-0 flex-auto basis-44 items-center gap-2 rounded text-left focus-visible:outline-2"
                    >
                      <ChevronDown aria-hidden className={`size-4 shrink-0 ${expanded ? "rotate-180" : ""}`} />
                      <span className="min-w-0">
                        <span className="font-medium">{cand.name}</span>
                        <span className="badge badge-xs ml-2 align-middle">{kindLabel}</span>
                        {cand.sourceLabel && <span className="block text-xs opacity-70">{cand.sourceLabel}</span>}
                        <span className="block text-xs opacity-70">{cand.meta.join(" · ")}</span>
                      </span>
                    </button>
                    {cand.kind === "library" ? (
                      <a
                        href={`/recipes/${cand.id}`}
                        className="btn btn-sm btn-ghost shrink-0"
                      >
                        {t("capture.open_recipe")}
                      </a>
                    ) : (
                      <button
                        type="button"
                        disabled={locked}
                        onClick={() => applyExtraction({ extraction_id: "", preview: cand.preview, questions: [] })}
                        className="btn btn-sm btn-primary rounded-full shrink-0"
                      >
                        {t("capture.use_version")}
                      </button>
                    )}
                  </div>
                  <div id={detailId} hidden={!expanded} className="px-3 pb-3 pt-2 border-t border-base-300/60">
                    <CandidateDetailBody candidate={cand} />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className={`card card-border min-w-0 bg-card p-4 sm:p-6 space-y-3 ${preview ? "" : "lg:col-span-2"}`}>
        <h2 className="font-bold text-lg">{t("capture.drafts_title")}</h2>
        {draftsQuery.isError && <p role="alert" className="text-sm text-error">{t("common.load_failed")}</p>}
        {deleteDraft.isError && <p role="alert" className="text-sm text-error">{t("common.save_failed_sentence")}</p>}
        {draftsQuery.isSuccess && draftsQuery.data.items.length === 0 ? (
          <p className="text-sm opacity-60">{t("capture.drafts_empty")}</p>
        ) : (
          <ul className="divide-y divide-base-200">
            {draftsQuery.data?.items.map((draft) => {
              const thumbnail = draft.payload?.recipe?.photos[0] ?? draft.payload?.photos?.[0];
              return (
                <li key={draft.id} className="flex flex-wrap items-center gap-2 py-3 text-sm">
                  {thumbnail && <img src={getPhotoUrl(thumbnail.thumb_path)} alt="" className="size-12 rounded object-cover" />}
                  <div className="min-w-0 flex-1 basis-36">
                    <p className="font-medium">{draft.name}</p>
                    {draft.source_url && <p className="text-xs opacity-60">{draft.source_url}</p>}
                  </div>
                  <button
                    type="button"
                    disabled={locked}
                    onClick={() => void openDraft(draft)}
                    className="btn btn-sm btn-outline"
                  >
                    {t("capture.resume")}
                  </button>
                  <button
                    type="button"
                    disabled={locked}
                    onClick={async () => {
                      const confirmed = await ask({
                        title: t("capture.delete_title"),
                        message: t("capture.delete_message", { name: draft.name }),
                        confirmLabel: t("common.delete"),
                        destructive: true
                      });
                      if (confirmed) deleteDraft.mutate({ path: { id: draft.id } });
                    }}
                    className="btn btn-sm btn-ghost text-error"
                  >
                    {t("common.delete")}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      {confirmDialog}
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