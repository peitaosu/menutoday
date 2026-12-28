"use client";

import React, { useContext } from "react";
import { RecipeDetail, RecipeSelection } from "./recipe-detail";

export default function RecipesPage() {
  const { selected } = useContext(RecipeSelection)!;
  return selected ? <RecipeDetail id={selected} /> : null;
}
