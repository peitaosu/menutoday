"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  deleteApiFoodsAliasesMutation,
  deleteApiFamiliesInvitationsByIdMutation,
  deleteApiFamiliesMeMutation,
  deleteApiMemoriesByIdMutation,
  deleteApiPantryByIdMutation,
  downloadBackupArchive,
  getApiFamiliesInvitationsOptions,
  getApiFamiliesInvitationsQueryKey,
  getApiFamiliesMeOptions,
  getApiFamiliesMeQueryKey,
  getApiFoodsOptions,
  getApiFoodsAliasesOptions,
  getApiFoodsAliasesQueryKey,
  getApiMemoriesOptions,
  getApiMemoriesQueryKey,
  getApiPantryOptions,
  getApiPantryQueryKey,
  getApiSettingsOptions,
  getApiSettingsQueryKey,
  patchApiMemoriesByIdMutation,
  postApiFamiliesInvitationsMutation,
  postApiFoodsAliasesMutation,
  postApiPantryMutation,
  putApiFamiliesMeMutation,
  putApiMembersMeMutation,
  putApiSettingsMutation
} from "@menu-today/api-client";
import { DEFAULT_SETTINGS, LocationSchema, type AllergenGroup, type SettingsPayload } from "@menu-today/domain/schemas";
import { ThemeSwitcher } from "@/components/theme-switcher";
import { LanguageSwitcher } from "@/components/language-switcher";
import { BackLink } from "@/components/back-link";
import {
  AVATAR_CHOICES,
  MemberAvatar,
  randomAvatarChoices
} from "@/components/member-avatar";
import { useAuth } from "@/components/providers";
import { Check, Dices, Pencil, X } from "lucide-react";
import { useConfirmDialog } from "@/components/confirm-dialog";
import { useTranslations } from "next-intl";

const ALL_ALLERGENS: AllergenGroup[] = ["seafood", "nuts", "dairy", "soy", "egg"];

function preferenceFields({ location, ...settings }: SettingsPayload) {
  return {
    ...settings,
    city: location?.label ?? "",
    latitude: location?.latitude.toString() ?? "",
    longitude: location?.longitude.toString() ?? ""
  };
}

type Preferences = ReturnType<typeof preferenceFields>;

export default function SettingsPage() {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const t = useTranslations();
  const loadError = <p role="alert" className="text-sm text-error">{t("common.load_failed")}</p>;
  const saveError = <p role="alert" className="text-sm text-error">{t("common.save_failed_sentence")}</p>;

  const setAvatar = useMutation({
    ...putApiMembersMeMutation(),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: getApiSettingsQueryKey() });
      void queryClient.invalidateQueries({ queryKey: getApiFamiliesMeQueryKey() });
    }
  });

  const settingsQuery = useQuery(getApiSettingsOptions());
  const familyQuery = useQuery(getApiFamiliesMeOptions());
  const family = familyQuery.data?.family ?? null;

  const invitationsQuery = useQuery({
    ...getApiFamiliesInvitationsOptions(),
    enabled: Boolean(family)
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

  const renameFamily = useMutation({
    ...putApiFamiliesMeMutation(),
    onSuccess: (data) => {
      setEditingFamilyName(false);
      queryClient.setQueryData(getApiFamiliesMeQueryKey(), data);
    }
  });
  const canRenameFamily =
    !renameFamily.isPending &&
    family !== null &&
    familyNameDraft.trim().length > 0 &&
    familyNameDraft.trim() !== family.name;
  const submitFamilyName = () => renameFamily.mutate({ body: { name: familyNameDraft.trim() } });

  const refreshInvitations = () => queryClient.invalidateQueries({ queryKey: getApiFamiliesInvitationsQueryKey() });
  const createInvitation = useMutation({
    ...postApiFamiliesInvitationsMutation(),
    onSuccess: refreshInvitations
  });

  const revokeInvitation = useMutation({
    ...deleteApiFamiliesInvitationsByIdMutation(),
    onSuccess: refreshInvitations
  });

  const exitFamily = useMutation({
    ...deleteApiFamiliesMeMutation(),
    onSuccess: () => {
      queryClient.clear();
      window.location.replace("/onboarding");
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

  const pantryQuery = useQuery(getApiPantryOptions());
  const foodsQuery = useQuery(getApiFoodsOptions({ query: { limit: 200 } }));
  const aliasesQuery = useQuery(getApiFoodsAliasesOptions({ query: { source: "user" } }));
  const memoriesQuery = useQuery(getApiMemoriesOptions());

  const [draft, setDraft] = useState<{ original: Preferences; fields: Preferences; revision: string } | null>(null);
  const latest = preferenceFields(settingsQuery.data?.settings ?? DEFAULT_SETTINGS);
  const fields = draft?.fields ?? latest;
  const { city, latitude, longitude, ...preferences } = fields;
  const { allergens, exclusions } = preferences;
  const hasLocation = Boolean(city.trim() || latitude || longitude);
  const location = LocationSchema.safeParse({
    label: city,
    latitude: latitude === "" ? undefined : Number(latitude),
    longitude: longitude === "" ? undefined : Number(longitude)
  });
  const invalidLocation = hasLocation && !location.success;
  const locationErrors = hasLocation ? location.error?.issues.map((issue) => issue.path[0]) : undefined;
  const [exclusionPick, setExclusionPick] = useState("");
  const [avatarPickerOpen, setAvatarPickerOpen] = useState(false);
  const [avatarBatch, setAvatarBatch] = useState(AVATAR_CHOICES);

  const [pantryName, setPantryName] = useState("");
  const [pantryFoodId, setPantryFoodId] = useState("");
  const [aliasText, setAliasText] = useState("");
  const [aliasFoodId, setAliasFoodId] = useState("");
  const [backupNotice, setBackupNotice] = useState<string | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const { ask, confirmDialog } = useConfirmDialog();

  const saveSettings = useMutation({
    ...putApiSettingsMutation(),
    onSuccess: (data) => {
      queryClient.setQueryData(getApiSettingsQueryKey(), data);
      setDraft(null);
    },
    onError: (error) => {
      if (error.code === "VERSION_CONFLICT") void settingsQuery.refetch();
    }
  });

  const changedOnServer = draft !== null && draft.revision !== settingsQuery.data?.updated_at;
  const conflict = changedOnServer || (draft !== null && saveSettings.error?.code === "VERSION_CONFLICT");
  const edit = (change: Partial<Preferences>) => {
    if (!settingsQuery.data) return;
    const original = draft?.original ?? latest;
    const next = { ...fields, ...change };
    const revision = draft?.revision ?? settingsQuery.data.updated_at;
    if (JSON.stringify(next) === JSON.stringify(original)) {
      setDraft(null);
      saveSettings.reset();
    } else {
      setDraft({ original, fields: next, revision });
    }
  };

  const submitSettings = (event: React.FormEvent) => {
    event.preventDefault();
    if (!draft || invalidLocation || conflict || saveSettings.isPending) return;
    saveSettings.mutate({
      body: {
        ...preferences,
        location: location.success ? location.data : null,
        updated_at: draft.revision
      }
    });
  };

  const refreshPantry = () => queryClient.invalidateQueries({ queryKey: getApiPantryQueryKey() });
  const addPantry = useMutation({
    ...postApiPantryMutation(),
    onSuccess: () => {
      setPantryName("");
      setPantryFoodId("");
      return refreshPantry();
    }
  });
  const deletePantry = useMutation({ ...deleteApiPantryByIdMutation(), onSuccess: refreshPantry });

  const refreshAliases = () => queryClient.invalidateQueries({ queryKey: getApiFoodsAliasesQueryKey() });
  const addAlias = useMutation({
    ...postApiFoodsAliasesMutation(),
    onSuccess: () => {
      setAliasText("");
      return refreshAliases();
    }
  });
  const deleteAlias = useMutation({ ...deleteApiFoodsAliasesMutation(), onSuccess: refreshAliases });

  const refreshMemories = () => queryClient.invalidateQueries({ queryKey: getApiMemoriesQueryKey() });
  const toggleMemory = useMutation({ ...patchApiMemoriesByIdMutation(), onSuccess: refreshMemories });
  const deleteMemory = useMutation({ ...deleteApiMemoriesByIdMutation(), onSuccess: refreshMemories });

  const handleExport = async (format: "tar.zst" | "zip") => {
    setBackupBusy(true);
    setBackupNotice(null);
    let res;
    try {
      res = await downloadBackupArchive(format);
    } catch {
      setBackupNotice(t("settings.export_failed"));
      return;
    } finally {
      setBackupBusy(false);
    }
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

  const foods = foodsQuery.data?.items ?? [];
  const foodNameById = new Map(foods.map((f) => [f.id, f.name]));
  const describe = (p: Preferences) => [
    [t("settings.allergens"), p.allergens.map((a) => t(`allergen.${a}`)).join(t("common.list_separator"))],
    [t("settings.avoid_foods"), p.exclusions.map((id) => foodNameById.get(id) ?? id).join(t("common.list_separator"))],
    [t("settings.max_cook"), p.max_cook_minutes?.toString()],
    [t("settings.avoid_days"), String(p.avoid_days)],
    [t("settings.kcal_target"), String(p.kcal_target)],
    [t("settings.adult_factor"), String(p.adult_equivalent_factor)],
    [t("settings.timezone"), p.timezone],
    [t("settings.memory_toggle"), p.memory_enabled ? t("settings.enabled") : t("settings.disabled")],
    [t("settings.city"), p.city],
    [t("settings.latitude"), p.latitude],
    [t("settings.longitude"), p.longitude]
  ];
  const saved = changedOnServer ? describe(latest) : [];
  const confirmDelete = (title: string, message: string) =>
    ask({ title, message, confirmLabel: t("common.delete"), destructive: true });

  return (
    <div className="space-y-6 wrap-anywhere [&>.card:target]:border-primary [&>.card]:p-4 sm:[&>.card]:p-6">
      <div>
        <BackLink href="/" label={t("nav.home")} />
        <h1 className="text-3xl font-bold tracking-tight">{t("settings.title")}</h1>
      </div>

      <nav aria-label={t("settings.sections")} className="flex flex-wrap gap-2">
        {(["appearance", "preferences", "pantry", "aliases", "memories", "backup", "family"] as const).map((section) => (
          <a key={section} href={`#${section}`} className="btn btn-sm btn-outline rounded-full">
            {t(`settings.jump_${section}`)}
          </a>
        ))}
      </nav>

      <section id="appearance" tabIndex={-1} className="card card-border bg-card space-y-4">
        <h2 className="font-bold text-lg">{t("settings.appearance")}</h2>
        <fieldset className="fieldset min-w-0">
          <legend className="fieldset-legend">{t("settings.theme_label")}</legend>
          <ThemeSwitcher />
        </fieldset>
        <fieldset className="fieldset">
          <legend className="fieldset-legend">{t("common.language")}</legend>
          <LanguageSwitcher className="justify-start" />
        </fieldset>
      </section>

      <form
        id="preferences"
        tabIndex={-1}
        aria-labelledby="preferences-title"
        inert={saveSettings.isPending}
        onSubmit={submitSettings}
        className="card card-border bg-card space-y-5"
      >
        <h2 id="preferences-title" className="font-bold text-lg">{t("settings.section_prefs")}</h2>
        {(settingsQuery.isError || foodsQuery.isError) && loadError}
        <fieldset className="min-w-0 space-y-2">
          <legend className="text-xs opacity-70">{t("settings.allergens")}</legend>
          <div className="flex flex-wrap gap-2">
            {ALL_ALLERGENS.map((a) => {
              const active = allergens.includes(a);
              return (
                <button
                  key={a}
                  type="button"
                  aria-pressed={active}
                  onClick={() => edit({ allergens: active ? allergens.filter((x) => x !== a) : [...allergens, a] })}
                  className={`btn btn-xs rounded-full ${
                    active ? "btn-primary" : "btn-outline"
                  }`}
                >
                  {t(`allergen.${a}`)}
                  {active && <Check className="size-4" aria-hidden />}
                </button>
              );
            })}
          </div>
        </fieldset>

        <div className="space-y-2">
          <label htmlFor="avoid-food" className="text-xs opacity-70">{t("settings.avoid_foods")}</label>
          <div className="flex flex-wrap gap-2">
            <select
              id="avoid-food"
              value={exclusionPick}
              onChange={(e) => setExclusionPick(e.target.value)}
              className="select select-sm w-full min-w-0 sm:w-80"
            >
              <option value="">{t("settings.avoid_pick_placeholder")}</option>
              {foods.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!exclusionPick || exclusions.includes(exclusionPick)}
              onClick={() => {
                edit({ exclusions: [...exclusions, exclusionPick] });
                setExclusionPick("");
              }}
              className="btn btn-sm btn-outline rounded-full"
            >
              {t("settings.add_avoid")}
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {exclusions.map((id) => (
              <span key={id} className="badge badge-outline h-auto max-w-full pl-3 pr-0">
                {foodNameById.get(id) ?? id}
                <button
                  type="button"
                  aria-label={t("settings.remove", { name: foodNameById.get(id) ?? id })}
                  className="btn btn-ghost btn-xs btn-circle shrink-0"
                  onClick={() => edit({ exclusions: exclusions.filter((x) => x !== id) })}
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
              min={1}
              max={360}
              value={fields.max_cook_minutes ?? ""}
              onChange={(e) => edit({ max_cook_minutes: e.target.value === "" ? null : Number(e.target.value) })}
              className="input w-full"
            />
          </label>
          <label className="fieldset">
            <span className="fieldset-legend">{t("settings.avoid_days")}</span>
            <input
              type="number"
              min={0}
              max={60}
              value={fields.avoid_days}
              onChange={(e) => edit({ avoid_days: Number(e.target.value) })}
              className="input w-full"
            />
          </label>
          <label className="fieldset">
            <span className="fieldset-legend">{t("settings.kcal_target")}</span>
            <input
              type="number"
              min={800}
              max={15000}
              value={fields.kcal_target}
              onChange={(e) => edit({ kcal_target: Number(e.target.value) })}
              className="input w-full"
            />
          </label>
          <label className="fieldset">
            <span className="fieldset-legend">{t("settings.adult_factor")}</span>
            <input
              type="number"
              min={0.5}
              max={10}
              step="any"
              value={fields.adult_equivalent_factor}
              onChange={(e) => edit({ adult_equivalent_factor: Number(e.target.value) })}
              className="input w-full"
            />
          </label>
          <label className="fieldset">
            <span className="fieldset-legend">{t("settings.timezone")}</span>
            <input
              type="text"
              required
              autoComplete="off"
              value={fields.timezone}
              onChange={(e) => edit({ timezone: e.target.value })}
              placeholder="Asia/Shanghai"
              className="input w-full"
            />
          </label>
          <label className="flex min-h-11 cursor-pointer items-center gap-3 self-end">
            <input
              type="checkbox"
              className="toggle toggle-primary shrink-0"
              checked={fields.memory_enabled}
              onChange={(e) => edit({ memory_enabled: e.target.checked })}
            />
            <span className="text-sm">{t("settings.memory_toggle")}</span>
          </label>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <label className="fieldset">
            <span className="fieldset-legend">{t("settings.city")}</span>
            <input
              type="text"
              autoComplete="address-level2"
              maxLength={120}
              required={hasLocation}
              aria-invalid={locationErrors?.includes("label")}
              aria-describedby={invalidLocation ? "location-error" : undefined}
              value={city}
              onChange={(e) => edit({ city: e.target.value })}
              placeholder={t("settings.city_placeholder")}
              className="input w-full"
            />
          </label>
          <label className="fieldset">
            <span className="fieldset-legend">{t("settings.latitude")}</span>
            <input
              type="number"
              step="any"
              min={-90}
              max={90}
              required={hasLocation}
              aria-invalid={locationErrors?.includes("latitude")}
              aria-describedby={invalidLocation ? "location-error" : undefined}
              value={latitude}
              onChange={(e) => edit({ latitude: e.target.value })}
              placeholder="31.23"
              className="input w-full"
            />
          </label>
          <label className="fieldset">
            <span className="fieldset-legend">{t("settings.longitude")}</span>
            <input
              type="number"
              step="any"
              min={-180}
              max={180}
              required={hasLocation}
              aria-invalid={locationErrors?.includes("longitude")}
              aria-describedby={invalidLocation ? "location-error" : undefined}
              value={longitude}
              onChange={(e) => edit({ longitude: e.target.value })}
              placeholder="121.47"
              className="input w-full"
            />
          </label>
        </div>

        {invalidLocation && (
          <p id="location-error" role="alert" className="text-sm text-error">{t("settings.location_error")}</p>
        )}
        {conflict ? (
          <div role="alert" className="alert alert-warning flex flex-col items-start text-left text-sm">
            <span>{t("settings.conflict")}</span>
            {changedOnServer && (
              <dl className="w-full space-y-2">
                {describe(fields).map(([label, value], index) => {
                  const current = saved[index][1];
                  if (value === current) return null;
                  return (
                    <div key={label}>
                      <dt className="font-bold">{label}</dt>
                      <dd>{t("settings.draft", { value: value || "—" })}</dd>
                      <dd>{t("settings.latest", { value: current || "—" })}</dd>
                    </div>
                  );
                })}
              </dl>
            )}
            <button
              type="button"
              disabled={settingsQuery.isFetching}
              onClick={async () => {
                const result = await settingsQuery.refetch();
                if (result.isSuccess) {
                  setDraft(null);
                  saveSettings.reset();
                }
              }}
              className="btn btn-xs btn-outline"
            >
              {t("settings.reload")}
            </button>
          </div>
        ) : draft && saveSettings.isError && saveError}

        <button
          type="submit"
          disabled={!draft || invalidLocation || conflict || saveSettings.isPending}
          className="btn btn-primary rounded-full"
        >
          {t("settings.save")}
        </button>
      </form>

      <section id="pantry" tabIndex={-1} className="card card-border bg-card space-y-4">
        <h2 className="font-bold text-lg">{t("settings.pantry_title")}</h2>
        {pantryQuery.isError && loadError}
        {(addPantry.isError || deletePantry.isError) && saveError}
        <form
          className="grid items-end gap-2 sm:grid-cols-[1fr_1fr_auto]"
          onSubmit={(event) => {
            event.preventDefault();
            addPantry.mutate({ body: { name: pantryName.trim(), food_id: pantryFoodId || null } });
          }}
        >
          <label className="fieldset min-w-0">
            <span className="fieldset-legend">{t("settings.standard_food")}</span>
            <select
              value={pantryFoodId}
              onChange={(e) => {
                setPantryFoodId(e.target.value);
                const f = foods.find((x) => x.id === e.target.value);
                if (f) setPantryName(f.name);
              }}
              className="select select-sm w-full min-w-0"
            >
              <option value="">{t("settings.pantry_pick_placeholder")}</option>
              {foods.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
          <label className="fieldset min-w-0">
            <span className="fieldset-legend">{t("settings.pantry_food_placeholder")}</span>
            <input
              type="text"
              required
              maxLength={120}
              autoComplete="off"
              value={pantryName}
              onChange={(e) => setPantryName(e.target.value)}
              placeholder={t("settings.pantry_food_placeholder")}
              className="input input-sm w-full"
            />
          </label>
          <button
            type="submit"
            disabled={!pantryName.trim() || addPantry.isPending}
            className="btn btn-sm btn-primary rounded-full"
          >
            {t("common.add")}
          </button>
        </form>
        <div className="flex flex-wrap gap-2">
          {pantryQuery.data?.items.map((item) => (
            <span
              key={item.id}
              className="badge badge-secondary h-auto max-w-full pl-3 pr-0"
            >
              {item.name}
              <button
                type="button"
                aria-label={t("settings.remove", { name: item.name })}
                disabled={deletePantry.isPending}
                onClick={async () => {
                  if (await confirmDelete(t("settings.delete_pantry"), item.name)) deletePantry.mutate({ path: { id: item.id } });
                }}
                className="btn btn-ghost btn-xs btn-circle shrink-0"
              >
                ×
              </button>
            </span>
          ))}
        </div>
      </section>

      <section id="aliases" tabIndex={-1} className="card card-border bg-card space-y-4">
        <h2 className="font-bold text-lg">{t("settings.alias_title")}</h2>
        {aliasesQuery.isError && loadError}
        {(addAlias.isError || deleteAlias.isError) && saveError}
        <form
          className="grid items-end gap-2 sm:grid-cols-[1fr_1fr_auto]"
          onSubmit={(event) => {
            event.preventDefault();
            addAlias.mutate({ body: { alias: aliasText.trim(), food_id: aliasFoodId } });
          }}
        >
          <label className="fieldset min-w-0">
            <span className="fieldset-legend">{t("settings.alias")}</span>
            <input
              type="text"
              required
              maxLength={120}
              autoComplete="off"
              value={aliasText}
              onChange={(e) => setAliasText(e.target.value)}
              placeholder={t("settings.alias_placeholder")}
              className="input input-sm w-full"
            />
          </label>
          <label className="fieldset min-w-0">
            <span className="fieldset-legend">{t("settings.standard_food")}</span>
            <select
              required
              value={aliasFoodId}
              onChange={(e) => setAliasFoodId(e.target.value)}
              className="select select-sm w-full min-w-0"
            >
              <option value="">{t("settings.alias_map_placeholder")}</option>
              {foods.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
          <button
            type="submit"
            disabled={!aliasText.trim() || !aliasFoodId || addAlias.isPending}
            className="btn btn-sm btn-outline rounded-full"
          >
            {t("settings.bind_alias")}
          </button>
        </form>
        <div className="flex flex-wrap gap-2">
          {aliasesQuery.data?.items.map((a) => (
            <span key={a.alias} className="badge badge-outline h-auto max-w-full pl-3 pr-0">
              {a.alias} → {a.food_name ?? a.food_id}
              <button
                type="button"
                aria-label={t("settings.remove", { name: a.alias })}
                className="btn btn-ghost btn-xs btn-circle shrink-0"
                disabled={deleteAlias.isPending}
                onClick={async () => {
                  if (await confirmDelete(t("settings.delete_alias"), a.alias)) deleteAlias.mutate({ query: { alias: a.alias } });
                }}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      </section>

      <section id="memories" tabIndex={-1} className="card card-border bg-card space-y-4">
        <h2 className="font-bold text-lg">{t("settings.memories_title")}</h2>
        {memoriesQuery.isError && loadError}
        {(toggleMemory.isError || deleteMemory.isError) && saveError}
        {memoriesQuery.isSuccess && memoriesQuery.data.items.length === 0 ? (
          <p className="text-sm opacity-65">{t("settings.memories_empty")}</p>
        ) : (
          <ul className="divide-y divide-base-200">
            {memoriesQuery.data?.items.map((mem) => (
              <li key={mem.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm font-medium">{mem.content}</p>
                  <p className="text-xs opacity-60">{t("settings.evidence", { q: mem.evidence_quote })}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <label className="flex min-h-11 cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      className="toggle toggle-sm toggle-primary"
                      aria-label={t("settings.use_memory", { name: mem.content })}
                      checked={mem.active}
                      disabled={toggleMemory.isPending}
                      onChange={(e) => toggleMemory.mutate({ path: { id: mem.id }, body: { active: e.target.checked } })}
                    />
                    {mem.active ? t("settings.enabled") : t("settings.disabled")}
                  </label>
                  <button
                    type="button"
                    disabled={deleteMemory.isPending}
                    onClick={async () => {
                      if (await confirmDelete(t("settings.delete_memory"), mem.content)) deleteMemory.mutate({ path: { id: mem.id } });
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

      <section id="backup" tabIndex={-1} className="card card-border bg-card space-y-4">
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
        </div>
        <p className="text-sm">{t("settings.restore_offline")}</p>
        {backupNotice && <p role="status" className="text-sm text-primary">{backupNotice}</p>}
      </section>

      <section id="family" tabIndex={-1} className="card card-border bg-card space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 max-w-full space-y-1.5">
            <h2 className="font-bold text-lg">{t("settings.members_title")}</h2>
            {familyQuery.isError && loadError}
            {((editingFamilyName && renameFamily.isError) || exitFamily.isError) && saveError}
            {family ? (
              editingFamilyName && family.role === "owner" ? (
                <form
                  className="flex flex-wrap items-center gap-1.5"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (canRenameFamily) submitFamilyName();
                  }}
                >
                  <input
                    type="text"
                    aria-label={t("family.name_label")}
                    autoComplete="off"
                    value={familyNameDraft}
                    onChange={(e) => setFamilyNameDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Escape" && !e.nativeEvent.isComposing) setEditingFamilyName(false);
                    }}
                    maxLength={60}
                    autoFocus
                    className="input input-sm w-full sm:w-44"
                  />
                  <button
                    type="submit"
                    aria-label={t("family.rename")}
                    disabled={!canRenameFamily}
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
                </form>
              ) : (
                <p className="text-sm opacity-70 flex items-center gap-1.5">
                  <span>{family.name}</span>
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
            ) : familyQuery.isSuccess && (
              <p className="text-sm opacity-70">{t("family.none")}</p>
            )}
          </div>
          {family && (
            <button
              type="button"
              disabled={exitFamily.isPending}
              onClick={async () => {
                const confirmed = await ask({
                  eyebrow: t("family.exit"),
                  title: t("family.exit_confirm_title"),
                  message: t("family.exit_confirm_message"),
                  confirmLabel: t("family.exit"),
                  destructive: true
                });
                if (confirmed) exitFamily.mutate({});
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
                <div className="flex flex-wrap items-center gap-3">
                  <MemberAvatar
                    memberId={m.id}
                    avatarStyle={m.avatar_style}
                    avatarSeed={m.avatar_seed}
                    className="h-9 w-9 shrink-0"
                  />
                  <div className="min-w-0 flex-1 basis-36">
                    <p className="font-medium leading-tight flex flex-wrap items-center gap-2">
                      <span>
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
                    <p className="text-xs opacity-60">{m.email}</p>
                  </div>
                  {isMe && (
                    <button
                      type="button"
                      aria-expanded={avatarPickerOpen}
                      onClick={() => setAvatarPickerOpen((v) => !v)}
                      className="btn btn-xs btn-outline rounded-full shrink-0"
                    >
                      {avatarPickerOpen ? t("common.collapse") : t("settings.change_avatar")}
                    </button>
                  )}
                </div>
                {isMe && avatarPickerOpen && (
                  <div className="space-y-2 sm:pl-12">
                    <div className="flex flex-wrap items-center gap-2">
                      {avatarBatch.map((c) => {
                        const selected =
                          me?.avatar_style === c.style && me?.avatar_seed === c.seed;
                        return (
                          <button
                            key={`${c.style}-${c.seed}`}
                            type="button"
                            aria-label={t("login.avatar", { style: c.style })}
                            aria-pressed={selected}
                            disabled={setAvatar.isPending}
                            onClick={() => setAvatar.mutate({ body: { avatar_style: c.style, avatar_seed: c.seed } })}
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
                onClick={() => createInvitation.mutate({ body: { expires_in_hours: null } })}
                className="btn btn-sm btn-primary rounded-full"
              >
                {t("family.invite_create")}
              </button>
              <button
                type="button"
                disabled={createInvitation.isPending}
                onClick={() => createInvitation.mutate({ body: { expires_in_hours: 168 } })}
                className="btn btn-sm btn-outline rounded-full"
              >
                {t("family.invite_create_7d")}
              </button>
            </div>
            {invitationsQuery.isError && loadError}
            {(createInvitation.isError || revokeInvitation.isError) && saveError}
            {invitationsQuery.isSuccess && invitationsQuery.data.invitations.length === 0 ? (
              <p className="text-sm opacity-65">{t("family.invite_empty")}</p>
            ) : (
              <ul className="text-sm space-y-1">
                {invitationsQuery.data?.invitations.map((inv) => (
                  <li key={inv.id} className="flex items-center gap-2 flex-wrap">
                    <code className="min-w-0 w-full text-xs opacity-80 break-all sm:flex-1">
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
                    {(inv.created_by === user?.id || family.role === "owner") && (
                      <button
                        type="button"
                        disabled={revokeInvitation.isPending}
                        onClick={async () => {
                          const confirmed = await ask({
                            title: t("family.revoke_title"),
                            message: t("family.revoke_message"),
                            confirmLabel: t("family.invite_revoke"),
                            destructive: true
                          });
                          if (confirmed) revokeInvitation.mutate({ path: { id: inv.id } });
                        }}
                        className="btn btn-xs btn-ghost text-error"
                      >
                        {t("family.invite_revoke")}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {inviteNotice && <p role="status" className="text-xs text-primary">{inviteNotice}</p>}
          </div>
        )}
      </section>

      {confirmDialog}
    </div>
  );
}
