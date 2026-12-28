import React from "react";
import type { ShoppingAisleGroup, ShoppingCheckInput, ShoppingItem } from "@menu-today/domain/schemas";
import { useTranslations } from "next-intl";

export type ShoppingEdits = Record<string, ShoppingCheckInput & { failed?: boolean }>;

type Props = {
  groups: ShoppingAisleGroup[];
  edits?: ShoppingEdits;
  onCheck?: (item: ShoppingItem, checked: boolean) => void;
};

function quantity(item: ShoppingItem) {
  const amounts = item.total_grams === null ? [] : [`${item.total_grams}g`];
  for (const { raw_amount_text, raw_unit } of item.unconvertible) {
    const text = raw_amount_text.trim();
    const unit = raw_unit.trim();
    amounts.push(text.endsWith(unit) ? text : `${text}${unit}`);
  }
  return amounts.filter(Boolean).join(" + ");
}

export function ShoppingAisles({ groups, edits, onCheck }: Props) {
  const t = useTranslations();
  function isChecked(item: ShoppingItem) {
    const edit = edits?.[item.food_key];
    return edit && !edit.failed ? edit.checked : item.checked;
  }

  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))] items-start gap-5 print:block print:columns-2 print:gap-8">
      {groups.map((group) => (
        <div key={group.market_aisle} className="space-y-1 print:mb-4 print:break-inside-avoid">
          <h3 className="flex items-baseline justify-between gap-2 font-semibold text-sm">
            {t(`market_aisle.${group.market_aisle}`)}
            {onCheck && (
              <span className="text-xs font-normal tabular-nums">
                {t("menu.remaining", { n: group.items.filter((item) => !isChecked(item)).length })}
              </span>
            )}
          </h3>
          <ul className="divide-y divide-base-300 text-sm">
            {group.items.map((item) => {
              const edit = edits?.[item.food_key];
              const checked = onCheck && isChecked(item);
              const details = (
                <>
                  <span className={`flex-1 min-w-0 wrap-anywhere ${checked ? "line-through opacity-60 print:opacity-100" : ""}`}>
                    {item.name}
                    {onCheck && item.in_pantry && <span className="ml-2 text-xs">{t("menu.in_pantry")}</span>}
                  </span>
                  <span className="max-w-1/2 wrap-anywhere text-right tabular-nums">{quantity(item) || t("common.to_taste")}</span>
                </>
              );
              return (
                <li key={item.food_key} className="print:break-inside-avoid">
                  {onCheck ? (
                    <label className="flex min-h-12 w-full cursor-pointer items-center gap-3 py-2 print:min-h-0 print:py-1">
                      <input
                        type="checkbox"
                        className="checkbox checkbox-primary shrink-0 print:hidden"
                        checked={checked}
                        onChange={(event) => onCheck(item, event.target.checked)}
                      />
                      <span className="hidden print:inline">{checked ? "☑" : "☐"}</span>
                      {details}
                    </label>
                  ) : (
                    <div className="flex items-baseline gap-2 py-1">{details}</div>
                  )}
                  {edit?.failed && onCheck && (
                    <div role="alert" className="flex items-center justify-between gap-2 text-error print:hidden">
                      {t("common.save_failed")}
                      <button type="button" className="btn btn-ghost min-h-11" onClick={() => onCheck(item, edit.checked)}>
                        {t("menu.retry")}
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}
