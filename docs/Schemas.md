# Schemas — menutoday

Normative data and domain schema specification for `menutoday`, paired with
[Design.md](Design.md), [Architecture.md](Architecture.md), and [APIs.md](APIs.md).

## 1. Ownership and conventions

| Package path | Responsibility |
| --- | --- |
| `packages/domain/schemas` | Canonical Zod v4 schemas for enums, domain entities, JSON columns, capture payloads, and HTTP wire contracts |
| `packages/db/schema` | Drizzle ORM SQLite table definitions, indexes, foreign keys, and SQL migrations |
| `packages/db/search` | `recipes_fts` virtual table triggers and hybrid CJK token query builder |
| `packages/api-client` | Generated SDK, TanStack Query options, and client Zod schemas derived from `/api/openapi.json` |

Primitive and storage conventions:

| Type | SQLite affinity | Zod / wire representation | Rule |
| --- | --- | --- | --- |
| Entity ID | `TEXT` | `z.string().min(1)` | 26-character ULID for domain rows; Better Auth text IDs for auth rows |
| `LocalDate` | `TEXT` | `z.iso.date()` | Family calendar date `YYYY-MM-DD` evaluated in the family `settings.timezone` |
| `Timestamp` | `TEXT` | `z.iso.datetime()` | UTC ISO-8601 string `YYYY-MM-DDTHH:mm:ss.sssZ` |
| `ClientEpochMs` | `INTEGER` | `z.int().nonnegative()` | Monotonic client epoch milliseconds for commutative state merges |
| Boolean | `INTEGER` | `z.boolean()` | Stored as `0` or `1` with `CHECK (col IN (0, 1))` |
| Weight / nutrition | `REAL` | `z.number().nonnegative().nullable()` | Grams, milligrams, or kilocalories; unknown values are `null`, never `0` |
| Structured JSON | `TEXT` | Typed Zod object / array | Validated via Zod on read and write; `CHECK (json_valid(col))` |

Database engine configuration applied on every connection open:

```sql
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
```

Boot migration sequence in `packages/db`: set `PRAGMA foreign_keys = OFF` outside the
migration transaction so Drizzle table rebuilds succeed on referenced tables, run
`migrate()`, restore `PRAGMA foreign_keys = ON` in `finally`, and abort startup if
`PRAGMA foreign_key_check` returns any row.

## 2. Shared enums and taxonomies

### 2.1 Culinary roles and seed mapping

`DishRole` values: `meat`, `vegetable`, `mixed`, `soup`, `staple`, `cold_dish`, `dessert`,
`drink`, `condiment`.

| `DishRole` | Label | Meal-slot eligible | Notes |
| --- | --- | --- | --- |
| `meat` | 荤菜 | Yes | Poultry, livestock, fish, seafood, or egg main dishes |
| `vegetable` | 素菜 | Yes | Hot vegetable, mushroom, or tofu dishes |
| `mixed` | 荤素同炒 | Yes | Balanced meat-and-vegetable stir-fries or stews |
| `soup` | 汤羹 | Yes | Broths, clear soups, and thick soups |
| `staple` | 主食 | Yes | Rice, noodles, buns, dumplings, porridge, breakfast staples |
| `cold_dish` | 凉拌 | Yes | Cold dressed dishes; favored when weather is `>= 28 °C` |
| `dessert` | 甜品 | Yes | Sweet soups, pastries, and fruit desserts |
| `drink` | 饮品 | Only when `is_alcoholic = 0` | Alcoholic beverages remain searchable in the library only |
| `condiment` | 调味料 | No | Oils, sauces, spice blends; searchable in the library only |

Deterministic `sources/HowToCook/dishes/*` directory mapping used by `scripts/build-htc.ts`:

| Submodule directory | Default `DishRole` | Override rule |
| --- | --- | --- |
| `meat_dish`, `aquatic` | `meat` | `mixed` when non-condiment plant ingredients reach `>= 35%` of total solid weight |
| `vegetable_dish` | `vegetable` | `cold_dish` when title or steps match cold-dressing patterns without hot stir-frying |
| `soup` | `soup` | None |
| `staple`, `breakfast`, `semi-finished` | `staple` | None |
| `dessert` | `dessert` | None |
| `drink` | `drink` | Sets `is_alcoholic = 1` when alcohol or liquor ingredients are present |
| `condiment` | `condiment` | None |

### 2.2 Pagoda 2022 food groups and allergens

`PagodaGroup` baselines follow the *Chinese Food Guide Pagoda 2022* per single adult per day
and scale by `settings.adult_equivalent_factor`:

| `PagodaGroup` | Label | Daily adult baseline | Accounting rule |
| --- | --- | --- | --- |
| `grain_tuber` | 谷薯类 | `200–300 g` | Raw dry/edible weight of grains, roots, tubers, and dry legumes |
| `vegetable` | 浅色蔬菜 | Combined `>= 300 g` | Sums with `dark_vegetable` toward total vegetable target |
| `dark_vegetable` | 深色蔬菜 | `>= 50%` of total vegetables | Spinach, broccoli, carrots, tomatoes, purple cabbage, dark greens |
| `fruit` | 水果类 | `200–350 g` | Fresh edible weight |
| `animal_protein` | 鱼禽肉蛋 | `120–200 g` | Edible raw weight of fish, seafood, poultry, livestock, and eggs |
| `dairy` | 奶及奶制品 | `300 g` | Liquid-milk equivalent weight |
| `soy_nut` | 大豆及坚果类 | `25–35 g` | Dry soybean equivalent plus shelled nut weight |
| `cooking_oil` | 烹调油 | `<= 25–30 g` | Extracted cooking oils and animal fats |
| `condiment_salt` | 盐及调味品 | `<= 5 g` salt / `<= 2000 mg` sodium | Total `sodium_mg` sums across all recipe ingredients and condiments |
| `other` | 其他 | Unbounded | Water, tea, stocks, leavening, and culinary aromatics outside core groups |

Other shared enumerations:

| Enum | Values |
| --- | --- |
| `AllergenGroup` | `seafood`, `nuts`, `dairy`, `soy`, `egg` |
| `MarketAisle` | `produce`, `meat_seafood`, `dairy_egg`, `tofu_soy`, `dry_goods`, `condiments`, `staples`, `frozen`, `bakery_drink`, `other` |
| `Season` | `spring`, `summer`, `autumn`, `winter` |
| `MealSlot` | `breakfast`, `lunch`, `dinner` |
| `LogMealSlot` | `breakfast`, `lunch`, `dinner`, `snack` |
| `IngredientState` | `raw`, `dry`, `soaked` |
| `GenerateMode` | `smart`, `random`, `balanced` |
| `MenuStatus` | `draft`, `pinned` |
| `AliasSource` | `seed`, `user` |
| `DraftKind` | `recipe_idea`, `capture_pending` |

## 3. Relational schema

```mermaid
flowchart TB
    subgraph auth["Authentication"]
        U["users"]
        S["sessions"]
        A["accounts"]
        V["verifications"]
    end
    subgraph fam["Multi-family tenancy"]
        F["families"]
        FM["family_members"]
        INV["invitations"]
    end
    subgraph food["Food & Nutrition Hub"]
        N["nutritions"]
        CF["canonical_foods"]
        FA["food_aliases"]
        P["pantry"]
    end
    subgraph lib["Recipe Library"]
        R["recipes"]
        RI["recipe_ingredients"]
        RP["recipe_photos"]
        FTS["recipes_fts"]
    end
    subgraph plan["Daily Menus & Sharing"]
        M["menus"]
        MP["meal_plans"]
        MV["menu_versions"]
        SH["shares"]
        SC["shopping_checks"]
    end
    subgraph hist["Logs, Drafts & Ops"]
        LB["log_batches"]
        ML["meal_logs"]
        D["drafts"]
        MEM["memories"]
        SET["settings"]
        JR["job_runs"]
    end

    U --> S
    U --> A
    F --> FM
    F --> INV
    U --> FM
    F --> P
    F --> R
    F --> M
    F --> ML
    F --> D
    F --> MEM
    F --> SET
    N --> CF
    CF --> FA
    CF --> P
    CF --> RI
    R --> RI
    R --> RP
    R --> FTS
    R --> MP
    M --> MP
    M --> MV
    MV --> SH
    R --> ML
    LB --> ML
    U --> ML
```

### 3.1 Auth tables

Managed via Better Auth CLI for Drizzle SQLite:

| Table | Columns | Keys and constraints |
| --- | --- | --- |
| `users` | `id TEXT`, `name TEXT NOT NULL`, `email TEXT NOT NULL`, `email_verified INTEGER NOT NULL DEFAULT 0`, `image TEXT`, `avatar_style TEXT`, `avatar_seed TEXT`, `created_at TEXT NOT NULL`, `updated_at TEXT NOT NULL` | `PRIMARY KEY (id)`, `UNIQUE (email)` |
| `sessions` | `id TEXT`, `user_id TEXT NOT NULL`, `token TEXT NOT NULL`, `expires_at TEXT NOT NULL`, `ip_address TEXT`, `user_agent TEXT`, `created_at TEXT NOT NULL`, `updated_at TEXT NOT NULL` | `PRIMARY KEY (id)`, `UNIQUE (token)`, `FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE` |
| `accounts` | `id TEXT`, `user_id TEXT NOT NULL`, `account_id TEXT NOT NULL`, `provider_id TEXT NOT NULL`, `password TEXT`, `access_token TEXT`, `refresh_token TEXT`, `access_token_expires_at TEXT`, `refresh_token_expires_at TEXT`, `scope TEXT`, `id_token TEXT`, `created_at TEXT NOT NULL`, `updated_at TEXT NOT NULL` | `PRIMARY KEY (id)`, `UNIQUE (provider_id, account_id)`, `FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE` |
| `verifications` | `id TEXT`, `identifier TEXT NOT NULL`, `value TEXT NOT NULL`, `expires_at TEXT NOT NULL`, `created_at TEXT NOT NULL`, `updated_at TEXT NOT NULL` | `PRIMARY KEY (id)`, index on `identifier` |

### 3.1.1 Family tenancy tables

A user registers freely, then belongs to at most one family. Family creation is joining:
the creator is the family's first member and becomes its `owner`. Every later member joins
through an invitation link as `member`. A user in a family cannot join or own another; a
user without a family may create one or accept exactly one invitation.

| Table | Columns | Keys and constraints |
| --- | --- | --- |
| `families` | `id TEXT`, `name TEXT NOT NULL`, `created_by TEXT`, `created_at TEXT NOT NULL`, `updated_at TEXT NOT NULL` | `PRIMARY KEY (id)`, `FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL` |
| `family_members` | `family_id TEXT NOT NULL`, `user_id TEXT NOT NULL`, `role TEXT NOT NULL CHECK (role IN ('owner', 'member'))`, `joined_at TEXT NOT NULL` | `PRIMARY KEY (family_id, user_id)`, `UNIQUE (user_id)` — one family per user, `FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`, `FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE` |
| `invitations` | `id TEXT`, `family_id TEXT NOT NULL`, `token TEXT NOT NULL`, `created_by TEXT`, `expires_at TEXT`, `revoked_at TEXT`, `created_at TEXT NOT NULL` | `PRIMARY KEY (id)`, `UNIQUE (token)`, `FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`, `FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL` |

`invitations.token` is a 32-byte CSPRNG base64url string. Links are reusable by any number
of distinct users until revoked or expired; `expires_at IS NULL` means no expiry.

Ownership and visibility model:

1. **User-owned rows.** User-created recipes, `meal_logs`, `drafts`, `memories`, and
   `pantry` rows store `owner_user_id`, never a family id. The rows belong to the user and
   follow them when they exit a family and join another.
2. **Merged view by membership.** A user sees their own rows plus the user-owned rows of
   everyone currently in the same family, plus global reference data. Reads resolve
   visibility as `owner_user_id IN (family_members.user_id WHERE family_id = viewer's family)`
   (or `owner_user_id IS NULL` for seed rows); no family id is stored on user-owned rows.
3. **Exit never deletes user data.** Exiting removes only the membership row. The exiting
   user keeps full access to their own rows and loses the view of the remaining family's
   rows; the family symmetrically loses the view of the exited user's rows. When the last
   member exits, the `families` row is deleted and takes only family-shared data
   (menus, shopping checks, settings, invitations) with it by cascade.
4. **Family-shared rows.** `menus`, `meal_plans`, `menu_versions`, `shares`,
   `shopping_checks`, and `settings` carry `family_id`; they belong to the family, not to
   any member, and are visible to all current members.
5. **Seed recipes are global and read-only.** `recipes.owner_user_id IS NULL` marks seed
   rows imported by `scripts/build-htc.ts`; they are visible to every family and reject
   edits and deletes with `400 SEED_RECIPE_PROTECTED`.
6. **One family per user.** `family_members.user_id` is globally unique; a join attempt by a
   user who already belongs to any family fails with `409 ALREADY_IN_FAMILY`.
7. **Owner continuity.** Each family has exactly one `owner`. When the owner exits, the
   earliest-joined remaining member is promoted.

User-owned tables: `recipes` (nullable `owner_user_id` per rule 5), `meal_logs`, `drafts`,
`memories`, and `pantry` (`owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE
CASCADE`). Family-shared tables carry `family_id TEXT NOT NULL REFERENCES families(id) ON
DELETE CASCADE`: `menus`, `shopping_checks`, and `settings` (whose primary key is
`family_id`); `meal_plans`, `menu_versions`, and `shares` resolve their family through
their parent row. `food_aliases`, `canonical_foods`, `nutritions`, and `log_batches` stay
global: aliases are shared linguistic name→food bindings, and `log_batches` keys
idempotency by client-generated `request_id`.

### 3.2 Food and nutrition hub

`nutritions` — offline per-100g edible reference built by `scripts/build-nutrition-reference.ts`:

| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `TEXT` | `PRIMARY KEY` | Prefixed identifier such as `cfct:04-1-101` or `usda:170567` |
| `name` | `TEXT` | `NOT NULL UNIQUE` | Reference food name |
| `kcal` | `REAL` | `NOT NULL CHECK (kcal >= 0)` | Energy in kcal per 100 g edible portion |
| `protein` | `REAL` | `CHECK (protein >= 0)` | Grams per 100 g edible portion; `NULL` when unreported |
| `carbs` | `REAL` | `CHECK (carbs >= 0)` | Grams per 100 g edible portion; `NULL` when unreported |
| `fat` | `REAL` | `CHECK (fat >= 0)` | Grams per 100 g edible portion; `NULL` when unreported |
| `sodium_mg` | `REAL` | `CHECK (sodium_mg >= 0)` | Milligrams per 100 g edible portion; `NULL` when unreported |
| `edible_ratio` | `REAL` | `NOT NULL DEFAULT 1.0 CHECK (edible_ratio > 0 AND edible_ratio <= 1)` | Converts as-purchased bone-in or shell-on weight to edible weight |
| `rehydration_factor` | `REAL` | `NOT NULL DEFAULT 1.0 CHECK (rehydration_factor >= 1)` | Ratio of soaked weight to dry weight for dried goods |
| `density_g_per_ml` | `REAL` | `CHECK (density_g_per_ml > 0)` | Converts `ml` and spoon volumes for liquids and sauces |
| `per_piece_g` | `REAL` | `CHECK (per_piece_g > 0)` | Nominal edible weight for count units such as cloves, eggs, or whole items |
| `source_code` | `TEXT` | `NOT NULL` | `CFCT6` code or `USDA_FDC` ID |
| `source_url` | `TEXT` | `NOT NULL` | Canonical dataset attribution URL |

`canonical_foods` — shared identity across exclusions, pantry, shopping merge, and nutrition:

| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `TEXT` | `PRIMARY KEY` | Stable slug or ULID |
| `name` | `TEXT` | `NOT NULL UNIQUE` | Canonical display name in Chinese |
| `pagoda_group` | `TEXT` | `NOT NULL` | `PagodaGroup` enum |
| `allergen_groups` | `TEXT` | `NOT NULL DEFAULT '[]'` | JSON `AllergenGroup[]` |
| `nutrition_id` | `TEXT` | `REFERENCES nutritions(id) ON DELETE SET NULL` | Nullable when reference match is unavailable |
| `market_aisle` | `TEXT` | `NOT NULL DEFAULT 'other'` | `MarketAisle` enum |
| `default_state` | `TEXT` | `NOT NULL DEFAULT 'raw'` | `IngredientState` assumed when recipe omits state |

`food_aliases` — bilingual synonyms, culinary variants, and user-confirmed parse bindings:

| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `alias` | `TEXT` | `PRIMARY KEY` | Lowercase, whitespace-normalized lookup key |
| `food_id` | `TEXT` | `NOT NULL REFERENCES canonical_foods(id) ON DELETE CASCADE` | Resolved canonical target; indexed |
| `source` | `TEXT` | `NOT NULL CHECK (source IN ('seed', 'user'))` | `seed` rows cannot be deleted via API |
| `unit_name` | `TEXT` | | Optional unit token bound alongside the alias |
| `grams_per_unit` | `REAL` | `CHECK (grams_per_unit > 0)` | Optional learned unit-to-gram factor for `food_id` |
| `input_state` | `TEXT` | | Optional `IngredientState` implied by the alias such as `干木耳` → `dry` |
| `created_by` | `TEXT` | `REFERENCES users(id) ON DELETE SET NULL` | Null for `seed` rows |
| `created_at` | `TEXT` | `NOT NULL` | Creation `Timestamp` |

`pantry` — family-merged stock hints for recommendation scoring and market pre-check; each
row is owned by the member who added it:

| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `TEXT` | `PRIMARY KEY` | ULID |
| `owner_user_id` | `TEXT` | `NOT NULL REFERENCES users(id) ON DELETE CASCADE` | Owning member; visible to the whole current family |
| `food_id` | `TEXT` | `REFERENCES canonical_foods(id) ON DELETE SET NULL` | Indexed; `UNIQUE (owner_user_id, food_id)` where `food_id IS NOT NULL` |
| `name` | `TEXT` | `NOT NULL` | Display label |
| `grams` | `REAL` | `CHECK (grams > 0)` | Advisory quantity only; never auto-deducted |
| `updated_at` | `TEXT` | `NOT NULL` | Last edit `Timestamp` |

### 3.3 Recipe library and search

`recipes`:

| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `TEXT` | `PRIMARY KEY` | ULID |
| `name` | `TEXT` | `NOT NULL` | Indexed for prefix/substring fallback |
| `description` | `TEXT` | `NOT NULL DEFAULT ''` | Short summary or headnote |
| `dish_role` | `TEXT` | `NOT NULL` | `DishRole` enum; indexed |
| `is_alcoholic` | `INTEGER` | `NOT NULL DEFAULT 0` | Boolean; excludes alcoholic `drink` from meal generation |
| `prep_minutes` | `INTEGER` | `CHECK (prep_minutes >= 0)` | Soaking, marinating, or passive prep time |
| `cook_minutes` | `INTEGER` | `CHECK (cook_minutes >= 0)` | Active stove/oven time used by `max_cook_minutes` filter; indexed |
| `servings` | `INTEGER` | `NOT NULL DEFAULT 2 CHECK (servings >= 1)` | Base yield for ingredient quantities |
| `seasons` | `TEXT` | `NOT NULL DEFAULT '[]'` | JSON `Season[]`; empty array means year-round |
| `tags` | `TEXT` | `NOT NULL DEFAULT '[]'` | JSON `string[]` |
| `favorite` | `INTEGER` | `NOT NULL DEFAULT 0` | Boolean; indexed |
| `payload` | `TEXT` | `NOT NULL` | JSON `RecipePayload`, see §4.1 |
| `source_name` | `TEXT` | | Attribution label such as `HowToCook` or `下厨房` |
| `source_url` | `TEXT` | | Clean display URL with tracking query parameters stripped |
| `source_raw` | `TEXT` | | JSON snapshot of the fetched page payload (e.g. raw JSON-LD or extracted page text) retained for re-extraction; capture saves with AI completions wrap it as `{ source, ai_completed_fields }`, while seed rows store `{ markdown_path }` |
| `owner_user_id` | `TEXT` | `REFERENCES users(id) ON DELETE CASCADE` | Owning member for user-created recipes; `NULL` for global read-only seed rows |
| `seed_key` | `TEXT` | `UNIQUE` | Submodule path key for idempotent `build-htc.ts` updates; only present on `owner_user_id IS NULL` seed rows |
| `created_by` | `TEXT` | `REFERENCES users(id) ON DELETE SET NULL` | Null for CLI seed imports |
| `created_at` | `TEXT` | `NOT NULL` | Creation `Timestamp` |
| `updated_at` | `TEXT` | `NOT NULL` | Optimistic concurrency token |

`recipe_ingredients`:

| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `TEXT` | `PRIMARY KEY` | ULID |
| `recipe_id` | `TEXT` | `NOT NULL REFERENCES recipes(id) ON DELETE CASCADE` | Indexed `(recipe_id, sort)` |
| `sort` | `INTEGER` | `NOT NULL DEFAULT 0` | Display order within recipe |
| `food_id` | `TEXT` | `REFERENCES canonical_foods(id) ON DELETE SET NULL` | Indexed for exclusion and pantry joins |
| `raw_name` | `TEXT` | `NOT NULL` | Original ingredient text |
| `raw_amount_text` | `TEXT` | `NOT NULL DEFAULT ''` | Original quantity text including ranges, formulas, or `适量` |
| `raw_unit` | `TEXT` | `NOT NULL DEFAULT ''` | Original unit string |
| `grams` | `REAL` | `CHECK (grams > 0)` | Nominal as-input grams; `NULL` when unconvertible |
| `input_state` | `TEXT` | `NOT NULL DEFAULT 'raw'` | `IngredientState` used with `rehydration_factor` |
| `kcal_per_100g_override` | `REAL` | `CHECK (kcal_per_100g_override >= 0)` | Package-label energy override; leaves macros and sodium `NULL` |
| `group_label` | `TEXT` | | Sub-section heading such as `腌料` or `香汁` |
| `optional` | `INTEGER` | `NOT NULL DEFAULT 0` | Boolean; excluded from `complete` failure when unresolved |

`recipe_photos`:

| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `TEXT` | `PRIMARY KEY` | ULID |
| `recipe_id` | `TEXT` | `NOT NULL REFERENCES recipes(id) ON DELETE CASCADE` | Indexed `(recipe_id, sort)` |
| `webp_path` | `TEXT` | `NOT NULL` | Relative path `{yyyy}/{sha256}.webp` under `data/photos/` |
| `thumb_path` | `TEXT` | `NOT NULL` | Relative path `{yyyy}/{sha256}_thumb.webp` under `data/photos/` |
| `width` | `INTEGER` | `NOT NULL CHECK (width > 0 AND width <= 1600)` | Display variant pixel width |
| `height` | `INTEGER` | `NOT NULL CHECK (height > 0 AND height <= 1600)` | Display variant pixel height |
| `sha256` | `TEXT` | `NOT NULL` | Hex SHA-256 of `webp_path` verified during archive restore |
| `sort` | `INTEGER` | `NOT NULL DEFAULT 0` | `0` is hero cover image |

`recipes_fts` and hybrid CJK search:

```sql
CREATE VIRTUAL TABLE recipes_fts USING fts5(
  recipe_id UNINDEXED,
  name,
  ingredients_text,
  steps_text,
  tags_text,
  tokenize = 'trigram'
);
```

Triggers on `recipes` and `recipe_ingredients` delete by `recipe_id` and re-insert flattened
text within the mutating transaction. Search query execution in `packages/db/search` splits
whitespace-separated terms by character length:

- Tokens with `>= 3` Unicode code points execute quoted `recipes_fts MATCH` clauses.
- Tokens with `1–2` Unicode code points resolve against indexed `canonical_foods.name` and
  `food_aliases.alias` prefix matches joined to `recipe_ingredients.food_id`, combined via
  `UNION` with parameterized `LIKE` predicates over `recipes.name` and `recipes.tags`.
- Multi-token queries intersect per-token `recipe_id` sets before applying role, tag, favorite,
  and `cook_minutes` filters.

### 3.4 Daily menus, sharing, and shopping

`menus`:

| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `TEXT` | `PRIMARY KEY` | ULID |
| `family_id` | `TEXT` | `NOT NULL REFERENCES families(id) ON DELETE CASCADE` | Owning family |
| `date` | `TEXT` | `NOT NULL` | `LocalDate`; `UNIQUE (family_id, date)`; menus are family-shared plans, not user-owned |
| `status` | `TEXT` | `NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pinned'))` | Pinning freezes initial composition |
| `current_version` | `INTEGER` | `NOT NULL DEFAULT 1 CHECK (current_version >= 1)` | Increments on every draft or pinned menu edit |
| `servings_scale` | `REAL` | `NOT NULL DEFAULT 1.0 CHECK (servings_scale > 0)` | Multiplier applied across slots unless overridden |
| `pinned_at` | `TEXT` | | `Timestamp` of initial pin |
| `updated_by` | `TEXT` | `REFERENCES users(id) ON DELETE SET NULL` | Last editor |
| `updated_at` | `TEXT` | `NOT NULL` | Optimistic concurrency token |

`meal_plans`:

| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `TEXT` | `PRIMARY KEY` | ULID |
| `menu_id` | `TEXT` | `NOT NULL REFERENCES menus(id) ON DELETE CASCADE` | Parent menu |
| `slot` | `TEXT` | `NOT NULL CHECK (slot IN ('breakfast', 'lunch', 'dinner'))` | Up to 4 items per slot enforced at domain layer |
| `recipe_id` | `TEXT` | `NOT NULL REFERENCES recipes(id) ON DELETE CASCADE` | Unique per `(menu_id, slot, recipe_id)` |
| `sort` | `INTEGER` | `NOT NULL DEFAULT 0` | Order within slot |
| `servings_override` | `REAL` | `CHECK (servings_override > 0)` | Target servings for this dish; overrides `servings_scale` |
| `reasons` | `TEXT` | `NOT NULL DEFAULT '[]'` | JSON `RecommendationReason[]`, see §4.3 |

`menu_versions` and `shares`:

| Table | Columns | Keys and constraints |
| --- | --- | --- |
| `menu_versions` | `id TEXT`, `menu_id TEXT NOT NULL`, `version INTEGER NOT NULL`, `snapshot TEXT NOT NULL`, `created_by TEXT`, `created_at TEXT NOT NULL` | `PRIMARY KEY (id)`, `UNIQUE (menu_id, version)`, `FOREIGN KEY (menu_id) REFERENCES menus(id) ON DELETE CASCADE`, `FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL` |
| `shares` | `token TEXT`, `menu_version_id TEXT NOT NULL`, `expires_at TEXT`, `revoked_at TEXT`, `created_by TEXT`, `created_at TEXT NOT NULL` | `PRIMARY KEY (token)`, `FOREIGN KEY (menu_version_id) REFERENCES menu_versions(id) ON DELETE CASCADE`, index on `menu_version_id` |

`shares.token` is a 32-byte CSPRNG base64url string. Once referenced by a `shares` row, a
`menu_versions.snapshot` is never mutated.

`shopping_checks`:

| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `date` | `TEXT` | `NOT NULL` | `LocalDate`; part of composite PK |
| `family_id` | `TEXT` | `NOT NULL REFERENCES families(id) ON DELETE CASCADE` | Owning family; part of composite PK |
| `food_key` | `TEXT` | `NOT NULL` | `food:{food_id}` when resolved, `raw:{normalized_name}` otherwise |
| `checked` | `INTEGER` | `NOT NULL CHECK (checked IN (0, 1))` | Checkoff state |
| `client_ts` | `INTEGER` | `NOT NULL CHECK (client_ts >= 0)` | `ClientEpochMs`; incoming write applies iff `client_ts >= stored.client_ts` |
| `updated_by` | `TEXT` | `REFERENCES users(id) ON DELETE SET NULL` | Tie-breaker and attribution |
| `updated_at` | `TEXT` | `NOT NULL` | Server receipt `Timestamp`; `PRIMARY KEY (family_id, date, food_key)` |

### 3.5 Meal logs, drafts, and idempotency

`log_batches`:

| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `request_id` | `TEXT` | `PRIMARY KEY` | Client-supplied UUID/ULID idempotency key |
| `scope` | `TEXT` | `NOT NULL CHECK (scope IN ('meal_log', 'capture_save', 'capture_draft', 'memory_confirm'))` | Endpoint namespace |
| `fingerprint` | `TEXT` | `NOT NULL` | Hex SHA-256 of canonicalized request JSON |
| `response_body` | `TEXT` | `NOT NULL` | Serialized response replayed on exact duplicate `request_id` |
| `created_at` | `TEXT` | `NOT NULL` | Indexed for 30-day retention pruning |

`meal_logs`:

| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `TEXT` | `PRIMARY KEY` | ULID |
| `owner_user_id` | `TEXT` | `NOT NULL REFERENCES users(id) ON DELETE CASCADE` | Member who logged; the row follows them across families |
| `request_id` | `TEXT` | `REFERENCES log_batches(request_id) ON DELETE SET NULL` | Groups multi-dish submissions from one batch |
| `member_id` | `TEXT` | `REFERENCES users(id) ON DELETE SET NULL` | Household member who logged |
| `name` | `TEXT` | `NOT NULL` | Dish name; preserved if linked recipe is later deleted |
| `recipe_id` | `TEXT` | `REFERENCES recipes(id) ON DELETE SET NULL` | Indexed `(recipe_id, date)`; nullable for takeaway or name-only entries |
| `date` | `TEXT` | `NOT NULL` | `LocalDate`; indexed `(date, meal)` |
| `meal` | `TEXT` | `NOT NULL CHECK (meal IN ('breakfast', 'lunch', 'dinner', 'snack'))` | `LogMealSlot` |
| `servings_eaten` | `REAL` | `NOT NULL DEFAULT 1.0 CHECK (servings_eaten > 0)` | Multiplier applied at freeze time |
| `rating` | `INTEGER` | `CHECK (rating BETWEEN 1 AND 5)` | Optional feedback signal for recommendation scoring |
| `note` | `TEXT` | | Optional free-text note |
| `nutrition_snapshot` | `TEXT` | | JSON `NutritionSnapshot`, see §4.2; `NULL` when unlinked, rendered as `热量尚未核算` |
| `created_at` | `TEXT` | `NOT NULL` | Creation `Timestamp` |
| `updated_at` | `TEXT` | `NOT NULL` | Optimistic concurrency token |

`drafts`:

| Column | Type | Constraints | Notes |
| --- | --- | --- | --- |
| `id` | `TEXT` | `PRIMARY KEY` | ULID |
| `owner_user_id` | `TEXT` | `NOT NULL REFERENCES users(id) ON DELETE CASCADE` | Author; the row follows them across families |
| `kind` | `TEXT` | `NOT NULL DEFAULT 'recipe_idea' CHECK (kind IN ('recipe_idea', 'capture_pending'))` | `recipe_idea` powers "还想做的菜" |
| `name` | `TEXT` | `NOT NULL` | Dish title |
| `narration` | `TEXT` | | Raw pasted or user-typed text |
| `source_url` | `TEXT` | | Clean attribution link when captured from web |
| `payload` | `TEXT` | | JSON `DraftPayload`, see §4.5 |
| `created_by` | `TEXT` | `REFERENCES users(id) ON DELETE SET NULL` | Author |
| `created_at` | `TEXT` | `NOT NULL` | Creation `Timestamp` |
| `updated_at` | `TEXT` | `NOT NULL` | Optimistic concurrency token |

### 3.6 Family settings, assistant memories, and jobs

| Table | Columns | Keys and constraints |
| --- | --- | --- |
| `settings` | `family_id TEXT NOT NULL`, `payload TEXT NOT NULL`, `updated_by TEXT`, `updated_at TEXT NOT NULL` | `PRIMARY KEY (family_id)`, `FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`, `FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL` |
| `memories` | `id TEXT`, `owner_user_id TEXT NOT NULL`, `content TEXT NOT NULL`, `evidence_quote TEXT NOT NULL`, `active INTEGER NOT NULL DEFAULT 1`, `created_by TEXT`, `created_at TEXT NOT NULL`, `updated_at TEXT NOT NULL` | `PRIMARY KEY (id)`, `CHECK (active IN (0, 1))`, `FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE`, `FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL` |
| `job_runs` | `job_name TEXT NOT NULL`, `run_key TEXT NOT NULL`, `ran_at TEXT NOT NULL`, `status TEXT NOT NULL CHECK (status IN ('ok', 'failed'))`, `detail TEXT` | `PRIMARY KEY (job_name, run_key)` |

`settings` holds one `SettingsPayload` row per family. `memories` are user-owned (merged
into the family view by membership).

`job_runs.run_key` names the job schedule window evaluated in the configured
`settings.timezone`, such as `hot_backup:2026-12-15`, preventing duplicate execution across
process restarts.

## 4. Structured JSON payloads

### 4.1 `RecipePayload`

Stored in `recipes.payload`:

```json
{
  "steps": [
    {
      "step_no": 1,
      "group_label": "处理原料",
      "instruction": "用腌料腌制里脊肉 15-30 分钟，抓匀。",
      "timer_seconds": 900
    }
  ],
  "notes": "木耳需提前泡发。",
  "difficulty": 4
}
```

| Field | Type | Rule |
| --- | --- | --- |
| `steps` | `RecipeStep[]` | `min(1)` on saved `recipes`; empty steps must be stored in `drafts` instead |
| `steps[].step_no` | `integer >= 1` | Contiguous 1-based sequence |
| `steps[].group_label` | `string \| undefined` | Sub-phase title |
| `steps[].instruction` | `string` | Plain text only; HTML tags stripped from model-extracted text |
| `steps[].timer_seconds` | `integer > 0 \| undefined` | Powers tappable timer in wake-locked cook mode |
| `notes` | `string \| undefined` | Tips or serving notes |
| `difficulty` | `1..5 \| undefined` | Optional complexity rating |

### 4.2 `NutritionEstimate` and `NutritionSnapshot`

`NutritionEstimate` computes per-recipe and per-serving totals deterministically:

1. Convert each ingredient to raw edible grams:
   - Start from `grams` when present; otherwise convert `raw_amount_text` + `raw_unit` via
     `food_aliases.grams_per_unit`, `nutritions.density_g_per_ml`, or `nutritions.per_piece_g`.
   - If `input_state === 'soaked'`, divide by `nutritions.rehydration_factor`.
   - Multiply as-purchased weight by `nutritions.edible_ratio`.
2. Resolve per-100g nutrients:
   - If `kcal_per_100g_override` is set, compute `kcal` from override and leave `protein`,
     `carbs`, `fat`, and `sodium_mg` as `null` for that ingredient.
   - Otherwise look up `nutritions` via `canonical_foods.nutrition_id`.
3. `complete` is `true` iff every non-optional ingredient resolves to edible grams and a
   reference row without macro-nulling overrides.

| Field | `NutritionEstimate` | `NutritionSnapshot` in `meal_logs.nutrition_snapshot` |
| --- | --- | --- |
| `complete` | `boolean` | `boolean` |
| `label` | `'参考估算' \| '部分估算'` | `'参考估算' \| '部分估算'` |
| `coverage_ratio` | `number` in `0..1`: resolved non-optional count divided by total non-optional count | `number` in `0..1` |
| `servings_basis` | `number`: recipe `servings` or requested `servings` | `number`: `servings_eaten` at log time |
| `kcal` | `number \| null` per serving | `number \| null` total eaten |
| `protein_g` | `number \| null` per serving | `number \| null` total eaten |
| `carbs_g` | `number \| null` per serving | `number \| null` total eaten |
| `fat_g` | `number \| null` per serving | `number \| null` total eaten |
| `sodium_mg` | `number \| null` per serving | `number \| null` total eaten |
| `dish_role` | — | Dish role when logged, absent in older snapshots |
| `pagoda_grams` | — | Known grams eaten by food group, absent in older snapshots |
| `missing_ingredients` | `string[]`: `raw_name` list of unresolved non-optional items | `string[]` |
| `sources` | `Array<{ source_code: string; source_url: string }>` | `Array<{ source_code: string; source_url: string }>` |

### 4.3 `RecommendationReason` and `DayBalanceSummary`

`RecommendationReason` in `meal_plans.reasons` and generation responses:

| `code` | Points range | Example `label` |
| --- | --- | --- |
| `ai` | `0` | `冬季进补，配深色蔬菜平衡` |
| `pantry_hit` | `0..40` | `命中家里已有食材：里脊肉、胡萝卜` |
| `slot_balance` | `0..20` | `补足晚餐深色蔬菜与蛋白质配比` |
| `seasonal` | `0 \| 15` | `冬季时令菜` |
| `favorite` | `0 \| 8` | `家庭收藏菜谱` |
| `rating` | `-16..16` | `历史评分 4.5 分` |
| `weather` | `0 \| 12` | `今日 9°C，适合温热汤炖` |
| `quick_cook` | `0 \| 5` | `动火 15 分钟` |

`ai` reasons carry the model's per-dish justification with `points: 0`; the signal codes above
remain valid for reasons stored before AI-driven composition.

`DayBalanceSummary` aggregates canonical ingredient grams and nutrients across all dishes on a
menu scaled by `servings_scale` and `servings_override` against Pagoda-2022
baselines multiplied by `settings.adult_equivalent_factor`:

```json
{
  "adult_equivalent_factor": 2.0,
  "kcal_total": 3720,
  "kcal_target": 4000,
  "protein_g": 148,
  "carbs_g": 460,
  "fat_g": 118,
  "sodium_mg": 3420,
  "sodium_limit_mg": 4000,
  "dark_vegetable_ratio": 0.58,
  "complete": true,
  "groups": [
    {
      "pagoda_group": "vegetable",
      "actual_g": 680,
      "target_min_g": 600,
      "target_max_g": null,
      "status": "met"
    }
  ],
  "plan_score": 86
}
```

Note: in `groups`, `vegetable` reports combined light + dark vegetable weight against
`300 * adult_equivalent_factor`, while `dark_vegetable_ratio` reports
`dark_vegetable_g / total_vegetable_g` against `>= 0.5`.

### 4.4 `MenuVersionSnapshot`

Stored immutably in `menu_versions.snapshot` and served directly on `/s/[token]`:

| Field | Type | Content |
| --- | --- | --- |
| `menu_id` | `string` | Source `menus.id` |
| `date` | `LocalDate` | Menu date |
| `version` | `integer` | Frozen `menu_versions.version` |
| `servings_scale` | `number` | Frozen scale factor |
| `pinned_at` | `Timestamp` | Pin timestamp |
| `balance` | `DayBalanceSummary` | Frozen balance breakdown |
| `slots` | `Record<MealSlot, SnapshotDish[]>` | Ordered dishes with embedded `name`, `dish_role`, `prep_minutes`, `cook_minutes`, `servings`, scaled `ingredients[]`, `steps[]`, `photos[]`, `source_name`, `source_url`, and `nutrition` |
| `shopping_groups` | `ShoppingAisleGroup[]` | Merged aisle-grouped shopping list at snapshot time without live `shopping_checks` or `pantry` |

### 4.5 `DraftPayload`, `CaptureExtraction`, and `CapturePreview`

`POST /api/capture/extract` and `/api/capture/extract/:id/clarify` return a `CaptureExtraction`:

| Field | Type | Rule |
| --- | --- | --- |
| `extraction_id` | `string` | Opaque session id; in-memory `1 hour` TTL, never persisted or backed up |
| `preview` | `CapturePreview` | Model extraction re-validated server-side; ingredient matching stays deterministic |
| `questions` | `CaptureClarifyQuestion[]` | At most `3`; empty array when the extraction is complete |

`CaptureClarifyQuestion`:

| Field | Type | Rule |
| --- | --- | --- |
| `id` | `string` | Stable within the extraction session |
| `kind` | `'servings' \| 'dish_role' \| 'ingredient' \| 'steps' \| 'free_text'` | Question category driving the UI control |
| `question` | `string` | Model-authored question text shown verbatim |
| `options` | `string[] \| undefined` | Optional fixed choices (e.g. `dish_role` labels) |

[`DraftPayloadSchema`](../packages/domain/src/schemas/capture.ts) stores a partial preview in `drafts.payload`.
Before extraction, drafts can store up to five `photos`. After extraction they can retain
`recipe.photos`, `questions`, `answers` and `alias_bindings` without a live extraction session.

`CaptureExtraction.preview` contains these `CapturePreview` fields:

| Field | Type | Rule |
| --- | --- | --- |
| `recipe` | `PartialRecipeDraft` | Extracted `name`, `description`, `dish_role`, `prep_minutes`, `cook_minutes`, `servings`, `seasons`, `tags`, `steps[]`, `notes`, `photos[]`, `source_name`, `source_url`, `source_raw` |
| `ingredients` | `PreviewIngredient[]` | Carries `raw_name`, `raw_amount_text`, `raw_unit`, `grams`, `input_state`, `group_label`, `optional`, `matched_food_id`, `confidence` as `'exact' \| 'fuzzy' \| 'unmatched'`, and `candidate_foods[]` |
| `ai_completed_fields` | `string[]` | Field names the model filled from its own knowledge (e.g. `'steps'`, `'cook_minutes'`, `'dish_role'`); rendered as `AI 补全` badges and persisted as provenance on save |
| `can_save_recipe` | `boolean` | `true` iff `name` is non-empty and `steps.length >= 1`; otherwise must save to `drafts` |

### 4.6 `SettingsPayload`

Stored in `settings.payload`, one row per family keyed by `settings.family_id`:

| Field | Type | Default | Constraint |
| --- | --- | --- | --- |
| `exclusions` | `string[]` | `[]` | Array of `canonical_foods.id` |
| `allergens` | `AllergenGroup[]` | `[]` | Expands to all `canonical_foods` carrying matching `allergen_groups` |
| `max_cook_minutes` | `integer \| null` | `45` | `1..360` or `null` for unbounded |
| `avoid_days` | `integer` | `14` | `0..60`; recent-dedup window across pinned `menus` and `meal_logs` |
| `kcal_target` | `integer` | `2000` | `800..15000`; household daily energy target |
| `adult_equivalent_factor` | `number` | `1.0` | `0.5..10.0`; scales Pagoda-2022 gram and `2000 mg` sodium baselines |
| `timezone` | `string` | `'Asia/Shanghai'` | Validated via `Intl.DateTimeFormat` IANA timezone check |
| `location` | `{ latitude: number; longitude: number; label: string } \| null` | `null` | Latitude `-90..90` flips `Season` when `< 0` and feeds Open-Meteo |
| `memory_enabled` | `boolean` | `false` | Controls whether active `memories` are injected into assistant context |

### 4.7 `AssistantProposalSet`

Validated output envelope from `packages/domain/assistant`:

| Field | Type | Server validation rule |
| --- | --- | --- |
| `menu_draft` | `{ date: LocalDate; slots: Record<MealSlot, string[]>; rationale: string } \| undefined` | Every recipe ID must belong to the `<= 20` post-hard-filter candidate set passed into the turn |
| `swap_draft` | `{ date: LocalDate; slot: MealSlot; replace_recipe_id: string; with_recipe_id: string; rationale: string } \| undefined` | `with_recipe_id` must belong to the turn's post-hard-filter candidate set |
| `capture_draft` | `CapturePreview \| undefined` | Validated through standard `CapturePreview` schema; AI-completed fields must be listed in `ai_completed_fields` and saved only via confirmed `/api/capture/save` |
| `log_draft` | `{ date: LocalDate; meal: LogMealSlot; items: LogDraftItem[] } \| undefined` | `recipe_id` if present must exist in `recipes`; otherwise stays `null` |
| `memory_drafts` | `Array<{ content: string; evidence_quote: string }>` | `evidence_quote` must be a non-empty verbatim substring of the current user `message` |

### 4.8 `BackupManifest`

Root `manifest.json` inside portable `.tar.zst`, `.zip`, and `.tar.gz` archives:

```json
{
  "backup_format_version": 1,
  "created_at": "2026-12-15T06:30:00.000Z",
  "drizzle_migration_hash": "0000_init",
  "included_tables": [
    "users",
    "accounts",
    "families",
    "family_members",
    "invitations",
    "nutritions",
    "canonical_foods",
    "food_aliases",
    "pantry",
    "recipes",
    "recipe_ingredients",
    "recipe_photos",
    "menus",
    "meal_plans",
    "menu_versions",
    "shares",
    "shopping_checks",
    "meal_logs",
    "drafts",
    "memories",
    "settings"
  ],
  "table_counts": {
    "recipes": 312,
    "meal_logs": 84
  },
  "photos": [
    {
      "path": "photos/2026/9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08.webp",
      "sha256": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
      "bytes": 84210
    }
  ]
}
```

`sessions`, `verifications`, `log_batches`, and `job_runs` are excluded from portable exports.
The CLI rebuilds `nutritions` for legacy archives without that table. Restore verifies
the migration hash, table counts, foreign keys and photo hashes before replacing files.

## 5. Schema invariants

1. **Single schema source.** Every JSON column and HTTP payload validates through the same
   Zod v4 definition in `packages/domain/schemas`; no duplicate hand-maintained TypeScript
   interfaces exist in `apps/api` or `apps/web`.
2. **Null, never zero, for unknown nutrition.** Missing `food_id`, missing `nutrition_id`,
   unconvertible quantities where `grams IS NULL`, or `kcal_per_100g_override` propagate `null`
   to unresolved nutrient fields and set `complete = false` unless `optional = 1`.
3. **Immutable historical snapshots.** `meal_logs.nutrition_snapshot` freezes at creation and
   `recipes` deletion sets `meal_logs.recipe_id = NULL` without touching `name` or
   `nutrition_snapshot`. Shared `menu_versions.snapshot` rows are write-once.
4. **No step fabrication.** `recipes.payload.steps` requires `>= 1` step; entries without
   instructions persist only in `drafts`.
5. **Monotonic commutative checkoff.** `shopping_checks` updates apply iff
   `incoming.client_ts >= existing.client_ts`, making out-of-order replays converge.
6. **Verbatim memory provenance.** `memories.evidence_quote` is required and non-empty at the
   schema level and verified as an exact substring on assistant extraction.
7. **Foreign-key-clean migrations and restores.** Both boot migrations and staged archive
   restores assert `PRAGMA foreign_key_check` returns zero rows before serving traffic or
   swapping files into `data/`.
8. **User-owned storage, family-merged view.** User-created recipes, logs, drafts,
   memories, and pantry rows are keyed by `owner_user_id` and never store a family id.
   Reads resolve visibility against the viewer's current `family_members` list; exiting a
   family changes the view, never the data. Global tables (`canonical_foods`, `nutritions`,
   seed `food_aliases`, seed `recipes`) are readable by all families but writable only by
   seed tooling. Backups remain instance-wide archives covering all families and are an
   administrator operation.
