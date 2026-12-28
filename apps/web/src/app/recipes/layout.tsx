"use client";

import React, { Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { getApiRecipesInfiniteOptions, getPhotoUrl } from "@menu-today/api-client";
import { DishRoleSchema } from "@menu-today/domain/schemas";
import { RecipeEditor } from "./recipe-editor";
import { RecipeSelection } from "./recipe-detail";

function RecipeWorkspace({ children }: { children: React.ReactNode }) {
  const t = useTranslations();
  const { id } = useParams<{ id?: string }>();
  const params = useSearchParams();
  const q = params.get("q") ?? "";
  const dishRole = DishRoleSchema.options.find((role) => role === params.get("dish_role"));
  const favorite = params.get("favorite") === "true";
  const [search, setSearch] = useState(q);
  const [creating, setCreating] = useState(false);
  const [editingId, setEditingId] = useState<string>();
  const [wide, setWide] = useState(false);
  const results = useRef<HTMLDivElement>(null);
  const loadMore = useRef<HTMLDivElement>(null);
  const listScroll = useRef(0);
  const openedCard = useRef<HTMLAnchorElement>(null);

  useLayoutEffect(() => {
    const media = window.matchMedia("(min-width: 64rem)");
    const update = () => setWide(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  const filters = new URLSearchParams();
  if (q) filters.set("q", q);
  if (dishRole) filters.set("dish_role", dishRole);
  if (favorite) filters.set("favorite", "true");
  const suffix = filters.size ? `?${filters}` : "";

  const changeFilter = (key: string, value: string) => {
    const next = new URLSearchParams(window.location.search);
    if (value) next.set(key, value);
    else next.delete(key);
    window.history.replaceState(null, "", window.location.pathname + (next.size ? `?${next}` : ""));
  };

  useLayoutEffect(() => {
    setSearch(q);
    listScroll.current = 0;
    results.current?.scrollTo(0, 0);
  }, [q, dishRole, favorite]);

  useLayoutEffect(() => {
    if (!wide) window.scrollTo(0, id ? 0 : listScroll.current);
    if (!id) {
      openedCard.current?.focus({ preventScroll: true });
      openedCard.current = null;
    }
  }, [id, wide]);

  useEffect(() => setEditingId(undefined), [id]);

  const recipes = useInfiniteQuery({
    ...getApiRecipesInfiniteOptions({
      query: { q: q.trim() || undefined, dish_role: dishRole, favorite: favorite || undefined, limit: 48 }
    }),
    enabled: wide || !id,
    initialPageParam: {},
    getNextPageParam: (lastPage) => lastPage.next_cursor ?? undefined
  });
  const { hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage } = recipes;
  useEffect(() => {
    const target = loadMore.current;
    if (!target || !hasNextPage || isFetchingNextPage || isFetchNextPageError) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) void fetchNextPage();
    }, { root: wide ? results.current?.parentElement : null, rootMargin: "400px" });
    observer.observe(target);
    return () => observer.disconnect();
  }, [wide, hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage]);

  const items = recipes.data?.pages.flatMap((page) => page.items) ?? [];
  const selected = id ?? editingId ?? (wide ? items[0]?.id : undefined);

  return (
    <div className="lg:grid lg:grid-cols-[minmax(21rem,35%)_minmax(0,1fr)] lg:gap-7 lg:h-[calc(100dvh-7.5rem)]">
      <div className={`${id ? "hidden lg:flex" : "flex"} flex-col gap-4 min-h-0 min-w-0 lg:-mx-1.5 lg:px-1.5 lg:py-1 lg:overflow-y-auto lg:overscroll-contain`}>
        <div className="flex flex-wrap gap-3 items-center justify-between">
          <h1 className="text-2xl font-bold tracking-tight">{t("recipes.title")}</h1>
          <div className="flex gap-2 flex-wrap">
            <button type="button" onClick={() => setCreating(true)} className="btn btn-outline btn-sm">
              {t("recipes.new_manual")}
            </button>
            <Link href="/capture" className="btn btn-primary btn-sm">{t("recipes.capture_new")}</Link>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <input
            type="search"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              changeFilter("q", event.target.value);
            }}
            aria-label={t("recipes.search_placeholder")}
            placeholder={t("recipes.search_placeholder")}
            className="input flex-1 min-w-0"
          />
          <label className="btn btn-outline btn-sm gap-2">
            <input
              type="checkbox"
              className="checkbox checkbox-xs"
              checked={favorite}
              onChange={(event) => changeFilter("favorite", event.target.checked ? "true" : "")}
            />
            {t("recipes.favorites_only")}
          </label>
        </div>
        <div className="flex gap-1.5 flex-wrap" role="group" aria-label={t("recipes.role_label")}>
          {[undefined, ...DishRoleSchema.options].map((role) => (
            <button
              key={role ?? "all"}
              type="button"
              aria-pressed={dishRole === role}
              onClick={() => changeFilter("dish_role", role ?? "")}
              className={`btn btn-sm ${dishRole === role ? "btn-primary" : "btn-ghost bg-base-200"}`}
            >
              {role ? t(`dish_role.${role}`) : t("recipes.filter_all")}
            </button>
          ))}
        </div>

        <div
          ref={results}
          role="region"
          aria-label={t("recipes.results")}
          className="space-y-3 flex-none lg:-ml-1.5 lg:pl-1.5 lg:pr-2 lg:py-1 lg:[@media(height>=40rem)]:flex-1 lg:[@media(height>=40rem)]:overflow-y-auto"
        >
          {recipes.isError && !isFetchNextPageError && <p role="alert" className="text-error">{t("common.load_failed")}</p>}
          {recipes.isLoading && <p role="status" className="text-center py-10">{t("common.loading")}</p>}
          {recipes.isSuccess && !items.length && (
            <p className="card card-dash bg-card p-8 text-center">{t("recipes.no_results")}</p>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-1">
            {items.map((item) => (
              <Link
                key={item.id}
                href={`/recipes/${encodeURIComponent(item.id)}${suffix}`}
                prefetch={false}
                scroll={false}
                onClick={(event) => {
                  openedCard.current = event.currentTarget;
                  if (!wide) listScroll.current = window.scrollY;
                }}
                aria-current={selected === item.id ? "page" : undefined}
                className={`card card-side card-border min-w-0 p-2 gap-3 items-center hover:border-primary ${
                  selected === item.id ? "border-primary bg-primary/5" : "bg-card"
                }`}
              >
                <div className="w-24 aspect-[4/3] shrink-0 overflow-hidden rounded-field bg-base-200 grid place-items-center">
                  {item.cover_thumb ? (
                    <img loading="lazy" src={getPhotoUrl(item.cover_thumb)} alt="" className="w-full h-full object-cover" />
                  ) : (
                    <span className="text-xs opacity-60">{t("recipes.no_photo")}</span>
                  )}
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="font-semibold leading-snug line-clamp-2 wrap-anywhere">{item.name}</p>
                  {item.description && <p className="text-xs truncate opacity-75">{item.description}</p>}
                  <div className="text-xs flex flex-wrap gap-x-2 gap-y-1 opacity-75">
                    <span>{t(`dish_role.${item.dish_role}`)}</span>
                    {item.cook_minutes !== null && <span>{t("common.minutes", { n: item.cook_minutes })}</span>}
                    <span>{t("common.servings_label", { n: item.servings })}</span>
                    {item.favorite && <span className="text-primary">{t("common.favorite_star")}</span>}
                  </div>
                </div>
              </Link>
            ))}
          </div>
          {hasNextPage && (
            <div ref={loadMore} role="status" className="py-2 text-center space-y-2">
              {isFetchNextPageError && <p className="text-error text-sm">{t("recipes.load_more_failed")}</p>}
              <button
                type="button"
                disabled={isFetchingNextPage}
                onClick={() => void fetchNextPage()}
                className="btn btn-outline btn-sm"
              >
                {isFetchingNextPage ? t("common.loading") : t("common.load_more")}
              </button>
            </div>
          )}
          {!hasNextPage && items.length > 0 && (
            <p className="py-2 text-center text-xs opacity-65">{t("recipes.all_loaded", { n: items.length })}</p>
          )}
        </div>
      </div>
      <div key={selected} className={`${id || editingId ? "" : "hidden lg:block"} min-w-0 lg:-ml-1.5 lg:pl-1.5 lg:pr-2 lg:py-1 lg:overflow-y-auto lg:overscroll-contain`}>
        <RecipeSelection.Provider value={{ selected, suffix, editingId, setEditingId }}>{children}</RecipeSelection.Provider>
      </div>
      {creating && <RecipeEditor onClose={() => setCreating(false)} />}
    </div>
  );
}

export default function RecipesLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense>
      <RecipeWorkspace>{children}</RecipeWorkspace>
    </Suspense>
  );
}
