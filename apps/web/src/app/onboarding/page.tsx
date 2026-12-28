"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getApiFamiliesMeOptions,
  getApiFamiliesMeQueryKey,
  getApiSettingsQueryKey,
  postApiFamiliesMutation,
  postApiFamiliesJoinMutation,
  type PostApiFamiliesResponse
} from "@menu-today/api-client";
import { useAuth } from "@/components/providers";
import { useTranslations } from "next-intl";

export default function OnboardingPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user, loading, signOut } = useAuth();
  const t = useTranslations();

  const familyQuery = useQuery({
    ...getApiFamiliesMeOptions(),
    enabled: Boolean(user)
  });

  const [name, setName] = useState("");
  const [token, setToken] = useState("");
  const inviteToken = token.trim().split(/[?#]/)[0].split("/").filter(Boolean).at(-1) ?? "";
  const validInvite = /^[\w-]{10,200}$/.test(inviteToken);
  const switchAccount = useMutation({ mutationFn: signOut });

  useEffect(() => {
    if (!loading && !user) {
      const redirect = validInvite ? `/join/${inviteToken}` : "/onboarding";
      router.replace(`/login?redirect=${encodeURIComponent(redirect)}`);
    }
  }, [loading, user, router, validInvite, inviteToken]);

  useEffect(() => {
    if (familyQuery.data?.family) {
      router.replace("/");
    }
  }, [familyQuery.data, router]);

  const onFamilyJoined = (data: PostApiFamiliesResponse) => {
    queryClient.setQueryData(getApiFamiliesMeQueryKey(), data);
    void queryClient.invalidateQueries({ queryKey: getApiSettingsQueryKey() });
  };

  const createFamily = useMutation({
    ...postApiFamiliesMutation(),
    onSuccess: onFamilyJoined
  });
  const joinFamily = useMutation({
    ...postApiFamiliesJoinMutation(),
    onSuccess: onFamilyJoined
  });
  const submitting = createFamily.isPending || joinFamily.isPending || switchAccount.isPending;
  const alreadyMember = createFamily.error?.code === "ALREADY_IN_FAMILY" || joinFamily.error?.code === "ALREADY_IN_FAMILY";
  let joinError = t("family.join_failed");
  if (joinFamily.error?.code === "INVITATION_EXPIRED") joinError = t("join.expired");
  if (joinFamily.error?.code === "NOT_FOUND") joinError = t("join.not_found");

  if (loading || !user || familyQuery.isPending || familyQuery.data?.family) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <span role="status" aria-label={t("common.loading")} className="loading loading-spinner loading-md text-primary" />
      </div>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center px-4 py-8">
      <div className="min-w-0 w-full max-w-md space-y-6 wrap-anywhere">
        <div className="text-center space-y-2">
          <p className="text-xs uppercase tracking-widest opacity-60">
            {t("onboarding.eyebrow")}
          </p>
          <h1 className="text-2xl font-bold tracking-tight">{t("onboarding.title")}</h1>
          <p className="text-sm opacity-70">{t("onboarding.description")}</p>
          <p className="text-sm">{t("family.signed_in", { name: user.name, email: user.email })}</p>
          <button
            type="button"
            disabled={submitting}
            onClick={() => switchAccount.mutate()}
            className="btn btn-sm btn-ghost"
          >
            {t("family.switch_account")}
          </button>
          {switchAccount.isError && <p role="alert" className="text-sm text-error">{t("family.switch_failed")}</p>}
        </div>

        {familyQuery.isError && <p role="alert" className="text-error text-center">{t("common.load_failed")}</p>}
        {alreadyMember && (
          <div role="alert" className="text-center space-y-2">
            <p>{t("family.already_member")}</p>
            <button type="button" className="btn btn-outline" onClick={() => void familyQuery.refetch()}>{t("join.go_home")}</button>
          </div>
        )}
        <form
          className="card card-border bg-card p-4 md:p-6 space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            createFamily.mutate({ body: { name: name.trim() } });
          }}
        >
          <h2 className="font-bold">{t("family.create_action")}</h2>
          <label htmlFor="family-name" className="text-sm font-medium">{t("family.name_label")}</label>
          <input
            id="family-name"
            type="text"
            autoComplete="off"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("family.family_name_placeholder")}
            maxLength={60}
            className="input w-full"
          />
          <button
            type="submit"
            disabled={!name.trim() || submitting || alreadyMember || familyQuery.isError}
            className="btn btn-primary w-full rounded-full"
          >
            {t("family.create_action")}
          </button>
          {createFamily.isError && !alreadyMember && <p role="alert" className="text-sm text-error">{t("family.create_failed")}</p>}
        </form>

        <div className="divider text-xs opacity-60">{t("common.or")}</div>

        <form
          className="card card-border bg-card p-4 md:p-6 space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            joinFamily.mutate({ body: { token: inviteToken } });
          }}
        >
          <h2 className="font-bold">{t("family.join_action")}</h2>
          <label htmlFor="invitation" className="text-sm font-medium">{t("family.token_label")}</label>
          <input
            id="invitation"
            type="text"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            required
            value={token}
            onChange={(e) => {
              setToken(e.target.value);
              if (!alreadyMember && joinFamily.isError) joinFamily.reset();
            }}
            placeholder={t("family.token_placeholder")}
            className="input w-full"
          />
          <button
            type="submit"
            disabled={!validInvite || submitting || alreadyMember || familyQuery.isError}
            className="btn btn-outline w-full rounded-full"
          >
            {t("family.join_action")}
          </button>
          {token.trim() && !validInvite && <p role="alert" className="text-sm text-error">{t("onboarding.invalid_token")}</p>}
          {joinFamily.isError && !alreadyMember && <p role="alert" className="text-sm text-error">{joinError}</p>}
        </form>
      </div>
    </div>
  );
}