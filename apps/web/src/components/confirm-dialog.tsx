"use client";

import React, { useCallback, useState } from "react";
import { useTranslations } from "next-intl";

export type ConfirmOptions = {
  eyebrow?: string;
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
};

type ConfirmState = ConfirmOptions & {
  resolve: (confirmed: boolean) => void;
};

export function ConfirmDialog({
  open,
  eyebrow,
  title,
  message,
  confirmLabel,
  cancelLabel,
  destructive,
  onConfirm,
  onCancel
}: ConfirmOptions & {
  open: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const t = useTranslations();
  if (!open) return null;

  return (
    <div className="modal modal-open">
      <div className="modal-box card card-border bg-card max-w-sm p-6 space-y-3">
        <p className="eyebrow">{eyebrow ?? t("common.confirm")}</p>
        <h3 className="text-lg font-bold tracking-tight">{title}</h3>
        {message && <p className="text-sm opacity-75">{message}</p>}
        <div className="flex justify-end gap-2 pt-3">
          <button
            type="button"
            onClick={onCancel}
            className="btn btn-sm btn-ghost rounded-full"
          >
            {cancelLabel ?? t("common.cancel")}
          </button>
          <button
            type="button"
            autoFocus
            onClick={onConfirm}
            className={`btn btn-sm rounded-full ${
              destructive ? "btn-error" : "btn-primary"
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
      <div className="modal-backdrop" onClick={onCancel} />
    </div>
  );
}

export function useConfirmDialog() {
  const [state, setState] = useState<ConfirmState | null>(null);

  const ask = useCallback(
    (options: ConfirmOptions) =>
      new Promise<boolean>((resolve) => {
        setState({ ...options, resolve });
      }),
    []
  );

  const settle = (confirmed: boolean) => {
    state?.resolve(confirmed);
    setState(null);
  };

  const confirmDialog = (
    <ConfirmDialog
      open={state !== null}
      eyebrow={state?.eyebrow}
      title={state?.title ?? ""}
      message={state?.message}
      confirmLabel={state?.confirmLabel}
      cancelLabel={state?.cancelLabel}
      destructive={state?.destructive}
      onConfirm={() => settle(true)}
      onCancel={() => settle(false)}
    />
  );

  return { ask, confirmDialog };
}