"use client";

import React, { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  deleteApiFoodsAliases,
  deleteApiFamiliesInvitationsById,
  deleteApiFamiliesMe,
  deleteApiMemoriesById,
  deleteApiPantryById,
  downloadBackupArchive,
  getApiFamiliesInvitations,
  getApiFamiliesMe,
  getApiFoods,
  getApiFoodsAliases,
  getApiMemories,
  getApiPantry,
  getApiSettings,
  patchApiMemoriesById,
  postApiFamiliesInvitations,
  postApiFoodsAliases,
  postApiPantry,
  putApiFamiliesMe,
  putApiSettings,
  uploadBackupRestore
} from "@menu-today/api-client";
import type { AllergenGroup, AvatarStyle } from "@menu-today/domain/schemas";
import { ThemeSwitcher } from "@/components/theme-switcher";
import { LanguageSwitcher } from "@/components/language-switcher";
import { BackLink } from "@/components/back-link";
import {
  AVATAR_CHOICES,
  MemberAvatar,
  randomAvatarChoices
} from "@/components/member-avatar";
import { useAuth } from "@/components/providers";
import { putApiMembersMe } from "@menu-today/api-client";
import { Check, Dices, Pencil, X } from "lucide-react";
import { useConfirmDialog } from "@/components/confirm-dialog";
import { useTranslations } from "next-intl";

const ALL_ALLERGENS: AllergenGroup[] = ["seafood", "nuts", "dairy", "soy", "egg"];

export default function SettingsPage() {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const t = useTranslations();

  const setAvatar = useMutation({
    mutationFn: async (choice: { avatar_style: AvatarStyle; avatar_seed: string }) => {
      const res = await putApiMembersMe({ body: choice });
      if (res.error) throw res.error;
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["settings"] });
    }
  });

  const settingsQuery = useQuery({
    queryKey: ["settings"],
    queryFn: async () => {
      const res = await getApiSettings();
      return res.data ?? null;
    }
  });

  const familyQuery = useQuery({
    queryKey: ["family"],
    queryFn: async () => {
      const res = await getApiFamiliesMe();
      return res.data ?? null;
    }
  });
  const family = familyQuery.data?.family ?? null;

  const invitationsQuery = useQuery({
    queryKey: ["family-invitations"],
    enabled: Boolean(family),
    queryFn: async () => {
      const res = await getApiFamiliesInvitations();
      return res.data?.invitations ?? [];
    }
  });

  const [familyNameDraft, setFamilyNameDraft] = useState("");
  const [editingFamilyName, setEditingFamilyName] = useState(false);
  const [inviteNotice, setInviteNotice] = useState<string | null>(null);
  const [pageOrigin, setPageOrigin] = useState("");
  useEffect(() => {
    setFamilyNameDraft(family?.name ?? "");
    setEditingFamilyName(false);
  }, [family?.id, family?.name]);
  useEffect(() => {
    setPageOrigin(window.location.origin);
  }, []);

  const canRenameFamily =
    family !== null &&
    familyNameDraft.trim().length > 0 &&
    familyNameDraft.trim() !== family.name;

  const renameFamily = useMutation({
    mutationFn: async () => {
      const res = await putApiFamiliesMe({ body: { name: familyNameDraft.trim() } });
      if (res.error) throw res.error;
      return res.data;
    },
    onSuccess: () => {
      setEditingFamilyName(false);
      void queryClient.invalidateQueries({ queryKey: ["family"] });
    }
  });

  const createInvitation = useMutation({
    mutationFn: async (expiresInHours: number | null) => {
      const res = await postApiFamiliesInvitations({
        body: { expires_in_hours: expiresInHours }
      });
      if (res.error) throw res.error;
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["family-invitations"] });
    }
  });

  const revokeInvitation = useMutation({
    mutationFn: async (id: string) => {
      const res = await deleteApiFamiliesInvitationsById({ path: { id } });
      if (res.error) throw res.error;
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["family-invitations"] });
    }
  });

  const exitFamily = useMutation({
    mutationFn: async () => {
      const res = await deleteApiFamiliesMe();
      if (res.error) throw res.error;
      return res.data;
    },
    onSuccess: (data) => {
      void queryClient.invalidateQueries({ queryKey: ["family"] });
      void queryClient.invalidateQueries({ queryKey: ["settings"] });
      if (data?.family_deleted) {
        window.location.href = "/onboarding";
      }
    }
  });

  const copyInviteLink = async (token: string) => {
    const url = `${window.location.origin}/join/${token}`;
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(url);
    } else {
      const textarea = document.createElement("textarea");
      textarea.value = url;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand("copy");
      textarea.remove();
    }
    setInviteNotice(t("family.invite_copied"));
  };

  const me = settingsQuery.data?.members.find((m) => m.id === user?.id) ?? null;

  const pantryQuery = useQuery({
    queryKey: ["pantry"],
    queryFn: async () => {
      const res = await getApiPantry();
      return res.data?.items ?? [];
    }
  });

  const foodsQuery = useQuery({
    queryKey: ["foods"],
    queryFn: async () => {
      const res = await getApiFoods({ query: { limit: 200 } });
      return res.data?.items ?? [];
    }
  });

  const aliasesQuery = useQuery({
    queryKey: ["aliases"],
    queryFn: async () => {
      const res = await getApiFoodsAliases({ query: { source: "user" } });
      return res.data?.items ?? [];
    }
  });

  const memoriesQuery = useQuery({
    queryKey: ["memories"],
    queryFn: async () => {
      const res = await getApiMemories();
      return res.data?.items ?? [];
    }
  });

  const [allergens, setAllergens] = useState<AllergenGroup[]>([]);
  const [exclusions, setExclusions] = useState<string[]>([]);
  const [exclusionPick, setExclusionPick] = useState("");
  const [maxCook, setMaxCook] = useState<number>(45);
  const [avoidDays, setAvoidDays] = useState<number>(14);
  const [kcalTarget, setKcalTarget] = useState<number>(2000);
  const [adultFactor, setAdultFactor] = useState<number>(1.0);
  const [timezone, setTimezone] = useState<string>("Asia/Shanghai");
  const [locName, setLocName] = useState<string>("");
  const [locLat, setLocLat] = useState<string>("");
  const [locLon, setLocLon] = useState<string>("");
  const [memoryEnabled, setMemoryEnabled] = useState<boolean>(false);
  const [settingsConflict, setSettingsConflict] = useState<string | null>(null);
  const [avatarPickerOpen, setAvatarPickerOpen] = useState(false);
  const [avatarBatch, setAvatarBatch] = useState(AVATAR_CHOICES);

  const [pantryName, setPantryName] = useState("");
  const [pantryFoodId, setPantryFoodId] = useState("");
  const [aliasText, setAliasText] = useState("");
  const [aliasFoodId, setAliasFoodId] = useState("");
  const [backupNotice, setBackupNotice] = useState<string | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const { ask, confirmDialog } = useConfirmDialog();

  useEffect(() => {
    const s = settingsQuery.data?.settings;
    if (!s) return;
    setAllergens(s.allergens);
    setExclusions(s.exclusions);
    setMaxCook(s.max_cook_minutes ?? 45);
    setAvoidDays(s.avoid_days);
    setKcalTarget(s.kcal_target);
    setAdultFactor(s.adult_equivalent_factor);
    setTimezone(s.timezone);
    setLocName(s.location?.label ?? "");
    setLocLat(s.location ? String(s.location.latitude) : "");
    setLocLon(s.location ? String(s.location.longitude) : "");
    setMemoryEnabled(s.memory_enabled);
  }, [settingsQuery.data]);

  const saveSettings = useMutation({
    mutationFn: async () => {
      setSettingsConflict(null);
      const current = settingsQuery.data;
      if (!current) return;
      const latNum = Number(locLat);
      const lonNum = Number(locLon);
      const location =
        locName.trim() && Number.isFinite(latNum) && Number.isFinite(lonNum)
          ? { label: locName.trim(), latitude: latNum, longitude: lonNum }
          : null;

      const res = await putApiSettings({
        body: {
          ...current.settings,
          exclusions,
          allergens,
          max_cook_minutes: maxCook,
          avoid_days: avoidDays,
          kcal_target: kcalTarget,
          adult_equivalent_factor: adultFactor,
          timezone,
          location,
          memory_enabled: memoryEnabled,
          updated_at: current.updated_at
        }
      });
      if (res.response?.status === 409) {
        setSettingsConflict(t("settings.conflict"));
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["settings"] });
    }
  });

  const addPantry = useMutation({
    mutationFn: async () => {
      if (!pantryName.trim()) return;
      await postApiPantry({
        body: {
          name: pantryName.trim(),
          food_id: pantryFoodId || null
        }
      });
    },
    onSuccess: () => {
      setPantryName("");
      setPantryFoodId("");
      void queryClient.invalidateQueries({ queryKey: ["pantry"] });
    }
  });

  const addAlias = useMutation({
    mutationFn: async () => {
      if (!aliasText.trim() || !aliasFoodId) return;
      await postApiFoodsAliases({
        body: {
          alias: aliasText.trim(),
          food_id: aliasFoodId
        }
      });
    },
    onSuccess: () => {
      setAliasText("");
      void queryClient.invalidateQueries({ queryKey: ["aliases"] });
    }
  });

  const handleExport = async (format: "tar.zst" | "zip") => {
    setBackupBusy(true);
    setBackupNotice(null);
    const res = await downloadBackupArchive(format);
    setBackupBusy(false);
    if (!res.ok || !res.blob) {
      setBackupNotice(res.error ?? t("settings.export_failed"));
      return;
    }
    const url = URL.createObjectURL(res.blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = res.filename ?? `menutoday.${format}`;
    a.click();
    URL.revokeObjectURL(url);
    setBackupNotice(t("settings.exported", { name: res.filename ?? "" }));
  };

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const confirmed = await ask({
      eyebrow: t("settings.restore_eyebrow"),
      title: t("settings.restore_title"),
      message: t("settings.restore_message"),
      confirmLabel: t("settings.restore_confirm"),
      destructive: true
    });
    if (!confirmed) {
      return;
    }
    setBackupBusy(true);
    setBackupNotice(null);
    const res = await uploadBackupRestore(file);
    setBackupBusy(false);
    if (!res.ok || !res.data) {
      setBackupNotice(res.error ?? t("settings.restore_failed"));
      return;
    }
    setBackupNotice(
      t("settings.restored", {
        recipes: res.data.restored_tables.recipes ?? 0,
        photos: res.data.restored_photos
      })
    );
  };

  const foodNameById = new Map((foodsQuery.data ?? []).map((f) => [f.id, f.name]));

  return (
    <div className="space-y-8">
      <div>
        <BackLink href="/" label={t("nav.home")} />
        <h1 className="text-3xl font-bold tracking-tight">{t("settings.title")}</h1>
      </div>

      <section className="card card-border bg-card p-6 space-y-4">
        <h2 className="font-bold text-lg">{t("settings.appearance")}</h2>
        <label className="fieldset">
          <span className="fieldset-legend">{t("settings.theme_label")}</span>
          <ThemeSwitcher />
        </label>
        <label className="fieldset">
          <span className="fieldset-legend">{t("common.language")}</span>
          <LanguageSwitcher className="justify-start" />
        </label>
      </section>

      <section className="card card-border bg-card p-6 space-y-5">
        <h2 className="font-bold text-lg">{t("settings.section_prefs")}</h2>

        <div className="space-y-2">
          <p className="text-xs opacity-70">{t("settings.allergens")}</p>
          <div className="flex flex-wrap gap-2">
            {ALL_ALLERGENS.map((a) => {
              const active = allergens.includes(a);
              return (
                <button
                  key={a}
                  type="button"
                  onClick={() =>
                    setAllergens((prev) =>
                      active ? prev.filter((x) => x !== a) : [...prev, a]
                    )
                  }
                  className={`btn btn-xs rounded-full ${
                    active ? "btn-primary" : "btn-outline"
                  }`}
                >
                  {t(`allergen.${a}`)}
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-2">
          <p className="text-xs opacity-70">{t("settings.avoid_foods")}</p>
          <div className="flex flex-wrap gap-2">
            <select
              value={exclusionPick}
              onChange={(e) => setExclusionPick(e.target.value)}
              className="select select-sm"
            >
              <option value="">{t("settings.avoid_pick_placeholder")}</option>
              {(foodsQuery.data ?? []).map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => {
                if (exclusionPick && !exclusions.includes(exclusionPick)) {
                  setExclusions((prev) => [...prev, exclusionPick]);
                  setExclusionPick("");
                }
              }}
              className="btn btn-sm btn-outline rounded-full"
            >
              {t("settings.add_avoid")}
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {exclusions.map((id) => (
              <span key={id} className="badge badge-outline gap-2 py-3 px-3">
                {foodNameById.get(id) ?? id}
                <button
                  type="button"
                  onClick={() => setExclusions((prev) => prev.filter((x) => x !== id))}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="fieldset">
            <span className="fieldset-legend">{t("settings.max_cook")}</span>
            <input
              type="number"
              min={5}
              max={360}
              value={maxCook}
              onChange={(e) => setMaxCook(Number(e.target.value))}
              className="input w-full"
            />
          </label>
          <label className="fieldset">
            <span className="fieldset-legend">{t("settings.avoid_days")}</span>
            <input
              type="number"
              min={0}
              max={60}
              value={avoidDays}
              onChange={(e) => setAvoidDays(Number(e.target.value))}
              className="input w-full"
            />
          </label>
          <label className="fieldset">
            <span className="fieldset-legend">{t("settings.kcal_target")}</span>
            <input
              type="number"
              min={800}
              max={15000}
              value={kcalTarget}
              onChange={(e) => setKcalTarget(Number(e.target.value))}
              className="input w-full"
            />
          </label>
          <label className="fieldset">
            <span className="fieldset-legend">{t("settings.adult_factor")}</span>
            <input
              type="number"
              min={0.5}
              max={10}
              step={0.5}
              value={adultFactor}
              onChange={(e) => setAdultFactor(Number(e.target.value))}
              className="input w-full"
            />
          </label>
          <label className="fieldset">
            <span className="fieldset-legend">{t("settings.timezone")}</span>
            <input
              type="text"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              placeholder="Asia/Shanghai"
              className="input w-full"
            />
          </label>
          <label className="label gap-3 self-end">
            <input
              type="checkbox"
              className="toggle toggle-primary"
              checked={memoryEnabled}
              onChange={(e) => setMemoryEnabled(e.target.checked)}
            />
            <span className="text-sm">{t("settings.memory_toggle")}</span>
          </label>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <label className="fieldset">
            <span className="fieldset-legend">{t("settings.city")}</span>
            <input
              type="text"
              value={locName}
              onChange={(e) => setLocName(e.target.value)}
              placeholder={t("settings.city_placeholder")}
              className="input w-full"
            />
          </label>
          <label className="fieldset">
            <span className="fieldset-legend">{t("settings.latitude")}</span>
            <input
              type="number"
              step="0.01"
              value={locLat}
              onChange={(e) => setLocLat(e.target.value)}
              placeholder="31.23"
              className="input w-full"
            />
          </label>
          <label className="fieldset">
            <span className="fieldset-legend">{t("settings.longitude")}</span>
            <input
              type="number"
              step="0.01"
              value={locLon}
              onChange={(e) => setLocLon(e.target.value)}
              placeholder="121.47"
              className="input w-full"
            />
          </label>
        </div>

        {settingsConflict && (
          <div className="alert alert-warning text-sm flex items-center justify-between">
            <span>{settingsConflict}</span>
            <button
              type="button"
              onClick={() => {
                setSettingsConflict(null);
                void settingsQuery.refetch();
              }}
              className="btn btn-xs btn-outline"
            >
              {t("settings.reload")}
            </button>
          </div>
        )}

        <button
          type="button"
          disabled={saveSettings.isPending}
          onClick={() => saveSettings.mutate()}
          className="btn btn-primary rounded-full"
        >
          {t("settings.save")}
        </button>
      </section>

      <section className="card card-border bg-card p-6 space-y-4">
        <h2 className="font-bold text-lg">{t("settings.pantry_title")}</h2>
        <div className="flex flex-wrap gap-2">
          <select
            value={pantryFoodId}
            onChange={(e) => {
              setPantryFoodId(e.target.value);
              const f = foodsQuery.data?.find((x) => x.id === e.target.value);
              if (f) setPantryName(f.name);
            }}
            className="select select-sm"
          >
            <option value="">{t("settings.pantry_pick_placeholder")}</option>
            {(foodsQuery.data ?? []).map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={pantryName}
            onChange={(e) => setPantryName(e.target.value)}
            placeholder={t("settings.pantry_food_placeholder")}
            className="input input-sm"
          />
          <button
            type="button"
            onClick={() => addPantry.mutate()}
            className="btn btn-sm btn-primary rounded-full"
          >
            {t("common.add")}
          </button>
        </div>
        <div className="flex flex-wrap gap-2">
          {(pantryQuery.data ?? []).map((item) => (
            <span
              key={item.id}
              className="badge badge-secondary gap-2 py-3 px-3"
            >
              {item.name}
              <button
                type="button"
                onClick={async () => {
                  await deleteApiPantryById({ path: { id: item.id } });
                  void queryClient.invalidateQueries({ queryKey: ["pantry"] });
                }}
                className="opacity-60 hover:opacity-100"
              >
                ×
              </button>
            </span>
          ))}
        </div>
      </section>

      <section className="card card-border bg-card p-6 space-y-4">
        <h2 className="font-bold text-lg">{t("settings.alias_title")}</h2>
        <div className="flex flex-wrap gap-2">
          <input
            type="text"
            value={aliasText}
            onChange={(e) => setAliasText(e.target.value)}
            placeholder={t("settings.alias_placeholder")}
            className="input input-sm"
          />
          <select
            value={aliasFoodId}
            onChange={(e) => setAliasFoodId(e.target.value)}
            className="select select-sm"
          >
            <option value="">{t("settings.alias_map_placeholder")}</option>
            {(foodsQuery.data ?? []).map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => addAlias.mutate()}
            className="btn btn-sm btn-outline rounded-full"
          >
            {t("settings.bind_alias")}
          </button>
        </div>
        <div className="flex flex-wrap gap-2">
          {(aliasesQuery.data ?? []).map((a) => (
            <span key={a.alias} className="badge badge-outline gap-2 py-3 px-3">
              {a.alias} → {a.food_name ?? a.food_id}
              <button
                type="button"
                onClick={async () => {
                  await deleteApiFoodsAliases({ query: { alias: a.alias } });
                  void queryClient.invalidateQueries({ queryKey: ["aliases"] });
                }}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      </section>

      <section className="card card-border bg-card p-6 space-y-4">
        <h2 className="font-bold text-lg">{t("settings.memories_title")}</h2>
        {(memoriesQuery.data ?? []).length === 0 ? (
          <p className="text-sm opacity-65">{t("settings.memories_empty")}</p>
        ) : (
          <ul className="divide-y divide-base-200">
            {(memoriesQuery.data ?? []).map((mem) => (
              <li key={mem.id} className="py-3 flex items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <p className="text-sm font-medium">{mem.content}</p>
                  <p className="text-xs opacity-60">{t("settings.evidence", { q: mem.evidence_quote })}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <input
                    type="checkbox"
                    className="toggle toggle-xs toggle-primary"
                    checked={mem.active}
                    onChange={async (e) => {
                      await patchApiMemoriesById({
                        path: { id: mem.id },
                        body: { active: e.target.checked }
                      });
                      void queryClient.invalidateQueries({ queryKey: ["memories"] });
                    }}
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      await deleteApiMemoriesById({ path: { id: mem.id } });
                      void queryClient.invalidateQueries({ queryKey: ["memories"] });
                    }}
                    className="btn btn-xs btn-ghost text-error"
                  >
                    {t("common.delete")}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card card-border bg-card p-6 space-y-4">
        <h2 className="font-bold text-lg">{t("settings.backup_title")}</h2>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={backupBusy}
            onClick={() => void handleExport("tar.zst")}
            className="btn btn-sm btn-primary rounded-full"
          >
            {t("settings.export_zst")}
          </button>
          <button
            type="button"
            disabled={backupBusy}
            onClick={() => void handleExport("zip")}
            className="btn btn-sm btn-outline rounded-full"
          >
            {t("settings.export_zip")}
          </button>
          <label className="btn btn-sm btn-ghost rounded-full">
            {t("settings.restore_upload")}
            <input
              type="file"
              accept=".zst,.zip,.gz,.tgz"
              onChange={handleRestoreFile}
              className="hidden"
            />
          </label>
        </div>
        {backupNotice && <p className="text-sm text-primary">{backupNotice}</p>}
      </section>

      <section className="card card-border bg-card p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1.5">
            <h2 className="font-bold text-lg">{t("settings.members_title")}</h2>
            {family ? (
              editingFamilyName && family.role === "owner" ? (
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={familyNameDraft}
                    onChange={(e) => setFamilyNameDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && canRenameFamily) renameFamily.mutate();
                      if (e.key === "Escape") setEditingFamilyName(false);
                    }}
                    maxLength={60}
                    autoFocus
                    className="input input-sm w-44 h-8"
                  />
                  <button
                    type="button"
                    aria-label={t("family.rename")}
                    disabled={!canRenameFamily}
                    onClick={() => renameFamily.mutate()}
                    className="btn btn-xs btn-primary btn-circle"
                  >
                    <Check className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={t("common.cancel")}
                    onClick={() => setEditingFamilyName(false)}
                    className="btn btn-xs btn-ghost btn-circle"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <p className="text-sm opacity-70 flex items-center gap-1.5">
                  <span className="truncate">{family.name}</span>
                  {family.role === "owner" && (
                    <button
                      type="button"
                      aria-label={t("family.rename")}
                      onClick={() => {
                        setFamilyNameDraft(family.name);
                        setEditingFamilyName(true);
                      }}
                      className="btn btn-ghost btn-xs btn-circle px-1"
                    >
                      <Pencil className="w-3 h-3" />
                    </button>
                  )}
                </p>
              )
            ) : (
              <p className="text-sm opacity-70">{t("family.none")}</p>
            )}
          </div>
          {family && (
            <button
              type="button"
              onClick={async () => {
                const confirmed = await ask({
                  eyebrow: t("family.exit"),
                  title: t("family.exit_confirm_title"),
                  message: t("family.exit_confirm_message"),
                  confirmLabel: t("family.exit"),
                  destructive: true
                });
                if (confirmed) exitFamily.mutate();
              }}
              className="btn btn-sm btn-ghost text-error shrink-0"
            >
              {t("family.exit")}
            </button>
          )}
        </div>

        <ul className="text-sm space-y-3">
          {(family?.members ?? []).map((m) => {
            const isMe = m.id === user?.id;
            return (
              <li key={m.id} className="space-y-2">
                <div className="flex items-center gap-3">
                  <MemberAvatar
                    memberId={m.id}
                    avatarStyle={m.avatar_style}
                    avatarSeed={m.avatar_seed}
                    className="h-9 w-9 shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="font-medium leading-tight flex items-center gap-2">
                      <span className="truncate">
                        {m.name}
                        {isMe && <span className="opacity-50"> · {t("family.you")}</span>}
                      </span>
                      <span
                        className={`badge badge-sm shrink-0 ${
                          m.role === "owner" ? "badge-primary" : "badge-ghost"
                        }`}
                      >
                        {m.role === "owner" ? t("family.role_owner") : t("family.role_member")}
                      </span>
                    </p>
                    <p className="text-xs opacity-60 truncate">{m.email}</p>
                  </div>
                  {isMe && (
                    <button
                      type="button"
                      onClick={() => setAvatarPickerOpen((v) => !v)}
                      className="btn btn-xs btn-outline rounded-full shrink-0"
                    >
                      {avatarPickerOpen ? t("common.collapse") : t("settings.change_avatar")}
                    </button>
                  )}
                </div>
                {isMe && avatarPickerOpen && (
                  <div className="space-y-2 pl-12">
                    <div className="flex flex-wrap items-center gap-2">
                      {avatarBatch.map((c) => {
                        const selected =
                          me?.avatar_style === c.style && me?.avatar_seed === c.seed;
                        return (
                          <button
                            key={`${c.style}-${c.seed}`}
                            type="button"
                            onClick={() =>
                              setAvatar.mutate({ avatar_style: c.style, avatar_seed: c.seed })
                            }
                            className={`rounded-full p-0.5 ${
                              selected ? "ring-2 ring-primary" : "opacity-75 hover:opacity-100"
                            }`}
                          >
                            <MemberAvatar
                              memberId={m.id}
                              avatarStyle={c.style}
                              avatarSeed={c.seed}
                              className="h-10 w-10"
                            />
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        onClick={() => setAvatarBatch(randomAvatarChoices())}
                        className="btn btn-ghost btn-xs rounded-full gap-1 ml-auto"
                      >
                        <Dices className="w-3.5 h-3.5" />
                        {t("common.shuffle")}
                      </button>
                    </div>
                    {setAvatar.isError && (
                      <p className="text-sm text-error">{t("settings.avatar_save_error")}</p>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>

        {family && (
          <div className="space-y-3 border-t border-base-200 pt-4">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-xs opacity-70 mr-auto">{t("family.invite_title")}</p>
              <button
                type="button"
                disabled={createInvitation.isPending}
                onClick={() => createInvitation.mutate(null)}
                className="btn btn-sm btn-primary rounded-full"
              >
                {t("family.invite_create")}
              </button>
              <button
                type="button"
                disabled={createInvitation.isPending}
                onClick={() => createInvitation.mutate(168)}
                className="btn btn-sm btn-outline rounded-full"
              >
                {t("family.invite_create_7d")}
              </button>
            </div>
            {(invitationsQuery.data ?? []).length === 0 ? (
              <p className="text-sm opacity-65">{t("family.invite_empty")}</p>
            ) : (
              <ul className="text-sm space-y-1">
                {(invitationsQuery.data ?? []).map((inv) => (
                  <li key={inv.id} className="flex items-center gap-2 flex-wrap">
                    <code className="text-xs opacity-80 break-all">
                      {`${pageOrigin}/join/${inv.token}`}
                    </code>
                    <span className="badge badge-sm badge-success">
                      {inv.expires_at
                        ? t("family.invite_expires", { date: inv.expires_at.slice(0, 10) })
                        : t("family.invite_no_expiry")}
                    </span>
                    <button
                      type="button"
                      onClick={() => void copyInviteLink(inv.token)}
                      className="btn btn-xs btn-ghost"
                    >
                      {t("family.invite_copy")}
                    </button>
                    <button
                      type="button"
                      onClick={() => revokeInvitation.mutate(inv.id)}
                      className="btn btn-xs btn-ghost text-error"
                    >
                      {t("family.invite_revoke")}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {inviteNotice && <p className="text-xs text-primary">{inviteNotice}</p>}
          </div>
        )}
      </section>

      {confirmDialog}
    </div>
  );
}
