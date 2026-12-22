"use client";

import React, { useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  deleteApiRecipesById,
  getApiRecipesById,
  getPhotoUrl,
  patchApiRecipesByIdFavorite,
  putApiRecipesById,
  type UploadedPhotoDescriptor
} from "@menu-today/api-client";
import type { DishRole } from "@menu-today/domain/schemas";
import { PhotoDropzone } from "@/components/photo-dropzone";
import { useConfirmDialog } from "@/components/confirm-dialog";
import { StepsEditor, type StepDraft } from "@/components/steps-editor";
import { BackLink } from "@/components/back-link";
import { useTranslations } from "next-intl";

const EDIT_ROLES: DishRole[] = [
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

export default function RecipeDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const t = useTranslations();
  const [targetServings, setTargetServings] = useState<number | null>(null);
  const [cookMode, setCookMode] = useState(false);
  const [stepIdx, setStepIdx] = useState(0);
  const [timerLeft, setTimerLeft] = useState<number | null>(null);
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);

  const [editing, setEditing] = useState(false);
  const { ask, confirmDialog } = useConfirmDialog();
  const [editName, setEditName] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [editRole, setEditRole] = useState<DishRole>("mixed");
  const [editCookMin, setEditCookMin] = useState<number>(20);
  const [editServings, setEditServings] = useState<number>(2);
  const [editSteps, setEditSteps] = useState<StepDraft[]>([{ instruction: "" }]);
  const [editPhotos, setEditPhotos] = useState<UploadedPhotoDescriptor[]>([]);
  const [editError, setEditError] = useState<string | null>(null);
  const [conflictDetected, setConflictDetected] = useState(false);

  const recipeQuery = useQuery({
    queryKey: ["recipe", params.id],
    queryFn: async () => {
      const res = await getApiRecipesById({ path: { id: params.id } });
      return res.data ?? null;
    }
  });

  const favMutation = useMutation({
    mutationFn: async (favorite: boolean) => {
      await patchApiRecipesByIdFavorite({
        path: { id: params.id },
        body: { favorite }
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["recipe", params.id] });
    }
  });

  const updateMutation = useMutation({
    mutationFn: async () => {
      const current = recipeQuery.data;
      if (!current) return;
      setEditError(null);
      setConflictDetected(false);

      const steps = editSteps
        .map((s) => ({ ...s, instruction: s.instruction.trim() }))
        .filter((s) => s.instruction)
        .map((s, idx) => ({ step_no: idx + 1, instruction: s.instruction, ...(s.timer_seconds ? { timer_seconds: s.timer_seconds } : {}) }));
      if (!editName.trim() || steps.length === 0) {
        throw new Error(t("recipe.edit_validation"));
      }

      const res = await putApiRecipesById({
        path: { id: current.id },
        body: {
          name: editName.trim(),
          description: editDesc.trim(),
          dish_role: editRole,
          is_alcoholic: current.is_alcoholic,
          prep_minutes: current.prep_minutes,
          cook_minutes: editCookMin,
          servings: editServings,
          seasons: current.seasons,
          tags: current.tags,
          favorite: current.favorite,
          payload: { ...current.payload, steps },
          source_name: current.source_name,
          source_url: current.source_url,
          ingredients: current.ingredients.map((ing, idx) => ({
            sort: idx,
            food_id: ing.food_id,
            raw_name: ing.raw_name,
            raw_amount_text: ing.raw_amount_text,
            raw_unit: ing.raw_unit,
            grams: ing.grams,
            input_state: ing.input_state,
            kcal_per_100g_override: ing.kcal_per_100g_override,
            group_label: ing.group_label,
            optional: ing.optional
          })),
          photos: editPhotos.map((p, idx) => ({
            webp_path: p.webp_path,
            thumb_path: p.thumb_path,
            width: p.width,
            height: p.height,
            sha256: p.sha256,
            sort: idx
          })),
          updated_at: current.updated_at
        }
      });

      if (res.response?.status === 409) {
        setConflictDetected(true);
        throw new Error(t("recipe.conflict"));
      }
      if (!res.data) {
        throw new Error(t("common.save_failed_sentence"));
      }
    },
    onSuccess: () => {
      setEditing(false);
      void queryClient.invalidateQueries({ queryKey: ["recipe", params.id] });
      void queryClient.invalidateQueries({ queryKey: ["recipes"] });
    },
    onError: (err) => {
      setEditError(err instanceof Error ? err.message : t("common.save_failed"));
    }
  });

  const deleteMutation = useMutation({
    mutationFn: async () => {
      await deleteApiRecipesById({ path: { id: params.id } });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["recipes"] });
      router.replace("/recipes");
    }
  });

  const startEditing = () => {
    const current = recipeQuery.data;
    if (!current) return;
    setEditName(current.name);
    setEditDesc(current.description);
    setEditRole(current.dish_role);
    setEditCookMin(current.cook_minutes ?? 20);
    setEditServings(current.servings);
    setEditSteps(
      current.payload.steps.map((s) => ({
        instruction: s.instruction,
        timer_seconds: s.timer_seconds
      }))
    );
    setEditPhotos(
      current.photos.map((p) => ({
        webp_path: p.webp_path,
        thumb_path: p.thumb_path,
        width: p.width,
        height: p.height,
        sha256: p.sha256
      }))
    );
    setEditError(null);
    setConflictDetected(false);
    setEditing(true);
  };

  const acquireWakeLock = async () => {
    try {
      if ("wakeLock" in navigator) {
        wakeLockRef.current = await navigator.wakeLock.request("screen");
      }
    } catch {
      wakeLockRef.current = null;
    }
  };

  const releaseWakeLock = async () => {
    try {
      await wakeLockRef.current?.release();
    } catch {
      wakeLockRef.current = null;
    }
    wakeLockRef.current = null;
  };

  useEffect(() => {
    if (!cookMode) return;
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void acquireWakeLock();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      void releaseWakeLock();
    };
  }, [cookMode]);

  useEffect(() => {
    if (timerLeft === null || timerLeft <= 0) return;
    const handle = window.setInterval(() => {
      setTimerLeft((prev) => (prev !== null && prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(handle);
  }, [timerLeft]);

  const recipe = recipeQuery.data;
  if (recipeQuery.isLoading) {
    return (
      <div className="py-12 text-center">
        <span className="loading loading-spinner loading-md text-primary" />
      </div>
    );
  }

  if (!recipe) {
    return <p className="opacity-70">{t("recipe.not_found")}</p>;
  }

  const activeServings = targetServings ?? recipe.servings;
  const scale = recipe.servings > 0 ? activeServings / recipe.servings : 1;
  const currentStep = recipe.payload.steps[stepIdx];

  if (cookMode && currentStep) {
    return (
      <div className="fixed inset-0 z-50 bg-base-100 flex flex-col justify-between p-6">
        <div className="flex items-center justify-between">
          <div>
            <p className="eyebrow">{t("recipe.cook_mode_eyebrow")}</p>
            <h1 className="font-bold text-lg">{recipe.name}</h1>
          </div>
          <button
            type="button"
            onClick={() => {
              setCookMode(false);
              setTimerLeft(null);
              void releaseWakeLock();
            }}
            className="btn btn-sm btn-ghost"
          >
            {t("recipe.exit_cook_mode")}
          </button>
        </div>

        <div className="max-w-2xl mx-auto w-full space-y-6">
          <p className="eyebrow">
            {t("recipe.step_progress", {
              n: stepIdx + 1,
              m: recipe.payload.steps.length
            })}
            {currentStep.group_label ? ` · ${currentStep.group_label}` : ""}
          </p>
          <p className="text-2xl sm:text-3xl leading-relaxed font-medium">
            {currentStep.instruction}
          </p>

          {currentStep.timer_seconds && (
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setTimerLeft(currentStep.timer_seconds ?? null)}
                className="btn btn-primary rounded-full"
              >
                {timerLeft !== null && timerLeft > 0
                  ? t("recipe.timer_countdown", {
                      time: `${Math.floor(timerLeft / 60)}:${String(timerLeft % 60).padStart(2, "0")}`
                    })
                  : t("recipe.start_timer", {
                      n: Math.ceil(currentStep.timer_seconds / 60)
                    })}
              </button>
              {timerLeft === 0 && (
                <span className="badge badge-success">{t("recipe.time_up")}</span>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between max-w-2xl mx-auto w-full">
          <button
            type="button"
            disabled={stepIdx === 0}
            onClick={() => {
              setStepIdx((i) => Math.max(0, i - 1));
              setTimerLeft(null);
            }}
            className="btn btn-outline rounded-full"
          >
            {t("recipe.prev_step")}
          </button>
          <button
            type="button"
            disabled={stepIdx >= recipe.payload.steps.length - 1}
            onClick={() => {
              setStepIdx((i) => Math.min(recipe.payload.steps.length - 1, i + 1));
              setTimerLeft(null);
            }}
            className="btn btn-primary rounded-full"
          >
            {t("recipe.next_step")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div className="space-y-3">
        <BackLink href="/recipes" label={t("nav.recipes")} />
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-2 min-w-0">
            <div className="flex items-center gap-2">
              <span className="badge badge-secondary">
                {t(`dish_role.${recipe.dish_role}`)}
              </span>
              {recipe.cook_minutes !== null && (
                <span className="text-xs opacity-65">
                  {t("recipe.cook_minutes", { n: recipe.cook_minutes })}
                </span>
              )}
            </div>
            <h1 className="text-3xl font-bold tracking-tight">{recipe.name}</h1>
          </div>

        <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap sm:shrink-0 sm:justify-end">
          <button
            type="button"
            onClick={() => favMutation.mutate(!recipe.favorite)}
            className={`btn btn-sm rounded-full ${
              recipe.favorite ? "btn-secondary" : "btn-outline"
            }`}
          >
            {recipe.favorite ? t("common.favorite_active") : t("common.favorite_outline")}
          </button>
          <button
            type="button"
            onClick={() => (editing ? setEditing(false) : startEditing())}
            className="btn btn-sm btn-outline rounded-full"
          >
            {editing ? t("recipe.cancel_edit") : t("common.edit")}
          </button>
          <button
            type="button"
            onClick={async () => {
              const confirmed = await ask({
                eyebrow: t("recipe.delete_eyebrow"),
                title: t("recipe.delete_title", { name: recipe.name }),
                message: t("recipe.delete_message"),
                confirmLabel: t("common.delete"),
                destructive: true
              });
              if (confirmed) deleteMutation.mutate();
            }}
            className="btn btn-sm btn-ghost text-error rounded-full"
          >
            {t("common.delete")}
          </button>
          <button
            type="button"
            onClick={() => {
              setStepIdx(0);
              setCookMode(true);
              void acquireWakeLock();
            }}
            className="btn btn-sm btn-primary rounded-full"
          >
            {t("recipe.start_cook_mode")}
          </button>
        </div>
      </div>

      {recipe.description && (
        <p className="text-sm opacity-75 max-w-2xl">{recipe.description}</p>
      )}
    </div>
      {editing && (
        <section className="card card-border bg-card p-6 space-y-4">
          <h2 className="font-bold text-lg">{t("recipe.edit_title")}</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <fieldset className="fieldset">
              <span className="fieldset-legend">{t("recipes.name_label")}</span>
              <input
                type="text"
                required
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="input validator w-full"
              />
              <p className="validator-hint">{t("common.required")}</p>
            </fieldset>
            <fieldset className="fieldset">
              <span className="fieldset-legend">{t("recipes.role_label")}</span>
              <select
                value={editRole}
                onChange={(e) => setEditRole(e.target.value as DishRole)}
                className="select w-full"
              >
                {EDIT_ROLES.map((role) => (
                  <option key={role} value={role}>
                    {t(`dish_role.${role}`)}
                  </option>
                ))}
              </select>
            </fieldset>
            <fieldset className="fieldset sm:col-span-2">
              <span className="fieldset-legend">{t("recipes.description_label")}</span>
              <input
                type="text"
                value={editDesc}
                onChange={(e) => setEditDesc(e.target.value)}
                className="input w-full"
              />
            </fieldset>
            <fieldset className="fieldset">
              <span className="fieldset-legend">{t("recipes.cook_min_label")}</span>
              <input
                type="number"
                min={0}
                value={editCookMin}
                onChange={(e) => setEditCookMin(Number(e.target.value))}
                className="input w-full"
              />
            </fieldset>
            <fieldset className="fieldset">
              <span className="fieldset-legend">{t("recipes.servings_label")}</span>
              <input
                type="number"
                min={1}
                value={editServings}
                onChange={(e) => setEditServings(Number(e.target.value))}
                className="input w-full"
              />
            </fieldset>
            <fieldset className="fieldset sm:col-span-2">
              <span className="fieldset-legend">{t("recipes.steps_label")}</span>
              <StepsEditor steps={editSteps} onChange={setEditSteps} />
            </fieldset>
          </div>
          <PhotoDropzone
            photos={editPhotos}
            onPhotosChange={setEditPhotos}
            onError={setEditError}
          />
          {editError && (
            <div className="alert alert-warning text-sm flex items-center justify-between">
              <span>{editError}</span>
              {conflictDetected && (
                <button
                  type="button"
                  onClick={() => {
                    void recipeQuery.refetch().then(() => setEditing(false));
                  }}
                  className="btn btn-xs btn-outline"
                >
                  {t("recipe.reload_latest")}
                </button>
              )}
            </div>
          )}
          <button
            type="button"
            disabled={updateMutation.isPending}
            onClick={() => updateMutation.mutate()}
            className="btn btn-primary btn-sm rounded-full"
          >
            {t("recipe.save")}
          </button>
        </section>
      )}

      {recipe.photos.length > 0 && recipe.photos[0] && (
        <img
          src={getPhotoUrl(recipe.photos[0].webp_path)}
          alt={recipe.name}
          className="w-full max-h-96 object-cover rounded-xl border border-base-300"
        />
      )}

      <section className="card card-border bg-card p-5 space-y-2">
        <div className="flex items-center justify-between">
          <p className="eyebrow">{t("recipe.nutrition_eyebrow")} · {recipe.nutrition.label}</p>
          <span className="text-xs opacity-65">
            {t("recipe.coverage", { n: Math.round(recipe.nutrition.coverage_ratio * 100) })}
          </span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-sm">
          <div>
            <p className="text-xs opacity-60">{t("recipe.kcal_per_serving")}</p>
            <p className="font-bold">
              {recipe.nutrition.kcal !== null ? `${recipe.nutrition.kcal} kcal` : t("common.unknown")}
            </p>
          </div>
          <div>
            <p className="text-xs opacity-60">{t("recipe.protein")}</p>
            <p className="font-bold">
              {recipe.nutrition.protein_g !== null ? `${recipe.nutrition.protein_g} g` : t("common.unknown")}
            </p>
          </div>
          <div>
            <p className="text-xs opacity-60">{t("recipe.carbs")}</p>
            <p className="font-bold">
              {recipe.nutrition.carbs_g !== null ? `${recipe.nutrition.carbs_g} g` : t("common.unknown")}
            </p>
          </div>
          <div>
            <p className="text-xs opacity-60">{t("recipe.fat")}</p>
            <p className="font-bold">
              {recipe.nutrition.fat_g !== null ? `${recipe.nutrition.fat_g} g` : t("common.unknown")}
            </p>
          </div>
          <div>
            <p className="text-xs opacity-60">{t("recipe.sodium")}</p>
            <p className="font-bold">
              {recipe.nutrition.sodium_mg !== null ? `${recipe.nutrition.sodium_mg} mg` : t("common.unknown")}
            </p>
          </div>
        </div>
      </section>

      <section className="card card-border bg-card p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">{t("recipe.ingredients_title")}</h2>
          <div className="flex items-center gap-2 text-sm">
            <span className="opacity-70">{t("recipe.servings_prefix")}</span>
            <button
              type="button"
              onClick={() => setTargetServings(Math.max(1, activeServings - 1))}
              className="btn btn-xs btn-circle btn-outline"
            >
              -
            </button>
            <span className="w-6 text-center font-semibold">{activeServings}</span>
            <button
              type="button"
              onClick={() => setTargetServings(activeServings + 1)}
              className="btn btn-xs btn-circle btn-outline"
            >
              +
            </button>
          </div>
        </div>

        <ul className="divide-y divide-base-200">
          {recipe.ingredients.map((ing) => (
            <li key={ing.id} className="py-2 flex items-center justify-between text-sm">
              <span>
                {ing.raw_name}
                {ing.optional && <span className="text-xs opacity-55 ml-1">{t("recipe.optional")}</span>}
              </span>
              <span className="opacity-75">
                {ing.grams !== null
                  ? `${Math.round(ing.grams * scale * 10) / 10}g`
                  : ing.raw_amount_text || t("common.to_taste")}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="card card-border bg-card p-6 space-y-4">
        <h2 className="text-lg font-bold">{t("recipes.steps_label")}</h2>
        <ol className="space-y-4">
          {recipe.payload.steps.map((step) => (
            <li key={step.step_no} className="flex gap-4">
              <span className="w-7 h-7 rounded-full bg-secondary text-secondary-content text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                {step.step_no}
              </span>
              <p className="text-sm leading-relaxed">{step.instruction}</p>
            </li>
          ))}
        </ol>
      </section>

      {recipe.source_url && (
        <p className="text-xs opacity-60">
          {t("recipe.source", { name: recipe.source_name ?? t("recipe.source_external") })} ·{" "}
          <a
            href={recipe.source_url}
            target="_blank"
            rel="noreferrer"
            className="underline"
          >
            {t("recipe.view_source")}
          </a>
        </p>
      )}

      {confirmDialog}
    </div>
  );
}
