"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { authRequest, getApiHealth, putApiMembersMe } from "@menu-today/api-client";
import type { AvatarStyle } from "@menu-today/domain/schemas";
import { useTranslations } from "next-intl";
import { AVATAR_CHOICES, MemberAvatar, randomAvatarChoices } from "@/components/member-avatar";
import { useAuth } from "@/components/providers";
import { LanguageSwitcher } from "@/components/language-switcher";
import { Dices } from "lucide-react";

export default function LoginPage() {
  const router = useRouter();
  const { user, refresh } = useAuth();
  const t = useTranslations();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [bootstrapComplete, setBootstrapComplete] = useState(true);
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
    setAvatarBatch(randomAvatarChoices());
  };

  const safeRedirect = (): string => {
    const target = new URLSearchParams(window.location.search).get("redirect");
    return target && target.startsWith("/") && !target.startsWith("//") ? target : "/";
  };

  useEffect(() => {
    if (user) {
      router.replace(safeRedirect());
    }
  }, [user, router]);

  useEffect(() => {
    void getApiHealth().then((res) => {
      if (res.data && !res.data.bootstrap_complete) {
        setBootstrapComplete(false);
        setMode("signup");
      }
    });
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const endpoint = mode === "signup" ? "/sign-up/email" : "/sign-in/email";
      const payload =
        mode === "signup" ? { name, email, password } : { email, password };
      const res = await authRequest<{ message?: string }>(endpoint, {
        method: "POST",
        body: payload
      });
      if (!res.ok) {
        setError(res.data?.message ?? t("login.submit_error"));
        return;
      }
      if (mode === "signup" && avatarChoice) {
        const saved = await putApiMembersMe({
          body: { avatar_style: avatarChoice.style, avatar_seed: avatarChoice.seed }
        });
        if (saved.error) {
          setError(t("login.avatar_save_error"));
        }
      }
      await refresh();
      router.replace(safeRedirect());
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col items-center justify-center gap-6 px-4 py-10 relative">
      <div className="absolute top-4 right-4">
        <LanguageSwitcher />
      </div>
      <div className="flex flex-col items-center gap-1 text-center">
        <img src="/pizza.svg" alt="" className="w-14 h-14" />
        <h1 className="text-3xl font-bold tracking-tight mt-3">menutoday</h1>
        <p className="text-sm opacity-70 max-w-xs">
          {bootstrapComplete
            ? t("login.tagline")
            : t("login.first_run")}
        </p>
      </div>
      <div className="card card-border bg-card w-full max-w-md p-6 space-y-5">
        <form onSubmit={handleSubmit} className="space-y-2">
          {mode === "signup" && (
            <>
              <div className="space-y-1">
                <div className="flex items-center justify-between">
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
                <span className="fieldset-legend">{t("login.name_label")}</span>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t("login.name_placeholder")}
                  className="input validator w-full"
                />
                <p className="validator-hint mt-1">{t("common.required")}</p>
              </label>
            </>
          )}

          <label className="fieldset w-full">
            <span className="fieldset-legend">{t("login.email_label")}</span>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.com"
              className="input validator w-full"
            />
            <p className="validator-hint mt-1">{t("login.email_hint")}</p>
          </label>

          <label className="fieldset w-full">
            <span className="fieldset-legend">{t("login.password_label")}</span>
            <input
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={t("login.password_hint")}
              className="input validator w-full"
            />
            <p className="validator-hint mt-1">{t("login.password_hint")}</p>
          </label>

          {error && (
            <div className="alert alert-error text-sm py-2">{error}</div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="btn btn-primary w-full"
          >
            {submitting ? t("login.submitting") : mode === "signup" ? t("login.signup_submit") : t("login.signin_submit")}
          </button>
        </form>

        <div className="text-center text-sm">
          <button
            type="button"
            className="link link-hover opacity-75"
            onClick={() => setMode(mode === "signin" ? "signup" : "signin")}
          >
            {mode === "signin" ? t("login.to_signup") : t("login.to_signin")}
          </button>
        </div>
      </div>
    </div>
  );
}
