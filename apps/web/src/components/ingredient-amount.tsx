"use client";

import React from "react";
import { useTranslations } from "next-intl";
import type { RecipeDetail } from "@menu-today/domain/schemas";

const units = new Set([
  "", "g", "kg", "克", "千克", "公斤", "斤", "两",
  "ml", "l", "毫升", "升", "勺", "大勺", "小勺", "汤匙", "茶匙", "杯", "tbsp", "tsp", "cup", "cups",
  "teaspoon", "teaspoons", "tablespoon", "tablespoons", "clove", "cloves", "slice", "slices",
  "个", "根", "瓣", "颗", "片", "块", "只", "条", "枚", "把", "棵", "支", "粒", "pc", "pcs", "piece", "pieces"
]);

function scaledNumber(value: number, scale: number) {
  const result = value * scale;
  if (!Number.isFinite(result) || result <= 0 || result > Number.MAX_SAFE_INTEGER || value > Number.MAX_SAFE_INTEGER) return null;
  return result.toLocaleString("en", {
    useGrouping: false,
    ...(result < 1 ? { maximumSignificantDigits: 3 } : { maximumFractionDigits: 2 })
  });
}

export function IngredientAmount({ ingredient, scale }: {
  ingredient: RecipeDetail["ingredients"][number];
  scale: number;
}) {
  const t = useTranslations();
  const { grams } = ingredient;
  const raw = ingredient.raw_amount_text.trim();
  const rawUnit = ingredient.raw_unit.trim();
  const match = raw.match(/^(\d+(?:\.\d+)?|\.\d+)(\s*)([a-z\u4e00-\u9fff]*)$/i);
  const unit = match?.[3] || rawUnit;
  const original = match && !match[3] ? raw + rawUnit : raw;
  const consistent = !rawUnit || unit.toLowerCase() === rawUnit.toLowerCase();
  const sameWeight = consistent && match && /^(g|克)$/i.test(unit) && Number(match[1]) === grams;
  const amounts: string[] = [];

  if (original) {
    const quantity = match && consistent && units.has(unit.toLowerCase()) ? scaledNumber(Number(match[1]), scale) : null;
    if (scale === 1) amounts.push(original);
    else if (quantity && match) amounts.push(`${quantity}${match[2]}${unit}`);
    else amounts.push(t("cooking.original", { amount: original }));
  }

  if (grams !== null && !sameWeight) {
    const weight = scaledNumber(grams, scale);
    if (weight) amounts.push(`${weight}g`);
    else amounts.push(t("cooking.original", { amount: `${grams}g` }));
  }

  return <span className="min-w-0 text-end tabular-nums wrap-anywhere">{amounts.join(" · ") || t("common.to_taste")}</span>;
}
