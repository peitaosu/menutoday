"use client";

import React, { useLayoutEffect, useRef } from "react";
import { Plus, X } from "lucide-react";
import { useTranslations } from "next-intl";
import type { RecipeStep } from "@menu-today/domain/schemas";

export type StepDraft = Omit<RecipeStep, "step_no">;

export function StepsEditor({
  steps,
  onChange
}: {
  steps: StepDraft[];
  onChange: (steps: StepDraft[]) => void;
}) {
  const t = useTranslations();
  const inputs = useRef<Array<HTMLInputElement | null>>([]);
  const focusIndex = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (focusIndex.current === null) return;
    inputs.current[focusIndex.current]?.focus();
    focusIndex.current = null;
  }, [steps.length]);

  const update = (idx: number, instruction: string) =>
    onChange(steps.map((s, i) => (i === idx ? { ...s, instruction } : s)));
  const remove = (idx: number) => {
    focusIndex.current = Math.min(idx, steps.length - 2);
    onChange(steps.filter((_, i) => i !== idx));
  };
  const add = () => {
    focusIndex.current = steps.length;
    onChange([...steps, { instruction: "" }]);
  };

  return (
    <div className="space-y-2">
      <ol className="space-y-2">
        {steps.map((step, idx) => (
          <li key={idx} className="flex items-start gap-2">
            <span className="badge badge-sm badge-secondary shrink-0 w-7 justify-center mt-1.5">
              {idx + 1}
            </span>
            <div className="flex-1 min-w-0">
              {step.group_label && <p className="text-xs font-semibold">{step.group_label}</p>}
              <input
                ref={(input) => { inputs.current[idx] = input; }}
                type="text"
                required
                aria-label={t("steps.label", { n: idx + 1 })}
                value={step.instruction}
                onChange={(e) => update(idx, e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
                  e.preventDefault();
                  if (idx === steps.length - 1) add();
                  else inputs.current[idx + 1]?.focus();
                }}
                placeholder={t("steps.input_placeholder")}
                className="input validator w-full"
              />
              <p className="validator-hint hidden mt-1">{t("common.required")}</p>
            </div>
            <button
              type="button"
              onClick={() => remove(idx)}
              disabled={steps.length === 1}
              className="btn btn-ghost btn-circle shrink-0"
              aria-label={t("steps.delete", { n: idx + 1 })}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </li>
        ))}
      </ol>
      <button
        type="button"
        onClick={add}
        className="btn btn-outline btn-sm rounded-full gap-1"
      >
        <Plus className="w-4 h-4" /> {t("steps.add")}
      </button>
    </div>
  );
}