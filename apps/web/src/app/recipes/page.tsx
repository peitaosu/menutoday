"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useMutation, useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import {
  getApiRecipesInfiniteOptions,
  getPhotoUrl,
  postApiRecipes,
  type UploadedPhotoDescriptor
} from "@menu-today/api-client";
import { useTranslations } from "next-intl";
import type { DishRole } from "@menu-today/domain/schemas";
import { PhotoDropzone } from "@/components/photo-dropzone";
import { StepsEditor, type StepDraft } from "@/components/steps-editor";

const FILTER_ROLES: Array<DishRole | ""> = [
  "",
  "meat",
  "vegetable",
  "mixed",
  "soup",
  "staple",
  "cold_dish"
];

const CREATE_ROLES: DishRole[] = [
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

export default function RecipesPage() {
  const queryClient = useQueryClient();
  const t = useTranslations();
  const [q, setQ] = useState("");
  const [dishRole, setDishRole] = useState<DishRole | "">("");
  const [favoriteOnly, setFavoriteOnly] = useState(false);

  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newRole, setNewRole] = useState<DishRole>("mixed");
  const [newCookMin, setNewCookMin] = useState<number>(20);
  const [newServings, setNewServings] = useState<number>(2);
  const [newIngText, setNewIngText] = useState("");
  const [newSteps, setNewSteps] = useState<StepDraft[]>([{ instruction: "" }]);
  const [newPhotos, setNewPhotos] = useState<UploadedPhotoDescriptor[]>([]);
  const [createError, setCreateError] = useState<string | null>(null);

  const recipesQuery = useInfiniteQuery({
    ...getApiRecipesInfiniteOptions({
      query: {
        q: q.trim() || undefined,
        dish_role: dishRole || undefined,
        favorite: favoriteOnly ? true : undefined,
        limit: 48
      }
    }),
    initialPageParam: undefined as unknown as string,
    getNextPageParam: (lastPage) => lastPage.next_cursor ?? undefined
  });

  const loadMoreRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = loadMoreRef.current;
    if (!el || !recipesQuery.hasNextPage) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (
          entries[0]?.isIntersecting &&
          recipesQuery.hasNextPage &&
          !recipesQuery.isFetchingNextPage &&
          !recipesQuery.isFetchNextPageError
        ) {
          void recipesQuery.fetchNextPage();
        }
      },
      { rootMargin: "400px" }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [
    recipesQuery.hasNextPage,
    recipesQuery.isFetchingNextPage,
    recipesQuery.isFetchNextPageError,
    recipesQuery.fetchNextPage
  ]);

  const createMutation = useMutation({
    mutationFn: async () => {
      setCreateError(null);
      const steps = newSteps
        .map((s) => s.instruction.trim())
        .filter(Boolean)
        .map((instruction, idx) => ({ step_no: idx + 1, instruction }));
      if (!newName.trim() || steps.length === 0) {
        throw new Error(t("recipes.create_validation"));
      }

      const ingredients = newIngText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .map((line, idx) => {
          const match = line.match(/^(\S+)\s+(\d+(?:\.\d+)?)\s*([g克]|ml|毫升)?(.*)$/i);
          if (match) {
            const rawName = match[1]!;
            const num = Number(match[2]);
            const unit = match[3] ?? "";
            const grams = unit === "g" || unit === "克" ? num : null;
            return {
              sort: idx,
              raw_name: rawName,
              raw_amount_text: `${match[2]}${unit}`,
              raw_unit: unit,
              grams,
              input_state: "raw" as const,
              optional: false
            };
          }
          return {
            sort: idx,
            raw_name: line,
            raw_amount_text: "",
            raw_unit: "",
            grams: null,
            input_state: "raw" as const,
            optional: false
          };
        });

      const res = await postApiRecipes({
        body: {
          name: newName.trim(),
          description: newDesc.trim(),
          dish_role: newRole,
          is_alcoholic: false,
          cook_minutes: newCookMin,
          servings: newServings,
          seasons: [],
          tags: [],
          favorite: false,
          payload: { steps },
          ingredients,
          photos: newPhotos.map((p, i) => ({
            webp_path: p.webp_path,
            thumb_path: p.thumb_path,
            width: p.width,
            height: p.height,
            sha256: p.sha256,
            sort: i
          }))
        }
      });
      if (!res.data) {
        throw new Error(t("recipes.create_failed"));
      }
      return res.data;
    },
    onSuccess: () => {
      setShowCreate(false);
      setNewName("");
      setNewDesc("");
      setNewIngText("");
      setNewSteps([{ instruction: "" }]);
      setNewPhotos([]);
      void queryClient.invalidateQueries({
        predicate: (query) =>
          (query.queryKey[0] as { _id?: string } | undefined)?._id === "getApiRecipes"
      });
    },
    onError: (err) => {
      setCreateError(err instanceof Error ? err.message : t("recipes.create_error"));
    }
  });

  const items = recipesQuery.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">{t("recipes.title")}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowCreate((v) => !v)}
            className="btn btn-outline btn-sm rounded-full"
          >
            {showCreate ? t("recipes.hide_form") : t("recipes.new_manual")}
          </button>
          <Link href="/capture" className="btn btn-primary btn-sm rounded-full">
            {t("recipes.capture_new")}
          </Link>
        </div>
      </div>

      {showCreate && (
        <section className="card card-border bg-card p-6 space-y-4">
          <h2 className="font-bold text-lg">{t("recipes.create_title")}</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <fieldset className="fieldset">
              <span className="fieldset-legend">{t("recipes.name_label")}</span>
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                className="input validator w-full"
              />
              <p className="validator-hint">{t("common.required")}</p>
            </fieldset>
            <fieldset className="fieldset">
              <span className="fieldset-legend">{t("recipes.role_label")}</span>
              <select
                value={newRole}
                onChange={(e) => setNewRole(e.target.value as DishRole)}
                className="select w-full"
              >
                {CREATE_ROLES.map((role) => (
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
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                className="input w-full"
              />
            </fieldset>
            <fieldset className="fieldset">
              <span className="fieldset-legend">{t("recipes.cook_min_label")}</span>
              <input
                type="number"
                min={0}
                max={480}
                value={newCookMin}
                onChange={(e) => setNewCookMin(Number(e.target.value))}
                className="input w-full"
              />
            </fieldset>
            <fieldset className="fieldset">
              <span className="fieldset-legend">{t("recipes.servings_label")}</span>
              <input
                type="number"
                min={1}
                max={20}
                value={newServings}
                onChange={(e) => setNewServings(Number(e.target.value))}
                className="input w-full"
              />
            </fieldset>
            <fieldset className="fieldset sm:col-span-2">
              <span className="fieldset-legend">{t("recipes.ingredients_hint")}</span>
              <textarea
                rows={4}
                value={newIngText}
                onChange={(e) => setNewIngText(e.target.value)}
                className="textarea w-full text-sm"
              />
            </fieldset>
            <fieldset className="fieldset sm:col-span-2">
              <span className="fieldset-legend">{t("recipes.steps_label")}</span>
              <StepsEditor steps={newSteps} onChange={setNewSteps} />
            </fieldset>
          </div>
          <PhotoDropzone
            photos={newPhotos}
            onPhotosChange={setNewPhotos}
            onError={setCreateError}
          />
          {createError && <p className="text-error text-sm">{createError}</p>}
          <button
            type="button"
            disabled={createMutation.isPending}
            onClick={() => createMutation.mutate()}
            className="btn btn-primary btn-sm rounded-full"
          >
            {t("recipes.save")}
          </button>
        </section>
      )}

      <div className="flex flex-col sm:flex-row gap-3">
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t("recipes.search_placeholder")}
          className="input flex-1"
        />
        <label className="btn btn-outline btn-sm self-start sm:self-center gap-2 rounded-full">
          <input
            type="checkbox"
            className="checkbox checkbox-xs"
            checked={favoriteOnly}
            onChange={(e) => setFavoriteOnly(e.target.checked)}
          />
          {t("recipes.favorites_only")}
        </label>
      </div>

      <div className="flex flex-wrap gap-2">
        {FILTER_ROLES.map((role) => (
          <button
            key={role}
            type="button"
            onClick={() => setDishRole(role)}
            className={`btn btn-xs rounded-full ${
              dishRole === role ? "btn-primary" : "btn-ghost bg-base-200"
            }`}
          >
            {role === "" ? t("recipes.filter_all") : t(`dish_role.${role}`)}
          </button>
        ))}
      </div>

      {recipesQuery.isLoading ? (
        <div className="py-12 text-center">
          <span className="loading loading-spinner loading-md text-primary" />
        </div>
      ) : items.length === 0 ? (
        <div className="card card-dash bg-card p-10 text-center">
          <p className="opacity-70">{t("recipes.no_results")}</p>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((item) => (
            <Link
              key={item.id}
              href={`/recipes/${item.id}`}
              className="card card-border bg-card overflow-hidden hover:border-primary transition-colors flex flex-col"
            >
              {item.cover_thumb ? (
                <img
                  src={getPhotoUrl(item.cover_thumb)}
                  alt={item.name}
                  className="w-full h-44 object-cover"
                />
              ) : (
                <div className="w-full h-32 bg-base-200 flex items-center justify-center text-xs opacity-50">
                  {t("recipes.no_photo")}
                </div>
              )}
              <div className="p-4 space-y-2 flex-1">
                <div className="flex items-start justify-between gap-2">
                  <h2 className="font-bold text-base leading-snug">{item.name}</h2>
                  <span className="badge badge-xs badge-secondary shrink-0">
                    {t(`dish_role.${item.dish_role}`)}
                  </span>
                </div>
                {item.description && (
                  <p className="text-xs opacity-70 line-clamp-2">{item.description}</p>
                )}
                <div className="text-xs opacity-60 flex items-center gap-2 pt-1">
                  {item.cook_minutes !== null && (
                    <span>{t("common.minutes", { n: item.cook_minutes })}</span>
                  )}
                  <span>{t("common.servings_label", { n: item.servings })}</span>
                  {item.favorite && <span className="text-primary">{t("common.favorite_star")}</span>}
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}

      {recipesQuery.hasNextPage && (
        <div ref={loadMoreRef} role="status" aria-live="polite" className="py-2 text-center space-y-2">
          {recipesQuery.isFetchNextPageError && (
            <p className="text-error text-sm">{t("recipes.load_more_failed")}</p>
          )}
          <button
            type="button"
            disabled={recipesQuery.isFetchingNextPage}
            onClick={() => void recipesQuery.fetchNextPage()}
            className="btn btn-outline btn-sm rounded-full gap-2"
          >
            {recipesQuery.isFetchingNextPage && (
              <span className="loading loading-spinner loading-xs" />
            )}
            {recipesQuery.isFetchingNextPage ? t("common.loading") : t("common.load_more")}
          </button>
        </div>
      )}

      {!recipesQuery.isLoading && !recipesQuery.hasNextPage && items.length > 0 && (
        <p className="py-2 text-center text-xs opacity-55">
          {t("recipes.all_loaded", { n: items.length })}
        </p>
      )}
    </div>
  );
}
