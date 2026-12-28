"use client";

import React, { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  getApiRecipesByIdOptions,
  getApiRecipesQueryKey,
  postApiRecipesMutation,
  putApiRecipesByIdMutation,
  type UploadedPhotoDescriptor
} from "@menu-today/api-client";
import { Plus, X } from "lucide-react";
import { DishRoleSchema, RecipeCreateInputSchema, type RecipeDetail } from "@menu-today/domain/schemas";
import { PhotoDropzone } from "@/components/photo-dropzone";
import { StepsEditor, type StepDraft } from "@/components/steps-editor";

type IngredientDraft = { raw_name: string; quantity: string; unit: string };

const MASS_UNIT_TO_GRAMS: Record<string, number> = {
  g: 1,
  克: 1,
  kg: 1000,
  千克: 1000,
  公斤: 1000,
  斤: 500,
  两: 50
};

const INGREDIENT_UNITS = [
  "g", "kg", "克", "千克", "公斤", "斤", "两",
  "ml", "l", "毫升", "升",
  "个", "根", "瓣", "颗", "片", "块", "只", "条", "枚", "把", "棵", "支", "粒",
  "勺", "大勺", "小勺", "汤匙", "茶匙", "杯",
  "tbsp", "tsp", "cup", "pc", "pcs", "piece", "pieces"
] as const;

const SPACE_BEFORE_UNIT = new Set(["tbsp", "tsp", "cup", "pc", "pcs", "piece", "pieces"]);

export function RecipeEditor({ recipe, onClose }: { recipe?: RecipeDetail; onClose: () => void }) {
  const t = useTranslations();
  const queryClient = useQueryClient();
  const dialog = useRef<HTMLDialogElement>(null);
  const [original] = useState(recipe);
  const [ingredients, setIngredients] = useState<IngredientDraft[]>([{ raw_name: "", quantity: "", unit: "g" }]);
  const [steps, setSteps] = useState<StepDraft[]>(original?.payload.steps ?? [{ instruction: "" }]);
  const [photos, setPhotos] = useState<UploadedPhotoDescriptor[]>(original?.photos ?? []);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [reloading, setReloading] = useState(false);

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  const saved = (data: RecipeDetail) => {
    queryClient.setQueryData(getApiRecipesByIdOptions({ path: { id: data.id } }).queryKey, data);
    void queryClient.invalidateQueries({ queryKey: getApiRecipesQueryKey() });
    onClose();
  };
  const create = useMutation({
    ...postApiRecipesMutation(),
    onSuccess: saved,
    onError: () => setError(t("recipes.create_failed"))
  });
  const update = useMutation({
    ...putApiRecipesByIdMutation(),
    onSuccess: saved,
    onError: (err) => {
      if (err.code !== "VERSION_CONFLICT") setError(t("common.save_failed_sentence"));
    }
  });
  const conflict = recipe?.updated_at !== original?.updated_at || update.error?.code === "VERSION_CONFLICT";
  const saving = create.isPending || update.isPending || reloading;

  const reload = async () => {
    if (!original) return;
    setReloading(true);
    try {
      await queryClient.fetchQuery({ ...getApiRecipesByIdOptions({ path: { id: original.id } }), staleTime: 0 });
      onClose();
    } catch {
      setError(t("common.load_failed"));
    } finally {
      setReloading(false);
    }
  };

  const save = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (uploading || saving || conflict) return;
    setError("");
    const values = new FormData(event.currentTarget);
    const name = String(values.get("name")).trim();
    const instructions = steps
      .filter((step) => step.instruction.trim())
      .map((step, i) => ({ ...step, step_no: i + 1, instruction: step.instruction.trim() }));
    if (!name || !instructions.length) {
      setError(original ? t("recipe.edit_validation") : t("recipes.create_validation"));
      return;
    }
    const minutes = values.get("minutes");
    const result = RecipeCreateInputSchema.safeParse({
      ...original,
      name,
      dish_role: values.get("role"),
      description: String(values.get("description")).trim(),
      servings: Number(values.get("servings")),
      cook_minutes: minutes === "" ? null : Number(minutes),
      payload: { ...original?.payload, steps: instructions },
      ingredients: original?.ingredients ?? ingredients
        .map((row) => ({ raw_name: row.raw_name.trim(), quantity: row.quantity.trim(), unit: row.unit }))
        .filter((row) => row.raw_name.length > 0)
        .map((row, sort) => {
          const qty = row.quantity ? Number(row.quantity) : null;
          const validQty = qty !== null && Number.isFinite(qty) && qty > 0 ? qty : null;
          const isToTaste = row.unit === "" || validQty === null;
          const rawUnit = isToTaste ? "" : row.unit;
          const rawAmountText = isToTaste
            ? t("common.to_taste")
            : SPACE_BEFORE_UNIT.has(row.unit)
              ? `${row.quantity} ${row.unit}`
              : `${row.quantity}${row.unit}`;
          const factor = rawUnit ? MASS_UNIT_TO_GRAMS[rawUnit] : undefined;
          const grams = validQty !== null && factor !== undefined ? validQty * factor : null;
          return {
            sort,
            raw_name: row.raw_name,
            raw_amount_text: rawAmountText,
            raw_unit: rawUnit,
            grams,
            input_state: "raw" as const,
            optional: false
          };
        }),
      photos: photos.map((photo, sort) => ({ ...photo, sort }))
    });
    if (!result.success) {
      setError(original ? t("common.save_failed_sentence") : t("recipes.create_failed"));
      return;
    }
    const body = result.data;
    if (original) {
      update.mutate({ path: { id: original.id }, body: { ...body, updated_at: original.updated_at } });
    } else {
      create.mutate({ body });
    }
  };

  return (
    <dialog
      ref={dialog}
      className="modal grid-cols-1 grid-rows-1"
      aria-labelledby="recipe-editor-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!saving) onClose();
      }}
    >
      <form onSubmit={save} className="modal-box min-w-0 max-h-[92dvh] bg-card max-w-2xl p-4 sm:p-6 space-y-4">
        <h2 id="recipe-editor-title" className="font-bold text-xl">
          {original ? t("recipe.edit_title") : t("recipes.create_title")}
        </h2>
        <div className="grid grid-cols-2 gap-3">
          <fieldset className="fieldset col-span-2 sm:col-span-1">
            <label className="fieldset-legend" htmlFor="recipe-name">{t("recipes.name_label")}</label>
            <input
              id="recipe-name"
              name="name"
              required
              maxLength={160}
              defaultValue={original?.name}
              className="input validator w-full"
            />
            <p className="validator-hint hidden mt-1">{t("common.required")}</p>
          </fieldset>
          <fieldset className="fieldset col-span-2 sm:col-span-1">
            <label className="fieldset-legend" htmlFor="recipe-role">{t("recipes.role_label")}</label>
            <select id="recipe-role" name="role" defaultValue={original?.dish_role ?? "mixed"} className="select w-full">
              {DishRoleSchema.options.map((role) => <option key={role} value={role}>{t(`dish_role.${role}`)}</option>)}
            </select>
          </fieldset>
          <fieldset className="fieldset col-span-2">
            <label className="fieldset-legend" htmlFor="recipe-description">{t("recipes.description_label")}</label>
            <input id="recipe-description" name="description" maxLength={1000} defaultValue={original?.description} className="input w-full" />
          </fieldset>
          <fieldset className="fieldset">
            <label className="fieldset-legend" htmlFor="recipe-minutes">{t("recipes.cook_min_label")}</label>
            <input
              id="recipe-minutes"
              name="minutes"
              type="number"
              min={0}
              max={original ? undefined : 480}
              defaultValue={original ? original.cook_minutes ?? "" : 20}
              className="input w-full"
            />
          </fieldset>
          <fieldset className="fieldset">
            <label className="fieldset-legend" htmlFor="recipe-servings">{t("recipes.servings_label")}</label>
            <input
              id="recipe-servings"
              name="servings"
              required
              type="number"
              min={1}
              max={original ? 50 : 20}
              defaultValue={original?.servings ?? 2}
              className="input w-full"
            />
          </fieldset>
          {!original && (
            <fieldset className="fieldset col-span-2">
              <legend className="fieldset-legend">{t("recipes.ingredients_label")}</legend>
              <div className="space-y-2">
                {ingredients.map((row, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      type="text"
                      aria-label={t("recipes.ingredient_name_placeholder")}
                      placeholder={t("recipes.ingredient_name_placeholder")}
                      value={row.raw_name}
                      onChange={(e) => setIngredients(ingredients.map((item, i) => (i === idx ? { ...item, raw_name: e.target.value } : item)))}
                      className="input flex-1 min-w-0"
                    />
                    <input
                      type="number"
                      min="0"
                      step="any"
                      disabled={row.unit === ""}
                      aria-label={t("recipes.ingredient_quantity_placeholder")}
                      placeholder={row.unit === "" ? t("common.to_taste") : t("recipes.ingredient_quantity_placeholder")}
                      value={row.unit === "" ? "" : row.quantity}
                      onChange={(e) => setIngredients(ingredients.map((item, i) => (i === idx ? { ...item, quantity: e.target.value } : item)))}
                      className="input w-24 shrink-0"
                    />
                    <select
                      aria-label={t("recipes.ingredient_unit_label")}
                      value={row.unit}
                      onChange={(e) => {
                        const nextUnit = e.target.value;
                        setIngredients(
                          ingredients.map((item, i) =>
                            i === idx ? { ...item, unit: nextUnit, quantity: nextUnit === "" ? "" : item.quantity } : item
                          )
                        );
                      }}
                      className="select w-28 shrink-0"
                    >
                      {INGREDIENT_UNITS.map((u) => (
                        <option key={u} value={u}>
                          {u}
                        </option>
                      ))}
                      <option value="">{t("common.to_taste")}</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => setIngredients(ingredients.filter((_, i) => i !== idx))}
                      disabled={ingredients.length === 1}
                      className="btn btn-ghost btn-circle shrink-0"
                      aria-label={t("recipes.ingredient_delete", { n: idx + 1 })}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => setIngredients([...ingredients, { raw_name: "", quantity: "", unit: "g" }])}
                  className="btn btn-outline btn-sm rounded-full gap-1"
                >
                  <Plus className="w-4 h-4" /> {t("recipes.ingredient_add")}
                </button>
              </div>
            </fieldset>
          )}
          <fieldset className="fieldset col-span-2">
            <legend className="fieldset-legend">{t("recipes.steps_label")}</legend>
            <StepsEditor steps={steps} onChange={setSteps} />
          </fieldset>
        </div>
        <PhotoDropzone
          photos={photos}
          onPhotosChange={setPhotos}
          onError={setError}
          onUploadingChange={setUploading}
          disabled={saving}
        />
        {error && <p role="alert" className="text-error text-sm">{error}</p>}
        {conflict && (
          <div role="alert" className="alert alert-warning text-sm">
            <span>{t("recipe.conflict")}</span>
            <button type="button" onClick={reload} disabled={saving || uploading} className="btn btn-sm btn-outline">
              {t("recipe.reload_latest")}
            </button>
          </div>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" disabled={saving} onClick={onClose} className="btn btn-ghost">
            {original ? t("recipe.cancel_edit") : t("common.cancel")}
          </button>
          <button type="submit" disabled={saving || uploading || conflict} className="btn btn-primary">
            {original ? t("recipe.save") : t("recipes.save")}
          </button>
        </div>
      </form>
    </dialog>
  );
}
