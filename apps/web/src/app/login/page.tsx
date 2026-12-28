"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery } from "@tanstack/react-query";
import { authRequest, getApiHealthOptions, putApiMembersMeMutation } from "@menu-today/api-client";
import type { AvatarStyle } from "@menu-today/domain/schemas";
import { useTranslations } from "next-intl";
import { AVATAR_CHOICES, MemberAvatar, randomAvatarChoices } from "@/components/member-avatar";
import { useAuth } from "@/components/providers";
import { LanguageSwitcher } from "@/components/language-switcher";
import { Dices } from "lucide-react";

export default function LoginPage() {
  const router = useRouter();
  const { user, loading, refresh } = useAuth();
  const t = useTranslations();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const healthQuery = useQuery({ ...getApiHealthOptions(), enabled: !loading });
  const bootstrapComplete = healthQuery.data?.bootstrap_complete !== false;
  const saveAvatar = useMutation({ ...putApiMembersMeMutation(), onSuccess: refresh });
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [avatarChoice, setAvatarChoice] = useState<{
    style: AvatarStyle;
    seed: string;
  } | null>(null);
  const [avatarBatch, setAvatarBatch] = useState(AVATAR_CHOICES);

  const reshuffleAvatars = () => {
    setAvatarChoice(null);
    setAvatarBatch(randomAvatarChoices());
  };

  const safeRedirect = (): string => {
    const target = new URLSearchParams(window.location.search).get("redirect");
    if (!target?.startsWith("/") || target.startsWith("//") || /[\\\r\n\t]/.test(target)) return "/";
    return target;
  };

  useEffect(() => {
    if (user) {
      router.replace(safeRedirect());
    }
  }, [user, router]);

  useEffect(() => {
    if (!bootstrapComplete) setMode("signup");
  }, [bootstrapComplete]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const endpoint = mode === "signup" ? "/sign-up/email" : "/sign-in/email";
      const payload =
        mode === "signup" ? { name: name.trim(), email: email.trim(), password } : { email: email.trim(), password };
      const res = await authRequest<{ message?: string }>(endpoint, {
        method: "POST",
        body: payload
      });
      if (!res.ok) {
        setError(res.data?.message ?? t("login.submit_error"));
        return;
      }
      if (mode === "signup" && avatarChoice) {
        saveAvatar.mutate({
          body: { avatar_style: avatarChoice.style, avatar_seed: avatarChoice.seed }
        });
        return;
      }
      await refresh();
    } catch {
      setError(t("login.submit_error"));
    } finally {
      setSubmitting(false);
    }
  };

  if (saveAvatar.isError) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-4">
        <p role="alert" className="text-sm text-error">{t("login.avatar_save_error")}</p>
        <button type="button" className="btn btn-primary" disabled={loading} onClick={refresh}>
          {t("common.confirm")}
        </button>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col px-4 py-6 wrap-anywhere">
      <div className="flex justify-end">
        <LanguageSwitcher />
      </div>
      <div className="flex-1 flex flex-col items-center justify-center gap-6">
        <div className="flex flex-col items-center gap-1 text-center">
        <img src="/pizza.svg" alt="" className="w-14 h-14" />
        <h1 className="text-3xl font-bold tracking-tight mt-3">menutoday</h1>
        <p className="text-sm opacity-70 max-w-xs">
          {bootstrapComplete
            ? t("login.tagline")
            : t("login.first_run")}
        </p>
      </div>
      <div className="card card-border bg-card w-full max-w-md p-4 sm:p-6 space-y-5">
        <form onSubmit={handleSubmit} className="space-y-2">
          {healthQuery.isError && <p role="alert" className="text-sm text-error">{t("common.load_failed")}</p>}
          {mode === "signup" && (
            <>
              <div className="space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-medium">{t("login.pick_avatar")}</p>
                  <button
                    type="button"
                    onClick={reshuffleAvatars}
                    className="btn btn-ghost btn-xs rounded-full gap-1"
                  >
                    <Dices className="w-3.5 h-3.5" />
                    {t("common.shuffle")}
                  </button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {avatarBatch.map((c) => (
                    <button
                      key={`${c.style}-${c.seed}`}
                      type="button"
                      aria-label={t("login.avatar", { style: c.style })}
                      aria-pressed={avatarChoice?.style === c.style && avatarChoice.seed === c.seed}
                      onClick={() => setAvatarChoice({ style: c.style, seed: c.seed })}
                      className={`rounded-full p-0.5 ${
                        avatarChoice?.style === c.style && avatarChoice?.seed === c.seed
                          ? "ring-2 ring-primary"
                          : "opacity-75 hover:opacity-100"
                      }`}
                    >
                      <MemberAvatar
                        memberId="preview"
                        avatarStyle={c.style}
                        avatarSeed={c.seed}
                        className="h-10 w-10"
                      />
                    </button>
                  ))}
                </div>
              </div>
              <label className="fieldset w-full">
                <span id="name-label" className="fieldset-legend">{t("login.name_label")}</span>
                <input
                  type="text"
                  name="name"
                  autoComplete="name"
                  aria-labelledby="name-label"
                  aria-describedby="name-hint"
                  pattern=".*\S.*"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t("login.name_placeholder")}
                  className="input validator w-full"
                />
                <span id="name-hint" className="validator-hint hidden mt-1">{t("common.required")}</span>
              </label>
            </>
          )}

          <label className="fieldset w-full">
            <span id="email-label" className="fieldset-legend">{t("login.email_label")}</span>
            <input
              type="email"
              name="email"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              aria-labelledby="email-label"
              aria-describedby="email-hint"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.com"
              className="input validator w-full"
            />
            <span id="email-hint" className="validator-hint hidden mt-1">{t("login.email_hint")}</span>
          </label>

          <label className="fieldset w-full">
            <span id="password-label" className="fieldset-legend">{t("login.password_label")}</span>
            <input
              type="password"
              name="password"
              autoComplete={mode === "signup" ? "new-password" : "current-password"}
              aria-labelledby="password-label"
              aria-describedby="password-hint"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={t("login.password_hint")}
              className="input validator w-full"
            />
            <span id="password-hint" className="validator-hint hidden mt-1">{t("login.password_hint")}</span>
          </label>

          {error && (
            <div role="alert" className="alert alert-error text-sm py-2">{error}</div>
          )}

          <button
            type="submit"
            disabled={submitting || saveAvatar.isPending || loading}
            className="btn btn-primary w-full"
          >
            {submitting ? t("login.submitting") : t(`login.${mode}_submit`)}
          </button>
        </form>

        <div className="text-center text-sm">
          <button
            type="button"
            className="link link-hover min-h-11 opacity-75"
            disabled={submitting || saveAvatar.isPending || loading}
            onClick={() => {
              setError(null);
              setMode(mode === "signin" ? "signup" : "signin");
            }}
          >
            {mode === "signin" ? t("login.to_signup") : t("login.to_signin")}
          </button>
        </div>
      </div>
      </div>
    </div>
  );
}
