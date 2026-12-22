import {
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex
} from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";
import { AVATAR_STYLES } from "@menu-today/domain";

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: integer("email_verified", { mode: "boolean" })
    .notNull()
    .default(false),
  image: text("image"),
  avatarStyle: text("avatar_style", { enum: AVATAR_STYLES }),
  avatarSeed: text("avatar_seed"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull()
});

export const families = sqliteTable("families", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  createdBy: text("created_by").references(() => users.id, {
    onDelete: "set null"
  }),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull()
});

export const familyMembers = sqliteTable(
  "family_members",
  {
    familyId: text("family_id")
      .notNull()
      .references(() => families.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["owner", "member"] }).notNull(),
    joinedAt: text("joined_at").notNull()
  },
  (table) => [uniqueIndex("family_members_user_id_uidx").on(table.userId)]
);

export const invitations = sqliteTable(
  "invitations",
  {
    id: text("id").primaryKey(),
    familyId: text("family_id")
      .notNull()
      .references(() => families.id, { onDelete: "cascade" }),
    token: text("token").notNull().unique(),
    createdBy: text("created_by").references(() => users.id, {
      onDelete: "set null"
    }),
    expiresAt: text("expires_at"),
    revokedAt: text("revoked_at"),
    createdAt: text("created_at").notNull()
  },
  (table) => [index("invitations_family_id_idx").on(table.familyId)]
);

export const sessions = sqliteTable("sessions", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  token: text("token").notNull().unique(),
  expiresAt: text("expires_at").notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull()
});

export const accounts = sqliteTable(
  "accounts",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    password: text("password"),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    accessTokenExpiresAt: text("access_token_expires_at"),
    refreshTokenExpiresAt: text("refresh_token_expires_at"),
    scope: text("scope"),
    idToken: text("id_token"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull()
  },
  (table) => [
    uniqueIndex("accounts_provider_account_uidx").on(
      table.providerId,
      table.accountId
    )
  ]
);

export const verifications = sqliteTable(
  "verifications",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: text("expires_at").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull()
  },
  (table) => [index("verifications_identifier_idx").on(table.identifier)]
);

export const nutritions = sqliteTable("nutritions", {
  id: text("id").primaryKey(),
  name: text("name").notNull().unique(),
  kcal: real("kcal").notNull(),
  protein: real("protein"),
  carbs: real("carbs"),
  fat: real("fat"),
  sodiumMg: real("sodium_mg"),
  edibleRatio: real("edible_ratio").notNull().default(1.0),
  rehydrationFactor: real("rehydration_factor").notNull().default(1.0),
  densityGPerMl: real("density_g_per_ml"),
  perPieceG: real("per_piece_g"),
  sourceCode: text("source_code").notNull(),
  sourceUrl: text("source_url").notNull()
});

export const canonicalFoods = sqliteTable("canonical_foods", {
  id: text("id").primaryKey(),
  name: text("name").notNull().unique(),
  pagodaGroup: text("pagoda_group").notNull(),
  allergenGroups: text("allergen_groups").notNull().default("[]"),
  nutritionId: text("nutrition_id").references(() => nutritions.id, {
    onDelete: "set null"
  }),
  marketAisle: text("market_aisle").notNull().default("other"),
  defaultState: text("default_state").notNull().default("raw")
});

export const foodAliases = sqliteTable(
  "food_aliases",
  {
    alias: text("alias").primaryKey(),
    foodId: text("food_id")
      .notNull()
      .references(() => canonicalFoods.id, { onDelete: "cascade" }),
    source: text("source").notNull(),
    unitName: text("unit_name"),
    gramsPerUnit: real("grams_per_unit"),
    inputState: text("input_state"),
    createdBy: text("created_by").references(() => users.id, {
      onDelete: "set null"
    }),
    createdAt: text("created_at").notNull()
  },
  (table) => [index("food_aliases_food_id_idx").on(table.foodId)]
);

export const pantry = sqliteTable(
  "pantry",
  {
    id: text("id").primaryKey(),
    ownerUserId: text("owner_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    foodId: text("food_id").references(() => canonicalFoods.id, {
      onDelete: "set null"
    }),
    name: text("name").notNull(),
    grams: real("grams"),
    updatedAt: text("updated_at").notNull()
  },
  (table) => [
    uniqueIndex("pantry_owner_food_uidx")
      .on(table.ownerUserId, table.foodId)
      .where(sql`${table.foodId} IS NOT NULL`)
  ]
);

export const recipes = sqliteTable(
  "recipes",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    dishRole: text("dish_role").notNull(),
    isAlcoholic: integer("is_alcoholic").notNull().default(0),
    prepMinutes: integer("prep_minutes"),
    cookMinutes: integer("cook_minutes"),
    servings: integer("servings").notNull().default(2),
    seasons: text("seasons").notNull().default("[]"),
    tags: text("tags").notNull().default("[]"),
    favorite: integer("favorite").notNull().default(0),
    payload: text("payload").notNull(),
    sourceName: text("source_name"),
    sourceUrl: text("source_url"),
    sourceRaw: text("source_raw"),
    ownerUserId: text("owner_user_id").references(() => users.id, {
      onDelete: "cascade"
    }),
    seedKey: text("seed_key").unique(),
    createdBy: text("created_by").references(() => users.id, {
      onDelete: "set null"
    }),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull()
  },
  (table) => [
    index("recipes_name_idx").on(table.name),
    index("recipes_dish_role_idx").on(table.dishRole),
    index("recipes_cook_minutes_idx").on(table.cookMinutes),
    index("recipes_favorite_idx").on(table.favorite)
  ]
);

export const recipeIngredients = sqliteTable(
  "recipe_ingredients",
  {
    id: text("id").primaryKey(),
    recipeId: text("recipe_id")
      .notNull()
      .references(() => recipes.id, { onDelete: "cascade" }),
    sort: integer("sort").notNull().default(0),
    foodId: text("food_id").references(() => canonicalFoods.id, {
      onDelete: "set null"
    }),
    rawName: text("raw_name").notNull(),
    rawAmountText: text("raw_amount_text").notNull().default(""),
    rawUnit: text("raw_unit").notNull().default(""),
    grams: real("grams"),
    inputState: text("input_state").notNull().default("raw"),
    kcalPer100gOverride: real("kcal_per_100g_override"),
    groupLabel: text("group_label"),
    optional: integer("optional").notNull().default(0)
  },
  (table) => [
    index("recipe_ingredients_recipe_sort_idx").on(table.recipeId, table.sort),
    index("recipe_ingredients_food_id_idx").on(table.foodId)
  ]
);

export const recipePhotos = sqliteTable(
  "recipe_photos",
  {
    id: text("id").primaryKey(),
    recipeId: text("recipe_id")
      .notNull()
      .references(() => recipes.id, { onDelete: "cascade" }),
    webpPath: text("webp_path").notNull(),
    thumbPath: text("thumb_path").notNull(),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    sha256: text("sha256").notNull(),
    sort: integer("sort").notNull().default(0)
  },
  (table) => [
    index("recipe_photos_recipe_sort_idx").on(table.recipeId, table.sort)
  ]
);

export const menus = sqliteTable(
  "menus",
  {
    id: text("id").primaryKey(),
    familyId: text("family_id")
      .notNull()
      .references(() => families.id, { onDelete: "cascade" }),
    date: text("date").notNull(),
    status: text("status").notNull().default("draft"),
    currentVersion: integer("current_version").notNull().default(1),
    servingsScale: real("servings_scale").notNull().default(1.0),
    pinnedAt: text("pinned_at"),
    updatedBy: text("updated_by").references(() => users.id, {
      onDelete: "set null"
    }),
    updatedAt: text("updated_at").notNull()
  },
  (table) => [uniqueIndex("menus_family_date_uidx").on(table.familyId, table.date)]
);

export const mealPlans = sqliteTable(
  "meal_plans",
  {
    id: text("id").primaryKey(),
    menuId: text("menu_id")
      .notNull()
      .references(() => menus.id, { onDelete: "cascade" }),
    slot: text("slot").notNull(),
    recipeId: text("recipe_id")
      .notNull()
      .references(() => recipes.id, { onDelete: "cascade" }),
    sort: integer("sort").notNull().default(0),
    servingsOverride: real("servings_override"),
    reasons: text("reasons").notNull().default("[]")
  },
  (table) => [
    uniqueIndex("meal_plans_menu_slot_recipe_uidx").on(
      table.menuId,
      table.slot,
      table.recipeId
    )
  ]
);

export const menuVersions = sqliteTable(
  "menu_versions",
  {
    id: text("id").primaryKey(),
    menuId: text("menu_id")
      .notNull()
      .references(() => menus.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    snapshot: text("snapshot").notNull(),
    createdBy: text("created_by").references(() => users.id, {
      onDelete: "set null"
    }),
    createdAt: text("created_at").notNull()
  },
  (table) => [
    uniqueIndex("menu_versions_menu_version_uidx").on(
      table.menuId,
      table.version
    )
  ]
);

export const shares = sqliteTable(
  "shares",
  {
    token: text("token").primaryKey(),
    menuVersionId: text("menu_version_id")
      .notNull()
      .references(() => menuVersions.id, { onDelete: "cascade" }),
    expiresAt: text("expires_at"),
    revokedAt: text("revoked_at"),
    createdBy: text("created_by").references(() => users.id, {
      onDelete: "set null"
    }),
    createdAt: text("created_at").notNull()
  },
  (table) => [index("shares_menu_version_id_idx").on(table.menuVersionId)]
);

export const shoppingChecks = sqliteTable(
  "shopping_checks",
  {
    familyId: text("family_id")
      .notNull()
      .references(() => families.id, { onDelete: "cascade" }),
    date: text("date").notNull(),
    foodKey: text("food_key").notNull(),
    checked: integer("checked").notNull().default(0),
    clientTs: integer("client_ts").notNull().default(0),
    updatedBy: text("updated_by").references(() => users.id, {
      onDelete: "set null"
    }),
    updatedAt: text("updated_at").notNull()
  },
  (table) => [
    primaryKey({
      columns: [table.familyId, table.date, table.foodKey]
    })
  ]
);

export const logBatches = sqliteTable(
  "log_batches",
  {
    requestId: text("request_id").primaryKey(),
    scope: text("scope").notNull(),
    fingerprint: text("fingerprint").notNull(),
    responseBody: text("response_body").notNull(),
    createdAt: text("created_at").notNull()
  },
  (table) => [index("log_batches_created_at_idx").on(table.createdAt)]
);

export const mealLogs = sqliteTable(
  "meal_logs",
  {
    id: text("id").primaryKey(),
    ownerUserId: text("owner_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    requestId: text("request_id").references(() => logBatches.requestId, {
      onDelete: "set null"
    }),
    memberId: text("member_id").references(() => users.id, {
      onDelete: "set null"
    }),
    name: text("name").notNull(),
    recipeId: text("recipe_id").references(() => recipes.id, {
      onDelete: "set null"
    }),
    date: text("date").notNull(),
    meal: text("meal").notNull(),
    servingsEaten: real("servings_eaten").notNull().default(1.0),
    rating: integer("rating"),
    note: text("note"),
    nutritionSnapshot: text("nutrition_snapshot"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull()
  },
  (table) => [
    index("meal_logs_date_meal_idx").on(table.date, table.meal),
    index("meal_logs_recipe_date_idx").on(table.recipeId, table.date)
  ]
);

export const drafts = sqliteTable("drafts", {
  id: text("id").primaryKey(),
  ownerUserId: text("owner_user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  kind: text("kind").notNull().default("recipe_idea"),
  name: text("name").notNull(),
  narration: text("narration"),
  sourceUrl: text("source_url"),
  payload: text("payload"),
  createdBy: text("created_by").references(() => users.id, {
    onDelete: "set null"
  }),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull()
});

export const memories = sqliteTable("memories", {
  id: text("id").primaryKey(),
  ownerUserId: text("owner_user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  content: text("content").notNull(),
  evidenceQuote: text("evidence_quote").notNull(),
  active: integer("active").notNull().default(1),
  createdBy: text("created_by").references(() => users.id, {
    onDelete: "set null"
  }),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull()
});

export const settings = sqliteTable("settings", {
  familyId: text("family_id")
    .primaryKey()
    .references(() => families.id, { onDelete: "cascade" }),
  payload: text("payload").notNull(),
  updatedBy: text("updated_by").references(() => users.id, {
    onDelete: "set null"
  }),
  updatedAt: text("updated_at").notNull()
});

export const jobRuns = sqliteTable(
  "job_runs",
  {
    jobName: text("job_name").notNull(),
    runKey: text("run_key").notNull(),
    ranAt: text("ran_at").notNull(),
    status: text("status").notNull(),
    detail: text("detail")
  },
  (table) => [primaryKey({ columns: [table.jobName, table.runKey] })]
);
