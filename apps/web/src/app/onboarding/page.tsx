"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getApiFamiliesMe,
  postApiFamilies,
  postApiFamiliesJoin
} from "@menu-today/api-client";
import { useAuth } from "@/components/providers";
import { useTranslations } from "next-intl";

export default function OnboardingPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user, loading } = useAuth();
  const t = useTranslations();

  const familyQuery = useQuery({
    queryKey: ["family"],
    enabled: Boolean(user),
    queryFn: async () => {
      const res = await getApiFamiliesMe();
      return res.data ?? null;
    }
  });

  const [name, setName] = useState("");
  const [token, setToken] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!loading && !user) {
      router.replace("/login");
    }
  }, [loading, user, router]);

  useEffect(() => {
    if (familyQuery.data?.family) {
      router.replace("/");
    }
  }, [familyQuery.data, router]);

  const createFamily = useMutation({
    mutationFn: async () => {
      const res = await postApiFamilies({ body: { name: name.trim() } });
      if (res.error) throw res.error;
      return res.data;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["family"] });
      router.replace("/");
    },
    onError: () => setError(t("family.create_failed"))
  });

  const joinFamily = useMutation({
    mutationFn: async () => {
      const raw = token.trim();
      const tokenPart = raw.includes("/") ? raw.split("/").filter(Boolean).pop()! : raw;
      const res = await postApiFamiliesJoin({ body: { token: tokenPart } });
      if (res.error) throw res.error;
      return res.data;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["family"] });
      router.replace("/");
    },
    onError: () => setError(t("family.join_failed"))
  });

  if (loading || !user || familyQuery.data?.family) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <span className="loading loading-spinner loading-md text-primary" />
      </div>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center px-4">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center space-y-2">
          <p className="text-xs uppercase tracking-widest opacity-60">
            {t("onboarding.eyebrow")}
          </p>
          <h1 className="text-2xl font-bold tracking-tight">{t("onboarding.title")}</h1>
          <p className="text-sm opacity-70">{t("onboarding.description")}</p>
        </div>

        <div className="card card-border bg-card p-6 space-y-4">
          <h2 className="font-bold">{t("family.create_action")}</h2>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("family.family_name_placeholder")}
            maxLength={60}
            className="input w-full"
          />
          <button
            type="button"
            disabled={!name.trim() || createFamily.isPending}
            onClick={() => createFamily.mutate()}
            className="btn btn-primary w-full rounded-full"
          >
            {t("family.create_action")}
          </button>
        </div>

        <div className="divider text-xs opacity-60">{t("common.or")}</div>

        <div className="card card-border bg-card p-6 space-y-4">
          <h2 className="font-bold">{t("family.join_action")}</h2>
          <input
            type="text"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder={t("family.token_placeholder")}
            className="input w-full"
          />
          <button
            type="button"
            disabled={!token.trim() || joinFamily.isPending}
            onClick={() => joinFamily.mutate()}
            className="btn btn-outline w-full rounded-full"
          >
            {t("family.join_action")}
          </button>
        </div>

        {error && <p className="text-sm text-error text-center">{error}</p>}
      </div>
    </div>
  );
}