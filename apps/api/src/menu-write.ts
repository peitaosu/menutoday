import { and, eq } from "drizzle-orm";
import { ulid } from "ulid";
import { mealPlans, menus, menuVersions, type AppDb } from "@menu-today/db";
import type {
  MealSlot,
  MenuDetail,
  MenuSwapInput,
  MenuUpdateInput,
  NutritionLookupContext,
  RecommendationReason
} from "@menu-today/domain";
import {
  buildMenuVersionSnapshot,
  loadMenuDetailByDate,
  loadSettingsRow,
  type AppRuntime,
  type FamilyContext
} from "./context.js";

type MenuChange =
  | ({ kind: "edit" } & MenuUpdateInput)
  | { kind: "pin" | "delete"; updated_at: string }
  | (Pick<MenuSwapInput, "slot" | "replace_recipe_id" | "updated_at"> & {
      kind: "swap";
      replacementId: string;
      reasons: RecommendationReason[];
    });

export type MenuWriteError =
  | { error: "not_found" }
  | { error: "conflict"; current: MenuDetail | null };

export function findMenuRow(db: AppDb, familyId: string, date: string) {
  return db
    .select()
    .from(menus)
    .where(and(eq(menus.familyId, familyId), eq(menus.date, date)))
    .get();
}

export function checkMenuRevision(
  db: AppDb,
  ctx: FamilyContext,
  date: string,
  change: Pick<MenuChange, "kind" | "updated_at">
): { row: typeof menus.$inferSelect | undefined } | MenuWriteError {
  const row = findMenuRow(db, ctx.familyId, date);
  if (!row && change.kind !== "edit") return { error: "not_found" };
  if (row?.updatedAt !== change.updated_at) {
    const { settings } = loadSettingsRow(db, ctx.familyId);
    const current = loadMenuDetailByDate(db, date, settings, ctx.familyId, ctx.visibleUserIds);
    return { error: "conflict", current };
  }
  return { row };
}

export function ensureMenuVersion(
  db: AppDb,
  ctx: FamilyContext,
  detail: MenuDetail,
  nutCtx: NutritionLookupContext,
  now: string
) {
  const existing = db
    .select({ id: menuVersions.id })
    .from(menuVersions)
    .where(and(eq(menuVersions.menuId, detail.id), eq(menuVersions.version, detail.current_version)))
    .get();
  if (existing) return existing.id;

  const id = ulid();
  const snapshot = buildMenuVersionSnapshot(db, detail, ctx.visibleUserIds, nutCtx);
  db.insert(menuVersions)
    .values({
      id,
      menuId: detail.id,
      version: detail.current_version,
      snapshot: JSON.stringify(snapshot),
      createdBy: ctx.member.id,
      createdAt: now
    })
    .run();
  return id;
}

function replaceSlots(db: AppDb, menuId: string, slots: NonNullable<MenuUpdateInput["slots"]>) {
  for (const slot of Object.keys(slots) as MealSlot[]) {
    const items = slots[slot];
    if (!items) continue;
    db.delete(mealPlans)
      .where(and(eq(mealPlans.menuId, menuId), eq(mealPlans.slot, slot)))
      .run();
    const seen = new Set<string>();
    for (const [sort, item] of items.entries()) {
      if (seen.has(item.recipe_id)) continue;
      seen.add(item.recipe_id);
      db.insert(mealPlans)
        .values({
          id: ulid(),
          menuId,
          slot,
          recipeId: item.recipe_id,
          sort,
          servingsOverride: item.servings_override ?? null,
          reasons: JSON.stringify(item.reasons ?? [])
        })
        .run();
    }
  }
}

export function createMenuWriter({ db, sqlite }: AppRuntime) {
  let lastDeletedRevision = 0;
  return sqlite.transaction((
    ctx: FamilyContext,
    date: string,
    change: MenuChange,
    nutrition?: NutritionLookupContext
  ): { menu: MenuDetail | null } | MenuWriteError => {
    const state = checkMenuRevision(db, ctx, date, change);
    if ("error" in state) return state;
    const existing = state.row;
    const menuId = existing?.id ?? ulid();
    if (change.kind === "delete") {
      db.delete(menus).where(eq(menus.id, menuId)).run();
      lastDeletedRevision = Math.max(lastDeletedRevision, Date.parse(change.updated_at));
      return { menu: null };
    }

    if (change.kind === "swap") {
      const result = db.update(mealPlans)
        .set({ recipeId: change.replacementId, reasons: JSON.stringify(change.reasons) })
        .where(and(
          eq(mealPlans.menuId, menuId),
          eq(mealPlans.slot, change.slot),
          eq(mealPlans.recipeId, change.replace_recipe_id)
        ))
        .run();
      if (!result.changes) return { error: "not_found" };
    }

    const previous = existing ? Date.parse(existing.updatedAt) : lastDeletedRevision;
    const now = new Date(Math.max(Date.now(), previous + 1)).toISOString();
    const revision = { updatedAt: now, updatedBy: ctx.member.id };
    const servingsScale = change.kind === "edit" ? change.servings_scale : undefined;
    if (existing) {
      const update = change.kind === "pin"
        ? { status: "pinned", pinnedAt: existing.pinnedAt ?? now }
        : { currentVersion: existing.currentVersion + 1, servingsScale };
      db.update(menus).set({ ...update, ...revision }).where(eq(menus.id, menuId)).run();
    } else {
      db.insert(menus).values({ id: menuId, familyId: ctx.familyId, date, servingsScale, ...revision }).run();
    }
    if (change.kind === "edit" && change.slots) replaceSlots(db, menuId, change.slots);

    const { settings } = loadSettingsRow(db, ctx.familyId);
    const menu = loadMenuDetailByDate(db, date, settings, ctx.familyId, ctx.visibleUserIds, nutrition)!;
    if (menu.status === "pinned") ensureMenuVersion(db, ctx, menu, nutrition!, now);
    return { menu };
  }).immediate;
}
