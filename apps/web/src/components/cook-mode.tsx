"use client";

import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, Timer, X } from "lucide-react";
import { useTranslations } from "next-intl";
import type { RecipeDetail } from "@menu-today/domain/schemas";
import { IngredientAmount } from "./ingredient-amount";

function useScreenAwake() {
  const [awake, setAwake] = useState(false);

  useEffect(() => {
    if (!navigator.wakeLock) return;
    let lock: WakeLockSentinel | undefined;
    let pending = false;
    let disposed = false;

    const released = () => {
      lock = undefined;
      setAwake(false);
    };
    const acquire = async () => {
      if (document.visibilityState !== "visible") {
        setAwake(false);
        return;
      }
      if (lock && !lock.released) {
        setAwake(true);
        return;
      }
      if (pending) return;
      lock?.removeEventListener("release", released);
      pending = true;
      try {
        const next = await navigator.wakeLock.request("screen");
        if (disposed || document.visibilityState !== "visible") {
          await next.release();
          return;
        }
        lock = next;
        lock.addEventListener("release", released, { once: true });
        setAwake(!lock.released);
      } catch {
        if (!disposed) setAwake(false);
      } finally {
        pending = false;
      }
    };

    void acquire();
    document.addEventListener("visibilitychange", acquire);
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", acquire);
      lock?.removeEventListener("release", released);
      void lock?.release();
    };
  }, []);

  return awake;
}

function formatTime(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function StepTimer({ step, duration, onCancel }: { step: number; duration: number; onCancel: () => void }) {
  const t = useTranslations();
  const [remaining, setRemaining] = useState(duration * 1000);
  const [deadline, setDeadline] = useState<number | null>(() => Date.now() + duration * 1000);
  const done = remaining === 0;
  const paused = deadline === null;
  const label = t("cooking.timer", { n: step });
  const action = paused ? t("cooking.resume") : t("cooking.pause");

  useEffect(() => {
    if (deadline === null) return;
    let timeout: number;
    const refresh = () => {
      window.clearTimeout(timeout);
      const ms = Math.max(0, deadline - Date.now());
      setRemaining(ms);
      if (ms > 0) timeout = window.setTimeout(refresh, ms % 1000 || 1000);
      else setDeadline(null);
    };
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearTimeout(timeout);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [deadline]);

  const toggle = () => {
    if (deadline === null) {
      setDeadline(Date.now() + remaining);
    } else {
      setRemaining(Math.max(0, deadline - Date.now()));
      setDeadline(null);
    }
  };

  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center justify-center gap-2 py-1 sm:gap-4">
      <div className="flex flex-wrap items-center gap-x-3">
        <span className="text-sm font-semibold">{label}</span>
        <span role="timer" aria-label={label} className="text-2xl font-bold tabular-nums">{formatTime(Math.ceil(remaining / 1000))}</span>
        <span role="status" aria-atomic="true" className="font-bold text-primary">
          <span className="sr-only">{label} </span>
          {done && t("recipe.time_up")}
          {!done && paused && t("cooking.paused")}
        </span>
      </div>
      <button
        type="button"
        autoFocus
        aria-label={`${done ? t("cooking.dismiss") : action} · ${label}`}
        className="btn btn-outline h-auto min-h-12 rounded-full"
        onClick={done ? onCancel : toggle}
      >
        {done ? t("cooking.dismiss") : action}
      </button>
      {!done && (
        <button
          type="button"
          aria-label={`${t("cooking.cancel")} · ${label}`}
          className="btn btn-ghost btn-circle size-12"
          onClick={onCancel}
        >
          <X aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

const textSizes = ["text-xl md:text-2xl", "text-2xl md:text-3xl", "text-3xl md:text-4xl", "text-4xl md:text-5xl"];

export function CookMode({ recipe: selected, servings, onExit }: { recipe: RecipeDetail; servings: number; onExit: () => void }) {
  const t = useTranslations();
  const [recipe] = useState(selected);
  const dialog = useRef<HTMLDialogElement>(null);
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const [index, setIndex] = useState(0);
  const [size, setSize] = useState(1);
  const [expanded, setExpanded] = useState(false);
  const [timers, setTimers] = useState<number[]>([]);
  const awake = useScreenAwake();
  const { steps } = recipe.payload;
  const step = steps[index];
  const ingredientsLabel = t("cooking.ingredients", { n: servings });

  useLayoutEffect(() => {
    const modal = dialog.current!;
    const root = document.documentElement;
    const overflow = root.style.overflow;
    root.style.overflow = "hidden";
    modal.showModal();
    return () => {
      modal.close();
      root.style.overflow = overflow;
    };
  }, []);

  useLayoutEffect(() => {
    stepHeading.current?.focus({ preventScroll: true });
    stepHeading.current?.scrollIntoView({ block: "nearest" });
  }, [index]);

  return (
    <dialog
      ref={dialog}
      aria-labelledby="cook-title"
      onCancel={(event) => {
        event.preventDefault();
        onExit();
      }}
      className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none overflow-auto overscroll-contain border-0 bg-base-100 p-0 text-base-content"
    >
      <div
        className="mx-auto flex h-full max-w-screen-2xl flex-col wrap-anywhere"
        style={{ padding: "env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)" }}
      >
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-base-300 px-4 py-2 md:px-8">
          <div className="min-w-0">
            <p className="text-sm font-medium">{awake ? t("recipe.cook_mode_eyebrow") : t("cooking.screen_off")}</p>
            <h1 id="cook-title" className="truncate text-lg font-bold md:text-xl">{recipe.name}</h1>
          </div>
          <button type="button" className="btn btn-ghost h-auto min-h-12 shrink-0 rounded-full px-3" onClick={onExit}>
            <X aria-hidden="true" className="hidden sm:block" />
            {t("recipe.exit_cook_mode")}
          </button>
        </header>

        <div className="flex min-h-16 flex-1 flex-col overflow-y-auto md:flex-row md:overflow-visible">
          {recipe.ingredients.length > 0 && (
            <aside className="shrink-0 bg-base-200 px-4 md:w-[32%] md:overflow-y-auto md:px-6 md:py-6">
              <h2 className="hidden text-xl font-bold md:block">{ingredientsLabel}</h2>
              <button
                type="button"
                aria-controls="cook-ingredients"
                aria-expanded={expanded}
                className="flex min-h-12 w-full items-center justify-between font-semibold md:hidden"
                onClick={() => setExpanded(!expanded)}
              >
                {ingredientsLabel}
                <ChevronDown aria-hidden="true" className={expanded ? "rotate-180" : ""} />
              </button>
              <ul id="cook-ingredients" className={`divide-y divide-base-300 md:mt-3 md:block ${expanded ? "block" : "hidden"}`}>
                {recipe.ingredients.map((ingredient) => (
                  <li key={ingredient.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-3 md:text-lg">
                    <span className="font-semibold">
                      {ingredient.group_label && <span className="block text-sm font-normal">{ingredient.group_label}</span>}
                      {ingredient.raw_name}
                      {ingredient.optional && <span className="ms-2 text-sm font-normal">{t("recipe.optional")}</span>}
                    </span>
                    <IngredientAmount ingredient={ingredient} scale={servings / recipe.servings} />
                  </li>
                ))}
              </ul>
            </aside>
          )}

          <section className="min-w-0 flex-auto shrink-0 px-4 py-3 md:flex-1 md:overflow-y-auto md:px-8 md:py-6">
            <div className="mx-auto max-w-3xl">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 ref={stepHeading} tabIndex={-1} className="scroll-mt-6 text-lg font-bold text-primary outline-none md:text-xl">
                  {t("recipe.step_progress", { n: index + 1, m: steps.length })}
                </h2>
                <div className="flex gap-2">
                  <button
                    type="button"
                    aria-label={t("cooking.smaller")}
                    disabled={size === 0}
                    className="btn btn-outline btn-circle size-12 whitespace-nowrap text-base"
                    onClick={() => setSize(size - 1)}
                  >
                    A−
                  </button>
                  <button
                    type="button"
                    aria-label={t("cooking.larger")}
                    disabled={size === textSizes.length - 1}
                    className="btn btn-outline btn-circle size-12 whitespace-nowrap text-xl"
                    onClick={() => setSize(size + 1)}
                  >
                    A+
                  </button>
                </div>
              </div>
              <progress className="progress progress-primary mt-3 block h-2 w-full" value={index + 1} max={steps.length} aria-hidden="true" />
              {step.group_label && <p className="mt-5 text-lg font-semibold">{step.group_label}</p>}
              <p className={`mt-5 whitespace-pre-wrap font-medium leading-relaxed ${textSizes[size]}`}>{step.instruction}</p>
              {step.timer_seconds && !timers.includes(index) && (
                <button
                  type="button"
                  className="btn btn-secondary mt-6 h-auto min-h-14 rounded-full text-lg whitespace-normal"
                  onClick={() => setTimers([...timers, index])}
                >
                  <Timer aria-hidden="true" />
                  {t("cooking.start", { time: formatTime(step.timer_seconds) })}
                </button>
              )}
            </div>
          </section>
        </div>

        {timers.length > 0 && (
          <div className="max-h-[min(28dvh,14rem)] shrink-0 divide-y divide-base-300 overflow-y-auto bg-base-200 px-2">
            {timers.map((i) => (
              <StepTimer
                key={i}
                step={i + 1}
                duration={steps[i].timer_seconds!}
                onCancel={() => {
                  setTimers(timers.filter((id) => id !== i));
                  stepHeading.current?.focus();
                }}
              />
            ))}
          </div>
        )}
        <footer className="grid shrink-0 grid-cols-2 gap-3 border-t border-base-300 p-3 md:px-8 md:py-4">
          <button
            type="button"
            disabled={index === 0}
            className="btn btn-outline h-auto min-h-14 rounded-full text-lg whitespace-normal"
            onClick={() => setIndex(index - 1)}
          >
            {t("recipe.prev_step")}
          </button>
          <button
            type="button"
            disabled={index === steps.length - 1}
            className="btn btn-primary h-auto min-h-14 rounded-full text-lg whitespace-normal"
            onClick={() => setIndex(index + 1)}
          >
            {t("recipe.next_step")}
          </button>
        </footer>
      </div>
    </dialog>
  );
}
