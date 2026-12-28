"use client";

import React, { createContext, useContext, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import {
  deleteApiRecipesByIdMutation,
  getApiRecipesByIdOptions,
  getApiRecipesQueryKey,
  getPhotoUrl,
  patchApiRecipesByIdFavoriteMutation,
  postApiRecipesMutation
} from "@menu-today/api-client";
import { RecipeCreateInputSchema } from "@menu-today/domain/schemas";
import { useConfirmDialog } from "@/components/confirm-dialog";
import { CookMode } from "@/components/cook-mode";
import { IngredientAmount } from "@/components/ingredient-amount";
import { RecipeEditor } from "./recipe-editor";

export const RecipeSelection = createContext<{
  selected?: string;
  suffix: string;
  editingId?: string;
  setEditingId: (id?: string) => void;
} | null>(null);

export function RecipeDetail({ id }: { id: string }) {
  const { suffix, editingId, setEditingId } = useContext(RecipeSelection)!;
  const router = useRouter();
  const params = useSearchParams();
  const queryClient = useQueryClient();
  const t = useTranslations();
  const [targetServings, setTargetServings] = useState<number | null>(null);
  const [cooking, setCooking] = useState(false);
  const [invalidCopy, setInvalidCopy] = useState(false);
  const [photoIndex, setPhotoIndex] = useState(0);
  const carouselRef = useRef<HTMLDivElement>(null);
  const { ask, confirmDialog } = useConfirmDialog();
  const path = { id };
  const options = getApiRecipesByIdOptions({ path });
  const query = useQuery(options);
  const recipe = query.data;
  const refreshLists = () => queryClient.invalidateQueries({ queryKey: getApiRecipesQueryKey() });

  const favorite = useMutation({
    ...patchApiRecipesByIdFavoriteMutation(),
    onSuccess: () => {
      void refreshLists();
      return queryClient.invalidateQueries({ queryKey: options.queryKey });
    }
  });
  const remove = useMutation({
    ...deleteApiRecipesByIdMutation(),
    onSuccess: () => {
      queryClient.removeQueries({ queryKey: options.queryKey });
      void refreshLists();
      router.replace(`/recipes${suffix}`, { scroll: false });
    }
  });
  const copy = useMutation({
    ...postApiRecipesMutation(),
    onSuccess: (data) => {
      queryClient.setQueryData(getApiRecipesByIdOptions({ path: { id: data.id } }).queryKey, data);
      void refreshLists();
      router.push(`/recipes/${encodeURIComponent(data.id)}${suffix}`, { scroll: false });
    }
  });

  if (query.isLoading) return <p role="status" className="text-center py-12">{t("common.loading")}</p>;
  if (!recipe) {
    return (
      <p role="alert" className="text-error">
        {query.error?.code === "NOT_FOUND" ? t("recipe.not_found") : t("common.load_failed")}
      </p>
    );
  }

  const servings = targetServings ?? recipe.servings;
  const scale = servings / recipe.servings;
  const exitCookMode = () => {
    setCooking(false);
    if (!params.has("cook")) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("cook");
    window.history.replaceState(null, "", url);
  };
  const nutrition = recipe.nutrition;
  const nutrients = [
    { label: t("recipe.kcal_per_serving"), amount: nutrition.kcal, unit: "kcal" },
    { label: t("recipe.protein"), amount: nutrition.protein_g, unit: "g" },
    { label: t("recipe.carbs"), amount: nutrition.carbs_g, unit: "g" },
    { label: t("recipe.fat"), amount: nutrition.fat_g, unit: "g" },
    { label: t("recipe.sodium"), amount: nutrition.sodium_mg, unit: "mg" }
  ];
  const busy = favorite.isPending || remove.isPending;

  return (
    <article className="space-y-5 wrap-anywhere">
      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="badge badge-secondary">{t(`dish_role.${recipe.dish_role}`)}</span>
          {recipe.read_only && <span className="badge badge-outline">{t("recipe.read_only")}</span>}
          {recipe.cook_minutes !== null && <span>{t("recipe.cook_minutes", { n: recipe.cook_minutes })}</span>}
        </div>
        <h1 className="text-3xl font-bold tracking-tight">{recipe.name}</h1>
        {recipe.description && <p className="text-sm opacity-75">{recipe.description}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={(event) => {
              event.currentTarget.focus({ preventScroll: true });
              setCooking(true);
            }}
            className="btn btn-primary"
          >
            {t("recipe.start_cook_mode")}
          </button>
          {recipe.read_only ? (
            <button
              type="button"
              className="btn btn-outline"
              disabled={copy.isPending}
              onClick={() => {
                const name = t("recipe.copy_name", { name: recipe.name });
                const input = RecipeCreateInputSchema.safeParse({ ...recipe, name: name.slice(0, 160), favorite: false });
                setInvalidCopy(!input.success);
                if (input.success) copy.mutate({ body: input.data });
              }}
            >
              {t("recipe.copy")}
            </button>
          ) : (
            <>
              <button
                type="button"
                aria-pressed={recipe.favorite}
                disabled={busy}
                onClick={() => favorite.mutate({ path, body: { favorite: !recipe.favorite } })}
                className={`btn ${recipe.favorite ? "btn-secondary" : "btn-outline"}`}
              >
                {recipe.favorite ? t("common.favorite_active") : t("common.favorite_outline")}
              </button>
              <button type="button" disabled={busy} onClick={() => setEditingId(id)} className="btn btn-outline">
                {t("common.edit")}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  const confirmed = await ask({
                    eyebrow: t("recipe.delete_eyebrow"),
                    title: t("recipe.delete_title", { name: recipe.name }),
                    message: t("recipe.delete_message"),
                    confirmLabel: t("common.delete"),
                    destructive: true
                  });
                  if (confirmed) remove.mutate({ path });
                }}
                className="btn btn-ghost text-error"
              >
                {t("common.delete")}
              </button>
            </>
          )}
        </div>
        {query.isError && <p role="alert" className="text-error">{t("common.load_failed")}</p>}
        {(favorite.isError || remove.isError || copy.isError || invalidCopy) && (
          <p role="alert" className="text-error">{t("common.save_failed_sentence")}</p>
        )}
      </header>

      {recipe.photos.length > 0 && (() => {
        const activeIndex = Math.min(photoIndex, recipe.photos.length - 1);
        const total = recipe.photos.length;
        const goToPhoto = (idx: number) => {
          setPhotoIndex(idx);
          const el = carouselRef.current;
          if (el) {
            el.scrollTo({ left: idx * el.clientWidth, behavior: "smooth" });
          }
        };
        return (
          <div className="space-y-2">
            <div className="relative">
              <div
                ref={carouselRef}
                onScroll={(event) => {
                  const el = event.currentTarget;
                  if (el.clientWidth <= 0) return;
                  const nextIdx = Math.round(el.scrollLeft / el.clientWidth);
                  if (nextIdx >= 0 && nextIdx < total && nextIdx !== activeIndex) {
                    setPhotoIndex(nextIdx);
                  }
                }}
                className="carousel w-full rounded-box"
              >
                {recipe.photos.map((photo, idx) => (
                  <div key={photo.id} className="carousel-item w-full">
                    <img
                      loading="lazy"
                      src={getPhotoUrl(photo.webp_path)}
                      alt={total > 1 ? `${recipe.name} (${idx + 1}/${total})` : recipe.name}
                      className="w-full aspect-[4/3] object-cover"
                    />
                  </div>
                ))}
              </div>
              {total > 1 && (
                <>
                  <button
                    type="button"
                    aria-label={t("photos.previous")}
                    onClick={() => goToPhoto((activeIndex - 1 + total) % total)}
                    className="btn btn-circle btn-sm bg-base-100/80 border-base-300 absolute left-2 top-1/2 -translate-y-1/2"
                  >
                    <ChevronLeft className="size-4" />
                  </button>
                  <button
                    type="button"
                    aria-label={t("photos.next")}
                    onClick={() => goToPhoto((activeIndex + 1) % total)}
                    className="btn btn-circle btn-sm bg-base-100/80 border-base-300 absolute right-2 top-1/2 -translate-y-1/2"
                  >
                    <ChevronRight className="size-4" />
                  </button>
                  <span className="badge badge-sm bg-base-100/85 border-base-300 absolute bottom-2 right-2 tabular-nums">
                    {activeIndex + 1} / {total}
                  </span>
                </>
              )}
            </div>
            {total > 1 && (
              <div className="flex gap-2 overflow-x-auto p-1 -m-1">
                {recipe.photos.map((photo, idx) => (
                  <button
                    key={photo.id}
                    type="button"
                    aria-label={t("photos.preview", { n: idx + 1 })}
                    aria-pressed={idx === activeIndex}
                    onClick={() => goToPhoto(idx)}
                    className={`shrink-0 rounded-field overflow-hidden border-2 ${
                      idx === activeIndex ? "border-primary" : "border-base-300 opacity-75 hover:opacity-100"
                    }`}
                  >
                    <img
                      loading="lazy"
                      src={getPhotoUrl(photo.thumb_path)}
                      alt=""
                      className="size-16 object-cover"
                    />
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })()}

      <section className="card card-border bg-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="eyebrow">{t("recipe.nutrition_eyebrow")} · {nutrition.label}</h2>
          <span className="text-xs opacity-70">{t("recipe.coverage", { n: Math.round(nutrition.coverage_ratio * 100) })}</span>
        </div>
        <dl className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-sm">
          {nutrients.map(({ label, amount, unit }) => (
            <div key={label}>
              <dt className="text-xs opacity-70">{label}</dt>
              <dd className="font-semibold">{amount === null ? t("common.unknown") : `${amount} ${unit}`}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="card card-border bg-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-bold">{t("recipe.ingredients_title")}</h2>
          <div className="flex items-center gap-2 text-sm">
            <span>{t("recipe.servings_prefix")}</span>
            <button
              type="button"
              aria-label={t("recipe.decrease_servings")}
              disabled={servings === 1}
              onClick={() => setTargetServings(servings - 1)}
              className="btn btn-circle btn-outline"
            >
              −
            </button>
            <output className="min-w-6 text-center font-semibold">{servings}</output>
            <button
              type="button"
              aria-label={t("recipe.increase_servings")}
              onClick={() => setTargetServings(servings + 1)}
              className="btn btn-circle btn-outline"
            >
              +
            </button>
          </div>
        </div>
        <ul className="divide-y divide-base-200">
          {recipe.ingredients.map((ingredient, index) => (
            <li key={ingredient.id} className="py-2 text-sm">
              {ingredient.group_label && ingredient.group_label !== recipe.ingredients[index - 1]?.group_label && (
                <h3 className="mb-2 font-semibold">{ingredient.group_label}</h3>
              )}
              <div className="flex items-center justify-between gap-3">
                <span>
                  {ingredient.raw_name}
                  {ingredient.optional && <span className="text-xs opacity-65 ml-1">{t("recipe.optional")}</span>}
                </span>
                <IngredientAmount ingredient={ingredient} scale={scale} />
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="card card-border bg-card p-4 space-y-4">
        <h2 className="text-lg font-bold">{t("recipes.steps_label")}</h2>
        <ol className="space-y-4">
          {recipe.payload.steps.map((step, index) => (
            <li key={step.step_no}>
              {step.group_label && step.group_label !== recipe.payload.steps[index - 1]?.group_label && (
                <h3 className="mb-2 font-semibold">{step.group_label}</h3>
              )}
              <div className="flex gap-3 items-start">
                <span className="size-7 rounded-full bg-secondary text-secondary-content text-sm font-bold grid place-items-center shrink-0">
                  {step.step_no}
                </span>
                <p className="leading-relaxed">{step.instruction}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      {recipe.source_url && /^https?:\/\//i.test(recipe.source_url) && (
        <p className="text-sm opacity-75">
          {t("recipe.source", { name: recipe.source_name ?? t("recipe.source_external") })} ·{" "}
          <a href={recipe.source_url} target="_blank" rel="noreferrer" className="underline">{t("recipe.view_source")}</a>
        </p>
      )}
      {editingId === id && <RecipeEditor recipe={recipe} onClose={() => setEditingId(undefined)} />}
      {(cooking || params.get("cook") === "1") && <CookMode recipe={recipe} servings={servings} onExit={exitCookMode} />}
      {confirmDialog}
    </article>
  );
}
