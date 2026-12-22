"use client";

import React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getApiFamiliesInviteByToken, postApiFamiliesJoin } from "@menu-today/api-client";
import { useAuth } from "@/components/providers";
import { useTranslations } from "next-intl";

export default function JoinFamilyPage() {
  const params = useParams<{ token: string }>();
  const token = typeof params.token === "string" ? params.token : "";
  const { user, loading } = useAuth();
  const t = useTranslations();
  const queryClient = useQueryClient();

  const previewQuery = useQuery({
    queryKey: ["invite", token],
    enabled: token.length > 0,
    queryFn: async () => {
      const res = await getApiFamiliesInviteByToken({ path: { token } });
      if (res.error) throw res.error;
      return res.data;
    }
  });

  const joinFamily = useMutation({
    mutationFn: async () => {
      const res = await postApiFamiliesJoin({ body: { token } });
      if (res.error) throw res.error;
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["family"] });
      void queryClient.invalidateQueries({ queryKey: ["settings"] });
    }
  });

  const preview = previewQuery.data;

  if (previewQuery.isPending || (loading && !previewQuery.isError)) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <span className="loading loading-spinner loading-md text-primary" />
      </div>
    );
  }

  if (previewQuery.isError || !preview) {
    return (
      <div className="min-h-screen flex items-center justify-center px-4">
        <div className="card card-border bg-card p-8 text-center space-y-3 max-w-sm w-full">
          <p className="text-sm text-error">{t("join.not_found")}</p>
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
          <p className="text-sm text-error">{t("join.expired")}</p>
          <Link href="/" className="btn btn-outline rounded-full">
            {t("join.go_home")}
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center px-4">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center space-y-2">
          <p className="text-xs uppercase tracking-widest opacity-60">{t("join.eyebrow")}</p>
          <h1 className="text-2xl font-bold tracking-tight">
            {t("join.title", { name: preview.family_name })}
          </h1>
          {preview.expires_at && (
            <p className="text-xs opacity-60">{preview.expires_at}</p>
          )}
        </div>

        <div className="card card-border bg-card p-6 space-y-4 text-center">
          {!user ? (
            <>
              <p className="text-sm opacity-70">{t("join.sign_in_first")}</p>
              <Link
                href={`/login?redirect=${encodeURIComponent(`/join/${token}`)}`}
                className="btn btn-primary w-full rounded-full"
              >
                {t("join.sign_in_action")}
              </Link>
            </>
          ) : joinFamily.data ? (
            <>
              <p className="text-sm text-success">{t("join.joined")}</p>
              <Link href="/" className="btn btn-primary w-full rounded-full">
                {t("join.go_home")}
              </Link>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={joinFamily.isPending}
                onClick={() => joinFamily.mutate()}
                className="btn btn-primary w-full rounded-full"
              >
                {t("join.join")}
              </button>
              {joinFamily.isError && (
                <p className="text-sm text-error">{t("family.join_failed")}</p>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}