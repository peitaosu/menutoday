import crypto from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import { and, asc, desc, eq, inArray, isNull, or } from "drizzle-orm";
import type Database from "better-sqlite3";
import {
  canonicalFoods,
  familyMembers,
  foodAliases,
  mealLogs,
  mealPlans,
  menus,
  menuVersions,
  nutritions,
  pantry,
  recipeIngredients,
  recipePhotos,
  recipes,
  settings as settingsTable,
  shares,
  shoppingChecks,
  type AppDb
} from "@menu-today/db";
import {
  buildShoppingGroups,
  computeDayBalanceSummary,
  DEFAULT_SETTINGS,
  estimateRecipeNutrition,
  SettingsPayloadSchema,
  type ApiError,
  type CanonicalFood,
  type DishRole,
  type ErrorCode,
  type FoodAlias,
  type IngredientState,
  type MealPlanItem,
  type MenuDetail,
  type MenuVersionSnapshot,
  type NutritionLookupContext,
  type NutritionRow,
  type RecipeDetail,
  type RecipePayload,
  type RecipeSummary,
  type RecommendationCandidate,
  type RecommendationReason,
  type SettingsPayload,
  type SnapshotDish,
  type StoredShoppingCheck
} from "@menu-today/domain";
import type {
  CaptureLlmCaller,
  CaptureSessionStore
} from "@menu-today/domain/capture";
import type { AppAuth, AuthMember } from "./auth.js";
import { getSessionMember } from "./auth.js";

export interface AppRuntime {
  db: AppDb;
  sqlite: Database.Database;
  auth: AppAuth;
  photosDir: string;
  dbPath: string;
  captureSessions: CaptureSessionStore;
  llmFetchImpl?: CaptureLlmCaller;
}

export function sendApiError(
  reply: FastifyReply,
  status: number,
  code: ErrorCode,
  message: string,
  extra?: Pick<ApiError, "field" | "current">
): FastifyReply {
  const payload: ApiError = {
    code,
    message,
    ...extra
  };
  return reply.status(status).send(payload);
}

export async function requireMember(
  auth: AppAuth,
  req: FastifyRequest,
  reply: FastifyReply
): Promise<AuthMember | null> {
  const member = await getSessionMember(auth, req);
  if (!member) {
    sendApiError(reply, 401, "UNAUTHORIZED", "Authentication required.");
    return null;
  }
  return member;
}

export function getFamilyMembership(
  db: AppDb,
  userId: string
): { familyId: string; role: "owner" | "member" } | null {
  const row = db
    .select({ familyId: familyMembers.familyId, role: familyMembers.role })
    .from(familyMembers)
    .where(eq(familyMembers.userId, userId))
    .get();
  if (!row) return null;
  return { familyId: row.familyId, role: row.role };
}

export function getVisibleUserIds(db: AppDb, familyId: string): string[] {
  const rows = db
    .select({ userId: familyMembers.userId })
    .from(familyMembers)
    .where(eq(familyMembers.familyId, familyId))
    .all();
  return rows.map((r) => r.userId);
}

export interface FamilyContext {
  member: AuthMember;
  familyId: string;
  role: "owner" | "member";
  visibleUserIds: string[];
}

export async function requireFamilyMember(
  auth: AppAuth,
  db: AppDb,
  req: FastifyRequest,
  reply: FastifyReply
): Promise<FamilyContext | null> {
  const member = await requireMember(auth, req, reply);
  if (!member) return null;

  const membership = getFamilyMembership(db, member.id);
  if (!membership) {
    sendApiError(
      reply,
      403,
      "FAMILY_REQUIRED",
      "Create or join a family before using this endpoint."
    );
    return null;
  }
  return {
    member,
    familyId: membership.familyId,
    role: membership.role,
    visibleUserIds: getVisibleUserIds(db, membership.familyId)
  };
}

export function canonicalizeJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalizeJson(v)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a.localeCompare(b)
  );
  return `{${entries
    .map(([k, v]) => `${JSON.stringify(k)}:${canonicalizeJson(v)}`)
    .join(",")}}`;
}

export function computePayloadFingerprint(value: unknown): string {
  return crypto
    .createHash("sha256")
    .update(canonicalizeJson(value))
    .digest("hex");
}

export function checkIdempotencyReplay(
  sqlite: Database.Database,
  requestId: string,
  scope: string,
  fingerprint: string
): { status: "new" } | { status: "replay"; body: unknown } | { status: "conflict" } {
  const row = sqlite
    .prepare(
      "SELECT scope, fingerprint, response_body FROM log_batches WHERE request_id = ?"
    )
    .get(requestId) as
    | { scope: string; fingerprint: string; response_body: string }
    | undefined;

  if (!row) return { status: "new" };
  if (row.scope !== scope || row.fingerprint !== fingerprint) {
    return { status: "conflict" };
  }
  return { status: "replay", body: JSON.parse(row.response_body) };
}

export function storeIdempotencyResult(
  sqlite: Database.Database,
  requestId: string,
  scope: string,
  fingerprint: string,
  responseBody: unknown
): void {
  sqlite
    .prepare(
      `
      INSERT INTO log_batches (request_id, scope, fingerprint, response_body, created_at)
      VALUES (?, ?, ?, ?, ?)
      `
    )
    .run(
      requestId,
      scope,
      fingerprint,
      JSON.stringify(responseBody),
      new Date().toISOString()
    );
}

export function loadSettingsRow(
  db: AppDb,
  familyId: string
): {
  settings: SettingsPayload;
  updatedAt: string;
} {
  const row = db
    .select()
    .from(settingsTable)
    .where(eq(settingsTable.familyId, familyId))
    .get();
  if (!row) {
    return { settings: DEFAULT_SETTINGS, updatedAt: new Date().toISOString() };
  }
  return {
    settings: SettingsPayloadSchema.parse(JSON.parse(row.payload)),
    updatedAt: row.updatedAt
  };
}

export function loadNutritionContext(db: AppDb): NutritionLookupContext {
  const foodRows = db.select().from(canonicalFoods).all();
  const nutRows = db.select().from(nutritions).all();
  const aliasRows = db.select().from(foodAliases).all();

  const foodsById = new Map<string, CanonicalFood>();
  for (const f of foodRows) {
    foodsById.set(f.id, {
      id: f.id,
      name: f.name,
      pagoda_group: f.pagodaGroup as CanonicalFood["pagoda_group"],
      allergen_groups: JSON.parse(f.allergenGroups),
      nutrition_id: f.nutritionId,
      market_aisle: f.marketAisle as CanonicalFood["market_aisle"],
      default_state: f.defaultState as IngredientState
    });
  }

  const nutritionsById = new Map<string, NutritionRow>();
  for (const n of nutRows) {
    nutritionsById.set(n.id, {
      id: n.id,
      name: n.name,
      kcal: n.kcal,
      protein: n.protein,
      carbs: n.carbs,
      fat: n.fat,
      sodium_mg: n.sodiumMg,
      edible_ratio: n.edibleRatio,
      rehydration_factor: n.rehydrationFactor,
      density_g_per_ml: n.densityGPerMl,
      per_piece_g: n.perPieceG,
      source_code: n.sourceCode,
      source_url: n.sourceUrl
    });
  }

  const aliasesByFoodAndUnit = new Map<string, FoodAlias>();
  for (const a of aliasRows) {
    if (a.unitName && a.gramsPerUnit) {
      aliasesByFoodAndUnit.set(
        `${a.foodId}:${a.unitName.trim().toLowerCase()}`,
        {
          alias: a.alias,
          food_id: a.foodId,
          source: a.source as FoodAlias["source"],
          unit_name: a.unitName,
          grams_per_unit: a.gramsPerUnit,
          input_state: (a.inputState as IngredientState | null) ?? null,
          created_by: a.createdBy,
          created_at: a.createdAt
        }
      );
    }
  }

  return { foodsById, nutritionsById, aliasesByFoodAndUnit };
}

export function resolveFoodIdForRawName(db: AppDb, rawName: string): string | null {
  const normalized = rawName.trim().toLowerCase();
  if (!normalized) return null;

  const exactAlias = db
    .select({ foodId: foodAliases.foodId })
    .from(foodAliases)
    .where(eq(foodAliases.alias, normalized))
    .get();
  if (exactAlias) return exactAlias.foodId;

  const exactFood = db
    .select({ id: canonicalFoods.id })
    .from(canonicalFoods)
    .where(eq(canonicalFoods.name, rawName.trim()))
    .get();
  return exactFood?.id ?? null;
}

export function loadRecipeSummaryMap(
  db: AppDb,
  ids: string[],
  visibleUserIds?: string[]
): Map<string, RecipeSummary> {
  const map = new Map<string, RecipeSummary>();
  if (ids.length === 0) return map;

  const scopeCondition =
    visibleUserIds && visibleUserIds.length > 0
      ? and(
          inArray(recipes.id, ids),
          or(
            isNull(recipes.ownerUserId),
            inArray(recipes.ownerUserId, visibleUserIds)
          )
        )
      : inArray(recipes.id, ids);

  const rows = db.select().from(recipes).where(scopeCondition).all();

  const photoRows = db
    .select()
    .from(recipePhotos)
    .where(inArray(recipePhotos.recipeId, ids))
    .orderBy(asc(recipePhotos.sort))
    .all();

  const coverMap = new Map<string, string>();
  for (const p of photoRows) {
    if (!coverMap.has(p.recipeId)) {
      coverMap.set(p.recipeId, p.thumbPath);
    }
  }

  for (const r of rows) {
    map.set(r.id, {
      id: r.id,
      read_only: r.ownerUserId === null,
      name: r.name,
      description: r.description,
      dish_role: r.dishRole as DishRole,
      is_alcoholic: r.isAlcoholic === 1,
      prep_minutes: r.prepMinutes,
      cook_minutes: r.cookMinutes,
      servings: r.servings,
      seasons: JSON.parse(r.seasons),
      tags: JSON.parse(r.tags),
      favorite: r.favorite === 1,
      source_name: r.sourceName,
      source_url: r.sourceUrl,
      cover_thumb: coverMap.get(r.id) ?? null,
      updated_at: r.updatedAt
    });
  }

  return map;
}

export function loadRecipeDetail(
  db: AppDb,
  recipeId: string,
  nutCtx?: NutritionLookupContext,
  visibleUserIds?: string[]
): RecipeDetail | null {
  const scopeCondition =
    visibleUserIds && visibleUserIds.length > 0
      ? and(
          eq(recipes.id, recipeId),
          or(
            isNull(recipes.ownerUserId),
            inArray(recipes.ownerUserId, visibleUserIds)
          )
        )
      : eq(recipes.id, recipeId);
  const row = db.select().from(recipes).where(scopeCondition).get();
  if (!row) return null;

  const ctx = nutCtx ?? loadNutritionContext(db);
  const ingRows = db
    .select()
    .from(recipeIngredients)
    .where(eq(recipeIngredients.recipeId, recipeId))
    .orderBy(asc(recipeIngredients.sort))
    .all();

  const photoRows = db
    .select()
    .from(recipePhotos)
    .where(eq(recipePhotos.recipeId, recipeId))
    .orderBy(asc(recipePhotos.sort))
    .all();

  const ingredients = ingRows.map((ing) => ({
    id: ing.id,
    recipe_id: ing.recipeId,
    sort: ing.sort,
    food_id: ing.foodId,
    food_name: ing.foodId ? (ctx.foodsById.get(ing.foodId)?.name ?? null) : null,
    raw_name: ing.rawName,
    raw_amount_text: ing.rawAmountText,
    raw_unit: ing.rawUnit,
    grams: ing.grams,
    input_state: ing.inputState as IngredientState,
    kcal_per_100g_override: ing.kcalPer100gOverride,
    group_label: ing.groupLabel,
    optional: ing.optional === 1
  }));

  const nutrition = estimateRecipeNutrition(
    ingredients,
    row.servings,
    row.servings,
    ctx
  );

  const payload = JSON.parse(row.payload) as RecipePayload;
  const photos = photoRows.map((p) => ({
    id: p.id,
    recipe_id: p.recipeId,
    webp_path: p.webpPath,
    thumb_path: p.thumbPath,
    width: p.width,
    height: p.height,
    sha256: p.sha256,
    sort: p.sort
  }));

  return {
    id: row.id,
    read_only: row.ownerUserId === null,
    name: row.name,
    description: row.description,
    dish_role: row.dishRole as DishRole,
    is_alcoholic: row.isAlcoholic === 1,
    prep_minutes: row.prepMinutes,
    cook_minutes: row.cookMinutes,
    servings: row.servings,
    seasons: JSON.parse(row.seasons),
    tags: JSON.parse(row.tags),
    favorite: row.favorite === 1,
    source_name: row.sourceName,
    source_url: row.sourceUrl,
    cover_thumb: photos[0]?.thumb_path ?? null,
    payload,
    ingredients,
    photos,
    nutrition: {
      complete: nutrition.complete,
      label: nutrition.label,
      coverage_ratio: nutrition.coverage_ratio,
      servings_basis: nutrition.servings_basis,
      kcal: nutrition.kcal,
      protein_g: nutrition.protein_g,
      carbs_g: nutrition.carbs_g,
      fat_g: nutrition.fat_g,
      sodium_mg: nutrition.sodium_mg,
      missing_ingredients: nutrition.missing_ingredients,
      sources: nutrition.sources
    },
    created_by: row.createdBy,
    created_at: row.createdAt,
    updated_at: row.updatedAt
  };
}

export function loadRecommendationCandidates(
  db: AppDb,
  nutCtx: NutritionLookupContext,
  visibleUserIds: string[]
): RecommendationCandidate[] {
  const recipeRows = db
    .select()
    .from(recipes)
    .where(
      or(
        isNull(recipes.ownerUserId),
        inArray(recipes.ownerUserId, visibleUserIds)
      )
    )
    .all();
  const ingRows = db
    .select()
    .from(recipeIngredients)
    .orderBy(asc(recipeIngredients.sort))
    .all();

  const ratingRows = db
    .select({
      recipeId: mealLogs.recipeId,
      rating: mealLogs.rating
    })
    .from(mealLogs)
    .where(inArray(mealLogs.ownerUserId, visibleUserIds))
    .all();

  const ratingAcc = new Map<string, { sum: number; count: number }>();
  for (const r of ratingRows) {
    if (r.recipeId && r.rating !== null) {
      const prev = ratingAcc.get(r.recipeId) ?? { sum: 0, count: 0 };
      prev.sum += r.rating;
      prev.count += 1;
      ratingAcc.set(r.recipeId, prev);
    }
  }

  const ingsByRecipe = new Map<string, typeof ingRows>();
  for (const ing of ingRows) {
    const list = ingsByRecipe.get(ing.recipeId) ?? [];
    list.push(ing);
    ingsByRecipe.set(ing.recipeId, list);
  }

  return recipeRows.map((r) => {
    const rIngs = (ingsByRecipe.get(r.id) ?? []).map((ing) => ({
      id: ing.id,
      food_id: ing.foodId,
      raw_name: ing.rawName,
      raw_amount_text: ing.rawAmountText,
      raw_unit: ing.rawUnit,
      grams: ing.grams,
      input_state: ing.inputState as IngredientState,
      kcal_per_100g_override: ing.kcalPer100gOverride,
      optional: ing.optional === 1
    }));

    const est = estimateRecipeNutrition(rIngs, r.servings, r.servings, nutCtx);
    const rate = ratingAcc.get(r.id);

    return {
      id: r.id,
      name: r.name,
      description: r.description,
      dish_role: r.dishRole as DishRole,
      is_alcoholic: r.isAlcoholic === 1,
      cook_minutes: r.cookMinutes,
      servings: r.servings,
      seasons: JSON.parse(r.seasons),
      tags: JSON.parse(r.tags),
      favorite: r.favorite === 1,
      avg_rating: rate && rate.count > 0 ? rate.sum / rate.count : null,
      ingredients: rIngs.map((i) => ({
        food_id: i.food_id,
        grams: i.grams,
        optional: i.optional
      })),
      nutrition: {
        complete: est.complete,
        label: est.label,
        coverage_ratio: est.coverage_ratio,
        servings_basis: est.servings_basis,
        kcal: est.kcal,
        protein_g: est.protein_g,
        carbs_g: est.carbs_g,
        fat_g: est.fat_g,
        sodium_mg: est.sodium_mg,
        missing_ingredients: est.missing_ingredients,
        sources: est.sources
      }
    };
  });
}

export function loadRecentRecipeIds(
  sqlite: Database.Database,
  date: string,
  avoidDays: number,
  familyId: string,
  visibleUserIds: string[]
): Set<string> {
  const result = new Set<string>();
  if (avoidDays <= 0) return result;

  const end = new Date(`${date}T00:00:00.000Z`);
  const start = new Date(end.getTime() - avoidDays * 86400000);
  const startDate = start.toISOString().slice(0, 10);

  const ownerPlaceholders = visibleUserIds.map(() => "?").join(", ");
  const logRows = sqlite
    .prepare(
      `
      SELECT DISTINCT recipe_id
      FROM meal_logs
      WHERE owner_user_id IN (${ownerPlaceholders}) AND recipe_id IS NOT NULL AND date >= ? AND date < ?
      `
    )
    .all(...visibleUserIds, startDate, date) as Array<{ recipe_id: string }>;

  for (const row of logRows) {
    result.add(row.recipe_id);
  }

  const menuRows = sqlite
    .prepare(
      `
      SELECT DISTINCT mp.recipe_id
      FROM meal_plans mp
      INNER JOIN menus m ON m.id = mp.menu_id
      WHERE m.family_id = ? AND m.status = 'pinned' AND m.date >= ? AND m.date < ?
      `
    )
    .all(familyId, startDate, date) as Array<{ recipe_id: string }>;

  for (const row of menuRows) {
    result.add(row.recipe_id);
  }

  return result;
}

export function loadMenuDetailByDate(
  db: AppDb,
  date: string,
  settings: SettingsPayload,
  familyId: string,
  visibleUserIds: string[],
  nutCtx?: NutritionLookupContext
): MenuDetail | null {
  const menuRow = db
    .select()
    .from(menus)
    .where(and(eq(menus.familyId, familyId), eq(menus.date, date)))
    .get();
  if (!menuRow) return null;

  const ctx = nutCtx ?? loadNutritionContext(db);
  const planRows = db
    .select()
    .from(mealPlans)
    .where(eq(mealPlans.menuId, menuRow.id))
    .orderBy(asc(mealPlans.sort))
    .all();

  const slots: MenuDetail["slots"] = {
    breakfast: [],
    lunch: [],
    dinner: []
  };

  const balanceInputs: Array<{
    candidate: RecommendationCandidate;
    servingsMultiplier: number;
  }> = [];

  for (const plan of planRows) {
    const detail = loadRecipeDetail(db, plan.recipeId, ctx, visibleUserIds);
    if (!detail) continue;

    const item: MealPlanItem = {
      id: plan.id,
      slot: plan.slot as MealPlanItem["slot"],
      recipe_id: detail.id,
      recipe_name: detail.name,
      dish_role: detail.dish_role,
      cook_minutes: detail.cook_minutes,
      servings: detail.servings,
      servings_override: plan.servingsOverride,
      cover_thumb: detail.cover_thumb,
      sort: plan.sort,
      reasons: JSON.parse(plan.reasons) as RecommendationReason[],
      nutrition: detail.nutrition
    };

    slots[item.slot].push(item);

    const multiplier =
      plan.servingsOverride !== null && detail.servings > 0
        ? plan.servingsOverride / detail.servings
        : menuRow.servingsScale;

    balanceInputs.push({
      candidate: {
        id: detail.id,
        name: detail.name,
        description: detail.description,
        dish_role: detail.dish_role,
        is_alcoholic: detail.is_alcoholic,
        cook_minutes: detail.cook_minutes,
        servings: detail.servings,
        seasons: detail.seasons,
        tags: detail.tags,
        favorite: detail.favorite,
        avg_rating: null,
        ingredients: detail.ingredients.map((i) => ({
          food_id: i.food_id,
          grams: i.grams,
          optional: i.optional
        })),
        nutrition: detail.nutrition
      },
      servingsMultiplier: multiplier
    });
  }

  const versionRows = db
    .select()
    .from(menuVersions)
    .where(eq(menuVersions.menuId, menuRow.id))
    .orderBy(desc(menuVersions.version))
    .all();

  let activeShare: MenuDetail["active_share"] = null;
  if (versionRows.length > 0) {
    const versionIds = versionRows.map((v) => v.id);
    const versionNumMap = new Map(versionRows.map((v) => [v.id, v.version]));
    const shareRows = db
      .select()
      .from(shares)
      .where(and(inArray(shares.menuVersionId, versionIds), isNull(shares.revokedAt)))
      .orderBy(desc(shares.createdAt))
      .all();

    const nowIso = new Date().toISOString();
    const valid = shareRows.find(
      (s) => s.expiresAt === null || s.expiresAt > nowIso
    );
    if (valid) {
      activeShare = {
        token: valid.token,
        menu_version: versionNumMap.get(valid.menuVersionId) ?? menuRow.currentVersion,
        expires_at: valid.expiresAt,
        created_at: valid.createdAt
      };
    }
  }

  return {
    id: menuRow.id,
    date: menuRow.date,
    status: menuRow.status as MenuDetail["status"],
    current_version: menuRow.currentVersion,
    servings_scale: menuRow.servingsScale,
    pinned_at: menuRow.pinnedAt,
    updated_by: menuRow.updatedBy,
    updated_at: menuRow.updatedAt,
    slots,
    balance: computeDayBalanceSummary(balanceInputs, ctx.foodsById, settings),
    active_share: activeShare
  };
}

export function buildMenuVersionSnapshot(
  db: AppDb,
  menuDetail: MenuDetail,
  visibleUserIds: string[],
  nutCtx?: NutritionLookupContext
): MenuVersionSnapshot {
  const ctx = nutCtx ?? loadNutritionContext(db);

  function toSnapshotDish(item: MealPlanItem): SnapshotDish {
    const detail = loadRecipeDetail(db, item.recipe_id, ctx, visibleUserIds);
    const multiplier =
      item.servings_override !== null && item.servings > 0
        ? item.servings_override / item.servings
        : menuDetail.servings_scale;

    return {
      recipe_id: item.recipe_id,
      name: item.recipe_name,
      dish_role: item.dish_role,
      prep_minutes: detail?.prep_minutes ?? null,
      cook_minutes: item.cook_minutes,
      servings: Math.round(item.servings * multiplier * 10) / 10,
      ingredients: (detail?.ingredients ?? []).map((ing) => ({
        ...ing,
        grams: ing.grams !== null ? Math.round(ing.grams * multiplier * 10) / 10 : null
      })),
      steps: detail?.payload.steps ?? [],
      photos: (detail?.photos ?? []).map((p) => ({
        webp_path: p.webp_path,
        thumb_path: p.thumb_path,
        width: p.width,
        height: p.height,
        sha256: p.sha256,
        sort: p.sort
      })),
      source_name: detail?.source_name ?? null,
      source_url: detail?.source_url ?? null,
      nutrition: item.nutrition
    };
  }

  const slots = {
    breakfast: menuDetail.slots.breakfast.map(toSnapshotDish),
    lunch: menuDetail.slots.lunch.map(toSnapshotDish),
    dinner: menuDetail.slots.dinner.map(toSnapshotDish)
  };

  const allDishes = [...slots.breakfast, ...slots.lunch, ...slots.dinner];
  const shoppingGroups = buildShoppingGroups({
    dishes: allDishes.map((d) => ({
      recipe_name: d.name,
      recipe_servings: d.servings,
      servings_override: d.servings,
      ingredients: d.ingredients
    })),
    servingsScale: 1,
    foodsById: ctx.foodsById,
    pantryFoodIds: new Set(),
    checksByKey: new Map()
  });

  return {
    menu_id: menuDetail.id,
    date: menuDetail.date,
    version: menuDetail.current_version,
    servings_scale: menuDetail.servings_scale,
    pinned_at: menuDetail.pinned_at ?? new Date().toISOString(),
    balance: menuDetail.balance,
    slots,
    shopping_groups: shoppingGroups
  };
}

export function loadShoppingForDate(
  db: AppDb,
  date: string,
  familyId: string,
  visibleUserIds: string[],
  nutCtx?: NutritionLookupContext
) {
  const ctx = nutCtx ?? loadNutritionContext(db);
  const menuRow = db
    .select()
    .from(menus)
    .where(and(eq(menus.familyId, familyId), eq(menus.date, date)))
    .get();
  if (!menuRow) {
    return {
      date,
      menu_id: null,
      servings_scale: 1,
      groups: []
    };
  }

  const planRows = db
    .select()
    .from(mealPlans)
    .where(eq(mealPlans.menuId, menuRow.id))
    .orderBy(asc(mealPlans.sort))
    .all();

  const dishes = [];
  for (const plan of planRows) {
    const detail = loadRecipeDetail(db, plan.recipeId, ctx, visibleUserIds);
    if (!detail) continue;
    dishes.push({
      recipe_name: detail.name,
      recipe_servings: detail.servings,
      servings_override: plan.servingsOverride,
      ingredients: detail.ingredients
    });
  }

  const pantryRows = db
    .select()
    .from(pantry)
    .where(inArray(pantry.ownerUserId, visibleUserIds))
    .all();
  const pantryFoodIds = new Set(
    pantryRows.map((p) => p.foodId).filter((id): id is string => id !== null)
  );

  const checkRows = db
    .select()
    .from(shoppingChecks)
    .where(and(eq(shoppingChecks.familyId, familyId), eq(shoppingChecks.date, date)))
    .all();
  const checksByKey = new Map<string, StoredShoppingCheck>();
  for (const c of checkRows) {
    checksByKey.set(c.foodKey, {
      food_key: c.foodKey,
      checked: c.checked === 1,
      client_ts: c.clientTs
    });
  }

  return {
    date,
    menu_id: menuRow.id,
    servings_scale: menuRow.servingsScale,
    groups: buildShoppingGroups({
      dishes,
      servingsScale: menuRow.servingsScale,
      foodsById: ctx.foodsById,
      pantryFoodIds,
      checksByKey
    })
  };
}
