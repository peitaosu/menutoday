"use client";

import React, { useContext } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { ArrowLeft } from "lucide-react";
import { RecipeDetail, RecipeSelection } from "../recipe-detail";

export default function RecipeDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { suffix } = useContext(RecipeSelection)!;
  const t = useTranslations();

  return (
    <>
      <Link href={`/recipes${suffix}`} scroll={false} className="btn btn-ghost btn-sm mb-3 lg:hidden">
        <ArrowLeft className="size-4" />
        {t("recipes.back")}
      </Link>
      <RecipeDetail id={id} />
    </>
  );
}
