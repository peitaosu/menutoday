"use client";

import React from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getApiFamiliesInviteByTokenOptions,
  getApiFamiliesMeOptions,
  getApiFamiliesMeQueryKey,
  getApiSettingsQueryKey,
  postApiFamiliesJoinMutation
} from "@menu-today/api-client";
import { useAuth } from "@/components/providers";
import { useTranslations } from "next-intl";

export default function JoinFamilyPage() {
  const params = useParams<{ token: string }>();
  const token = typeof params.token === "string" ? params.token : "";
  const { user, loading, signOut } = useAuth();
  const router = useRouter();
  const t = useTranslations();
  const queryClient = useQueryClient();
  const loginUrl = `/login?redirect=${encodeURIComponent(`/join/${encodeURIComponent(token)}`)}`;
  const switchAccount = useMutation({
    mutationFn: signOut,
    onSuccess: () => router.replace(loginUrl)
  });
  const familyQuery = useQuery({ ...getApiFamiliesMeOptions(), enabled: Boolean(user) });

  const previewQuery = useQuery({
    ...getApiFamiliesInviteByTokenOptions({ path: { token } }),
    enabled: !loading && token.length > 0
  });

  const joinFamily = useMutation({
    ...postApiFamiliesJoinMutation(),
    onSuccess: (data) => {
      queryClient.setQueryData(getApiFamiliesMeQueryKey(), data);
      void queryClient.invalidateQueries({ queryKey: getApiSettingsQueryKey() });
    }
  });

  const preview = previewQuery.data;
  const hasFamily = Boolean(familyQuery.data?.family) || joinFamily.isSuccess || joinFamily.error?.code === "ALREADY_IN_FAMILY";
  let joinError = t("family.join_failed");
  if (joinFamily.error?.code === "INVITATION_EXPIRED") joinError = t("join.expired");
  if (joinFamily.error?.code === "NOT_FOUND") joinError = t("join.not_found");

  if (loading || previewQuery.isLoading || familyQuery.isLoading || switchAccount.isPending) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <span role="status" aria-label={t("common.loading")} className="loading loading-spinner loading-md text-primary" />
      </div>
    );
  }

  if (previewQuery.isError || !preview) {
    return (
      <div className="min-h-screen flex items-center justify-center px-4">
        <div className="card card-border bg-card p-8 text-center space-y-3 max-w-sm w-full">
          <p role="alert" className="text-sm text-error">
            {!token || previewQuery.error?.code === "NOT_FOUND" ? t("join.not_found") : t("common.load_failed")}
          </p>
          <Link href="/" className="btn btn-outline rounded-full">
            {t("join.go_home")}
          </Link>
        </div>
      </div>
    );
  }

  if (!preview.valid) {
    return (
      <div className="min-h-screen flex items-center justify-center px-4">
        <div className="card card-border bg-card p-8 text-center space-y-3 max-w-sm w-full">
          <p role="alert" className="text-sm text-error">{t("join.expired")}</p>
          <Link href="/" className="btn btn-outline rounded-full">
            {t("join.go_home")}
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center px-4 py-8">
      <div className="min-w-0 w-full max-w-md space-y-6 wrap-anywhere">
        <div className="text-center space-y-2">
          <p className="text-xs uppercase tracking-widest opacity-60">{t("join.eyebrow")}</p>
          <h1 className="text-2xl font-bold tracking-tight">
            {t("join.title", { name: preview.family_name })}
          </h1>
          {preview.expires_at && (
            <p className="text-xs opacity-60">{t("family.invite_expires", { date: preview.expires_at.slice(0, 10) })}</p>
          )}
        </div>

        <div className="card card-border bg-card p-4 md:p-6 space-y-4 text-center">
          {user && (
            <div className="space-y-1">
              <p className="text-sm">{t("family.signed_in", { name: user.name, email: user.email })}</p>
              {!joinFamily.isSuccess && (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  disabled={joinFamily.isPending || switchAccount.isPending}
                  onClick={() => switchAccount.mutate()}
                >
                  {t("family.switch_account")}
                </button>
              )}
              {switchAccount.isError && <p role="alert" className="text-sm text-error">{t("family.switch_failed")}</p>}
            </div>
          )}
          {!user && (
            <>
              <p className="text-sm opacity-70">{t("join.sign_in_first")}</p>
              <Link href={loginUrl} className="btn btn-primary w-full rounded-full">
                {t("join.sign_in_action")}
              </Link>
            </>
          )}
          {user && hasFamily && (
            <>
              <p role="status" className="text-sm">
                {joinFamily.isSuccess ? t("join.joined") : t("family.already_member")}
              </p>
              <Link href="/" className="btn btn-primary w-full rounded-full">
                {t("join.go_home")}
              </Link>
            </>
          )}
          {user && !hasFamily && familyQuery.isError && (
            <p role="alert" className="text-sm text-error">{t("common.load_failed")}</p>
          )}
          {user && !hasFamily && familyQuery.isSuccess && (
            <>
              <button
                type="button"
                disabled={joinFamily.isPending}
                onClick={() => joinFamily.mutate({ body: { token } })}
                className="btn btn-primary w-full rounded-full"
              >
                {t("join.join")}
              </button>
              {joinFamily.isError && (
                <p role="alert" className="text-sm text-error">{joinError}</p>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}