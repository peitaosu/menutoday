"use client";

import React from "react";
import { Plus, X } from "lucide-react";
import { useTranslations } from "next-intl";

export interface StepDraft {
  instruction: string;
  timer_seconds?: number;
}

export function StepsEditor({
  steps,
  onChange
}: {
  steps: StepDraft[];
  onChange: (steps: StepDraft[]) => void;
}) {
  const t = useTranslations();
  const update = (idx: number, instruction: string) =>
    onChange(steps.map((s, i) => (i === idx ? { ...s, instruction } : s)));
  const remove = (idx: number) => onChange(steps.filter((_, i) => i !== idx));
  const add = () => onChange([...steps, { instruction: "" }]);

  return (
    <div className="space-y-2">
      <ol className="space-y-2">
        {steps.map((step, idx) => (
          <li key={idx} className="flex items-start gap-2">
            <span className="badge badge-sm badge-secondary shrink-0 w-7 justify-center mt-1.5">
              {idx + 1}
            </span>
            <div className="flex-1 min-w-0">
              <input
                type="text"
                required
                value={step.instruction}
                onChange={(e) => update(idx, e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && idx === steps.length - 1) {
                    e.preventDefault();
                    add();
                  }
                }}
                placeholder={t("steps.input_placeholder")}
                className="input validator input-sm w-full"
              />
              <p className="validator-hint">{t("common.required")}</p>
            </div>
            <button
              type="button"
              onClick={() => remove(idx)}
              disabled={steps.length === 1}
              className="btn btn-ghost btn-xs btn-circle shrink-0"
              aria-label={t("steps.delete")}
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