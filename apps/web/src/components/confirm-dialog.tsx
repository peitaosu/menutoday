"use client";

import React, { useCallback, useId, useLayoutEffect, useRef, useState } from "react";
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
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!open || !element) return;
    element.showModal();
    element.querySelector("button")?.focus();
    return () => element.close();
  }, [open]);
  if (!open) return null;

  const cancel = () => {
    dialog.current?.close();
    onCancel();
  };

  return (
    <dialog
      ref={dialog}
      className="modal"
      aria-labelledby={titleId}
      aria-describedby={message ? descriptionId : undefined}
      onCancel={(event) => {
        event.preventDefault();
        cancel();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) cancel();
      }}
    >
      <div className="modal-box card card-border bg-card max-w-sm p-5 space-y-3 wrap-anywhere">
        <p className="eyebrow">{eyebrow ?? t("common.confirm")}</p>
        <h3 id={titleId} className="text-lg font-bold tracking-tight">{title}</h3>
        {message && <p id={descriptionId} className="text-sm opacity-75">{message}</p>}
        <div className="flex flex-wrap justify-end gap-2 pt-3">
          <button
            type="button"
            onClick={cancel}
            className="btn btn-sm btn-ghost rounded-full"
          >
            {cancelLabel ?? t("common.cancel")}
          </button>
          <button
            type="button"
            onClick={() => {
              dialog.current?.close();
              onConfirm();
            }}
            className={`btn btn-sm rounded-full ${
              destructive ? "btn-error" : "btn-primary"
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </dialog>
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