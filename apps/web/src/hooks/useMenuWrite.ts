import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { getApiMenuByDateQueryKey, getApiShoppingByDateQueryKey } from "@menu-today/api-client";
import type { ApiError } from "@menu-today/domain/schemas";

export function useMenuWrite() {
  const client = useQueryClient();
  const t = useTranslations();
  const [error, setError] = useState<string | null>(null);

  function message(failure: ApiError & { unsatisfied_constraints?: string[] }) {
    if (failure.code === "VERSION_CONFLICT") return t("menu.conflict");
    if (failure.code === "LLM_NOT_CONFIGURED") return t("menu.ai_disabled");
    if (failure.code === "LLM_UNAVAILABLE") return t("menu.ai_unavailable");
    if (failure.field === "constraints") {
      const constraint = failure.unsatisfied_constraints?.[0];
      if (constraint === "exclusions_or_allergens") return t("menu.excluded");
      if (constraint === "use_up_food_ids") return t("menu.ingredients_missing");
      if (constraint?.startsWith("avoid_days=")) return t("menu.recent_only");
      if (constraint?.startsWith("max_cook_minutes<=")) return t("menu.too_slow");
      return t("menu.no_candidates");
    }
    return failure.message || t("common.save_failed_sentence");
  }

  function refresh(path: { date: string }) {
    return Promise.all([
      client.invalidateQueries({ queryKey: getApiMenuByDateQueryKey({ path }) }),
      client.invalidateQueries({ queryKey: getApiShoppingByDateQueryKey({ path }) })
    ]);
  }

  const handlers = {
    onMutate: () => setError(null),
    onError: (failure: ApiError, { path }: { path: { date: string } }) => {
      setError(message(failure));
      if (failure.code === "VERSION_CONFLICT") void refresh(path);
    },
    onSuccess: (_data: unknown, { path }: { path: { date: string } }) => refresh(path)
  };
  return { error, handlers };
}
