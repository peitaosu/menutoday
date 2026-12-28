# APIs — menutoday

Normative HTTP, OpenAPI, concurrency, and client-boundary specification for `apps/api` and
`packages/api-client`, paired with [Design.md](Design.md), [Architecture.md](Architecture.md),
and [Schemas.md](Schemas.md).

## 1. Transport, OpenAPI, and client generation

- **Runtime & prefix:** Fastify 5 with `trustProxy: true` serving under `/api/*`. Request and
  response bodies use `application/json; charset=utf-8` except multipart uploads and binary
  photo/backup streams.
- **Validation & serialization:** `fastify-type-provider-zod` binds every route's `params`,
  `querystring`, `body`, and per-status `response` to Zod v4 schemas from
  `packages/domain/schemas`. Inputs parse through `z.input`; responses serialize through
  `z.output`, stripping undeclared properties before wire transmission.
- **OpenAPI & SDK pipeline:** `@fastify/swagger` emits OpenAPI 3.1 at `GET /api/openapi.json`
  for development and build-time codegen. `@hey-api/openapi-ts` generates
  `packages/api-client`: typed fetch SDK, `@tanstack/react-query` query/mutation factories and
  deterministic query keys, and client Zod schemas. `apps/web` never calls `fetch` directly.
- **Reverse-proxy topology:**
  - Production: a reverse proxy terminates TLS on a single origin, routing `/` to Next.js and
    `/api/*` to Fastify. Cookies stay first-party with `SameSite=Lax`, `Secure`, and `HttpOnly`,
    and CORS is disabled.
  - SSR internal path: Next.js server rendering `/s/[token]` calls Fastify via
    `INTERNAL_API_URL` (default `http://127.0.0.1:3001`) at `/api/shares/:token`.
  - Development: Fastify enables credentialed CORS strictly for `http://localhost:*` and
    `http://127.0.0.1:*` matching Better Auth `trustedOrigins`.

## 2. Authentication and access scopes

| Scope | Routes | Enforcement |
| --- | --- | --- |
| `public` | `GET /api/health`, `ALL /api/auth/*`, `GET /api/shares/:token`, `GET /api/photos/:year/:file`, `GET /api/families/invite/:token` | No session cookie required; token or content-hash gated where applicable |
| `member` | All other `/api/*` routes | Requires valid Better Auth `sessions` cookie; returns `401 UNAUTHORIZED` otherwise |
| `member+family` | All `member` routes except `POST /api/families`, `GET /api/families/me`, `POST /api/families/join`, and the global reference-data routes `/api/foods*` | Additionally requires an active `family_members` row; returns `403 FAMILY_REQUIRED` when the user has not created or joined a family yet |

Auth plumbing invariants:

- `/api/auth/*` mounts inside an encapsulated Fastify plugin that skips Fastify's default JSON
  body parser, converts headers with `fromNodeHeaders(req.headers)`, and forwards the raw Node
  request stream to `auth.handler` so Better Auth stream consumption never deadlocks.
- Until `SELECT COUNT(*) FROM users` is `>= 1`, the API process binds exclusively to loopback
  unless `AUTH_BOOTSTRAP_TOKEN` is supplied on first sign-up.
- Families are the tenancy unit for views, not for storage. `req.user.id` populates
  attribution columns `created_by`, `updated_by`, and `member_id`. User-created recipes,
  logs, drafts, memories, and pantry rows store `owner_user_id` and are readable by the
  owner plus everyone currently in the same family (merged view); menus, shopping checks,
  and settings are family-shared; seed recipes and reference data are global. Exiting a
  family keeps the user's own rows and only shrinks the merged view. A user belongs to at
  most one family: the family creator becomes its `owner`, later members join through
  invitation links as `member`, and a user already in a family cannot join or own another
  until they exit.

## 3. Concurrency, idempotency, and errors

### 3.1 Optimistic concurrency via `updated_at`

Shared full-entity mutations require the `Timestamp` last read by the client in body field
`updated_at`:

- Covered routes: `PUT /api/recipes/:id`, `PUT /api/capture/drafts/:id`, `PUT /api/menu/:date`,
  `POST /api/menu/:date/generate`, `POST /api/menu/:date/pin`, `POST /api/menu/:date/swap`, `PUT /api/logs/:id`,
  `PUT /api/settings`.
- Menu PUT and generation without a revision are create-only. Menu DELETE takes `updated_at` in the query.
- Inside a single SQLite `IMMEDIATE` transaction, if stored `updated_at !== body.updated_at`,
  the write aborts and returns `409` with the latest server entity in `current` so the UI can
  diff or reload without silent overwrite.

### 3.2 Idempotent writes via `request_id` and commutative merges via `client_ts`

| Mechanism | Covered routes | Behavior |
| --- | --- | --- |
| `request_id` in `log_batches` | `POST /api/logs`, `POST /api/capture/save`, `POST /api/capture/drafts`, `POST /api/memories` | Computes SHA-256 `fingerprint` of canonicalized payload. New `request_id` executes and stores response; matching `request_id` and `fingerprint` replays stored `200` response; mismatched `fingerprint` returns `409 IDEMPOTENCY_CONFLICT` |
| `client_ts` in `shopping_checks` | `PUT /api/shopping/:date/checks` | Per `date` and `food_key` upsert applies iff `incoming.client_ts >= stored.client_ts`; returns merged day state |

### 3.3 Error envelope and status catalog

Every non-2xx JSON response conforms to `ApiError`:

```json
{
  "code": "VERSION_CONFLICT",
  "message": "Menu was modified by another household member.",
  "field": "updated_at",
  "current": {}
}
```

| HTTP | `code` | Meaning |
| --- | --- | --- |
| `400` | `VALIDATION_ERROR` | Request failed Zod schema validation; `field` names dotted path |
| `400` | `SEED_ALIAS_PROTECTED` | Attempted to delete a `food_aliases` row with `source = 'seed'` |
| `400` | `SEED_RECIPE_PROTECTED` | Attempted to edit or delete a global seed recipe (`recipes.family_id IS NULL`) |
| `401` | `UNAUTHORIZED` | Missing, expired, or revoked Better Auth session |
| `403` | `FAMILY_REQUIRED` | Authenticated user has not created or joined a family yet |
| `403` | `FORBIDDEN` | Action restricted to the family `owner` |
| `404` | `NOT_FOUND` | Target entity or share token does not exist |
| `409` | `VERSION_CONFLICT` | `updated_at` mismatch; `current` carries latest server entity |
| `409` | `IDEMPOTENCY_CONFLICT` | `request_id` reused with a different request payload `fingerprint` |
| `409` | `ALREADY_IN_FAMILY` | Join or create attempted by a user who already belongs to a family |
| `410` | `SHARE_EXPIRED` | Share link exists but `revoked_at IS NOT NULL` or `expires_at <= now` |
| `410` | `INVITATION_EXPIRED` | Invitation token exists but `revoked_at IS NOT NULL` or `expires_at <= now` |
| `413` | `PAYLOAD_TOO_LARGE` | Upload exceeded multipart photo limit |
| `422` | `FETCH_BLOCKED` | Capture URL rejected by scheme, DNS/IP SSRF guard, or redirect hop limit |
| `422` | `EXTRACTION_FAILED` | Model output yielded no usable dish name and no clarification questions |
| `429` | `RATE_LIMITED` | Auth attempt or outbound capture rate limit exceeded |
| `502` | `LLM_UNAVAILABLE` | Assistant turn or capture extraction model call failed, timed out, or returned schema-invalid output |
| `503` | `LLM_NOT_CONFIGURED` | Assistant or capture AI endpoint invoked without `ASSISTANT_*` configuration |
| `504` | `FETCH_TIMEOUT` | Upstream `10 s` capture fetch or `40 s` LLM read timed out |
| `500` | `INTERNAL_ERROR` | Unhandled server error; stack traces and secrets are never serialized |

## 4. Endpoints

All domain types below reference [Schemas.md](Schemas.md).

### 4.1 System and authentication

| Method | Path | Scope | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/health` | `public` | Liveness and SQLite WAL readiness probe |
| `ALL` | `/api/auth/*` | `public` | Better Auth email/password sign-up, sign-in, sign-out, session check |

- `GET /api/health` → `200 { status: 'ok', db: 'ok', bootstrap_complete: boolean }`.

### 4.2 Recipes and photos

| Method | Path | Scope | Summary |
| --- | --- | --- | --- |
| `GET` | `/api/recipes` | `member` | Hybrid CJK search and filtered cursor pagination |
| `POST` | `/api/recipes` | `member` | Create recipe with ingredients, steps, and uploaded photo hashes |
| `GET` | `/api/recipes/:id` | `member` | Full recipe detail plus deterministic `NutritionEstimate` |
| `PUT` | `/api/recipes/:id` | `member` | Replace recipe fields, ingredients, and photo list; checks `updated_at` → `409` |
| `DELETE` | `/api/recipes/:id` | `member` | Delete recipe returning `204`; past `meal_logs` snapshots remain intact |
| `PATCH` | `/api/recipes/:id/favorite` | `member` | Set `{ favorite: boolean }` → `200 { id, favorite, updated_at }` |
| `POST` | `/api/photos` | `member` | Multipart image upload processed through `sharp` |
| `GET` | `/api/photos/:year/:file` | `public` | Serve content-hashed WebP with immutable `Cache-Control` |

Contract details:

- `GET /api/recipes` query: `q?: string`, `dish_role?: DishRole`, `tag?: string`,
  `season?: Season`, `max_cook_minutes?: integer`, `favorite?: boolean`,
  `meal_eligible?: boolean`, `cursor?: string`, `limit?: 1..100` defaulting to `24`. Returns
  `{ items: RecipeSummary[], next_cursor: string | null }`. Summaries and details expose
  `read_only` for seed recipes. Copy a seed into the family library before editing it.
- `POST /api/recipes` & `PUT /api/recipes/:id`: requires `steps.length >= 1`, resolves each
  ingredient's `raw_name` through `canonical_foods` and `food_aliases` when `food_id` is
  omitted, replaces `recipe_photos` order from the submitted photo descriptors, and syncs
  `recipes_fts` in the same transaction.
- `POST /api/photos`: `multipart/form-data` accepting up to `5` files per request and `15 MB`
  per file across `image/jpeg`, `image/png`, `image/webp`, `image/heic`, and `image/avif`.
  `packages/images` EXIF-rotates, strips metadata, writes `{yyyy}/{sha256}.webp` bounded to
  `1600px` and `{yyyy}/{sha256}_thumb.webp` bounded to `480px`, and returns photo descriptors
  for `/capture` or recipe save/update. `GET /api/photos/:year/:file` validates `:year` against
  `^\d{4}$` and `:file` against `^[a-f0-9]{64}(_thumb)?\.webp$` before resolving under
  `data/photos/`.

### 4.3 Capture and drafts

All extraction endpoints are AI-only: without `ASSISTANT_*` configuration they return
`503 LLM_NOT_CONFIGURED`, and a failed or schema-invalid model call returns
`502 LLM_UNAVAILABLE`. Persistence routes below never call the model.

| Method | Path | Scope | Summary |
| --- | --- | --- | --- |
| `POST` | `/api/capture/search` | `member` | Library-first name search; model-proposed web candidates extracted and attributed |
| `POST` | `/api/capture/extract` | `member` | Unified AI extraction of URL / text / photo intake into a labeled `CapturePreview` + clarify questions |
| `POST` | `/api/capture/extract/:id/clarify` | `member` | Answer extraction questions; re-runs model refinement on the stored session |
| `POST` | `/api/capture/save` | `member` | Persist confirmed preview + optional `alias_bindings`, idempotent via `request_id` |
| `GET` | `/api/capture/drafts` | `member` | List drafts filtered by `kind?: DraftKind`, ordered by `updated_at DESC` |
| `POST` | `/api/capture/drafts` | `member` | Create draft, idempotent via `request_id` |
| `GET` | `/api/capture/drafts/:id` | `member` | Fetch single draft |
| `PUT` | `/api/capture/drafts/:id` | `member` | Update draft; checks `updated_at` → `409` |
| `DELETE` | `/api/capture/drafts/:id` | `member` | Delete draft returning `204` |

Contract details:

- `POST /api/capture/search` body: `{ query: string }`. Searches the library via FTS5, then
  the model runs a generic web search through its gateway's native `web_search` tool; the
  server guarded-fetches at most `3` of the found pages and the AI summarizes their texts
  into one or more recipes (distinct source versions become separate entries). Returns
  `{ library_matches: RecipeSummary[], summarized_recipes: CapturePreview[], web_sources: Array<{ title, url, source_name }> }`
  where `web_sources` lists the fetched pages when grounded (empty when the recipes are the
  labeled AI-knowledge fallback generated after every fetch failed). Results stay previews
  until confirmed.
- `POST /api/capture/extract` accepts optional `url`, `text`, `source_url` and up to five `photos`
  from `POST /api/photos`. A resumed draft can send `prior` with its `preview` and `answers`.
  The server classifies the mix,
  processes photos through `packages/images`, and returns
  `200 { extraction_id, preview: CapturePreview, questions: CaptureClarifyQuestion[] }` with
  at most `3` questions.
  - Outbound fetch guard in `packages/domain/capture` via `undici.Agent`: `https:` only, connect-time `connect.lookup` with `all: true` and `ipaddr.js` rejecting loopback, RFC1918, carrier-grade NAT, link-local, unique-local, and cloud-metadata IPv4/IPv6 addresses, `10 s` total timeout, `2 MB` body cap, `redirect: 'manual'` up to `3` hops re-validating each `Location` target. Allowlisted shortener host `xhslink.com` may redirect cross-host to `xiaohongshu.com`; platform verification query keys `xsec_token` and `xsec_source` stay on the outbound fetch URL while `recipe.source_url` retains the stripped canonical URL.
  - Extraction sessions live in API memory for `1 hour`, are never persisted or backed up, and
    expire silently; a lost session means re-submitting the intake.
- `POST /api/capture/extract/:id/clarify` body: `{ answers: Array<{ id: string, answer: string }> }`
  for the session's open questions. Re-runs the model refinement over the stored intake and
  returns the same shape; unknown or expired `:id` returns `404 NOT_FOUND`.
- `CapturePreview.ai_completed_fields` names every field the model filled from its own
  knowledge (e.g. `steps`, `cook_minutes`); the UI badges them `AI 补全` and saving requires
  explicit confirmation of the preview. `source_raw` keeps the fetched JSON-LD or raw page
  payload beside completions.
- `POST /api/capture/save` accepts `request_id`, `recipe`, optional `alias_bindings` and `ai_completed_fields`.
  Resumed drafts send `draft_id` and `draft_updated_at`. A changed or deleted draft returns `409 VERSION_CONFLICT`.
  The transaction upserts user aliases, saves the recipe with source and AI provenance, consumes the draft
  and records the request in `log_batches`. See [CaptureSaveInputSchema](../packages/domain/src/schemas/capture.ts).

### 4.4 Foods, aliases, and pantry

| Method | Path | Scope | Summary |
| --- | --- | --- | --- |
| `GET` | `/api/foods` | `member` | Search `canonical_foods` by `q?`, `pagoda_group?`, `limit?` |
| `GET` | `/api/foods/aliases` | `member` | List `food_aliases` by `source?: AliasSource` and `q?: string` |
| `POST` | `/api/foods/aliases` | `member` | Upsert user alias with `alias`, `food_id`, `unit_name?`, `grams_per_unit?`, `input_state?` |
| `DELETE` | `/api/foods/aliases` | `member` | Delete user alias via `?alias=...`; returns `400 SEED_ALIAS_PROTECTED` on `seed` rows |
| `GET` | `/api/pantry` | `member` | List household `pantry` items with resolved `canonical_foods` metadata |
| `POST` | `/api/pantry` | `member` | Add or upsert pantry item with `food_id?`, `name`, `grams?` |
| `PUT` | `/api/pantry/:id` | `member` | Update pantry item quantity or binding |
| `DELETE` | `/api/pantry/:id` | `member` | Remove pantry item returning `204` |

`DELETE /api/foods/aliases` passes `alias` in the query string rather than a path segment so
aliases containing `/`, spaces, or CJK punctuation route unambiguously.

### 4.5 Daily menu and public shares

| Method | Path | Scope | Summary |
| --- | --- | --- | --- |
| `GET` | `/api/menu/:date` | `member` | Current menu for `LocalDate`, slot dishes, `DayBalanceSummary`, and share status |
| `POST` | `/api/menu/:date/generate` | `member` | Run AI menu composition for `mode` in `smart \| random \| balanced` over the hard-filtered pool |
| `PUT` | `/api/menu/:date` | `member` | Edit `servings_scale` and/or slot assignments; checks `updated_at` → `409` |
| `POST` | `/api/menu/:date/pin` | `member` | Pin menu and write immutable `menu_versions` snapshot; checks `updated_at` → `409` |
| `POST` | `/api/menu/:date/swap` | `member` | Swap one dish in a slot with a named candidate or AI-picked replacement; checks `updated_at` → `409` |
| `DELETE` | `/api/menu/:date` | `member` | Requires `?updated_at=Timestamp`; `204` removes the menu, dishes, versions and shares. Shopping checks remain. |
| `GET` | `/api/menu/:date/share` | `member` | Inspect active share link metadata for `:date` |
| `PUT` | `/api/menu/:date/share` | `member` | Create, rotate, or revoke public share link |
| `GET` | `/api/shares/:token` | `public` | Read frozen `MenuVersionSnapshot` for `/s/[token]` SSR and viewers |

Contract details:

- `GET /api/menu/:date`: returns `{ menu: MenuDetail | null, active_constraints: AppliedConstraints }`. Never auto-mutates on `GET`.
- `POST /api/menu/:date/generate` body:
  `{ mode: GenerateMode, slots?: MealSlot[], servings_scale?: number, use_up_food_ids?: string[], max_cook_minutes_override?: integer, updated_at?: Timestamp }`.
  - Runs hard filters across `settings.exclusions`, `settings.allergens`, `max_cook_minutes`, `avoid_days` over pinned `menus` and `meal_logs`, `use_up_food_ids` canonical food intersection, and meal-eligibility.
  - With eligible candidates, the AI composer picks the slot dishes from the pool and returns `200 { menu, unsatisfied_constraints, rationale }`; each dish carries an `ai` `RecommendationReason`. Unknown model ids are dropped; a requested slot left empty answers `502 LLM_UNAVAILABLE`. Without LLM configuration answers `503 LLM_NOT_CONFIGURED`.
  - An empty pool returns `422 VALIDATION_ERROR` with `field: "constraints"` and `unsatisfied_constraints[]`. The stored menu stays unchanged.
  - Generating, editing or swapping on an existing menu increments `current_version` for both drafts and pinned menus.
- `POST /api/menu/:date/swap` body:
  `{ slot: MealSlot, replace_recipe_id: string, mode?: GenerateMode, with_recipe_id?: string, updated_at: Timestamp }`. Replaces only the target dish, preserving sibling slots and storing updated `RecommendationReason[]`. Without `with_recipe_id` the model picks the replacement from the eligible pool (same `503`/`502` degradation); `422 VALIDATION_ERROR` when the pool is empty.
- `PUT /api/menu/:date/share` body:
  `{ action: 'create' | 'rotate' | 'revoke', expires_in_hours?: integer | null }` where `expires_in_hours` is `1..8760` or `null`. `create` and `rotate` ensure the current `menus` state is captured in an immutable `menu_versions` row, revoke any prior active token on `rotate`, and issue a fresh 32-byte base64url `token`.
- `GET /api/shares/:token`: returns `{ token, expires_at, snapshot: MenuVersionSnapshot }`; returns `404 NOT_FOUND` when unknown and `410 SHARE_EXPIRED` when revoked or expired. Exposes zero user emails, logs, settings, memories, pantry rows, or live `shopping_checks`.

### 4.6 Shopping list

| Method | Path | Scope | Summary |
| --- | --- | --- | --- |
| `GET` | `/api/shopping/:date` | `member` | Merged aisle-grouped list derived from `:date` menu + `pantry` + `shopping_checks` |
| `PUT` | `/api/shopping/:date/checks` | `member` | Commutative batch checkoff sync by `food_key` and `client_ts` |

Contract details:

- `GET /api/shopping/:date` scales each planned dish's ingredients by `servings_override / recipe.servings` when `servings_override` is set and by `menu.servings_scale` otherwise, groups items by `food_key` as `food:{food_id}` or `raw:{normalized_name}`, sums convertible `grams` while retaining unconvertible `{ raw_amount_text, raw_unit, recipe_name }[]` entries alongside, marks `in_pantry: boolean`, and overlays `shopping_checks`.
- `PUT /api/shopping/:date/checks` body:
  `{ checks: Array<{ food_key: string, checked: boolean, client_ts: ClientEpochMs }> }` for `1..200` items. Returns updated `{ date, checks: ShoppingCheckState[] }`.

### 4.7 Meal logs and review

| Method | Path | Scope | Summary |
| --- | --- | --- | --- |
| `GET` | `/api/logs` | `member` | List meal logs filtered by `from?`, `to?`, `meal?`, `member_id?`, `recipe_id?` |
| `POST` | `/api/logs` | `member` | Create one or more meal log entries, idempotent via `request_id` |
| `GET` | `/api/logs/:id` | `member` | Fetch single meal log entry |
| `PUT` | `/api/logs/:id` | `member` | Edit `date`, `meal`, `servings_eaten`, `rating`, `note`; checks `updated_at` → `409` |
| `DELETE` | `/api/logs/:id` | `member` | Delete meal log entry returning `204` |
| `GET` | `/api/review` | `member` | Aggregate household intake, balance, variety, and ratings over `?days=14` |

Contract details:

- `POST /api/logs` body:
  `{ request_id: string, date: LocalDate, meal: LogMealSlot, member_id?: string, items: Array<{ name: string, recipe_id?: string | null, servings_eaten?: number, rating?: 1..5 | null, note?: string | null }> }` requiring `items.length >= 1`.
  - Linked logs freeze per-serving nutrition scaled by `servings_eaten`, the dish role and food-group grams in `nutrition_snapshot`.
  - When `recipe_id` is omitted or `null`, stores `nutrition_snapshot = null`.
- `PUT /api/logs/:id`: changing `servings_eaten` scales the existing frozen `nutrition_snapshot` proportionally without re-reading current `recipes` ingredients, preserving historical snapshot isolation.
- `GET /api/review` defaults to 14 days ending today in `settings.timezone`. See `ReviewResponseSchema` in `packages/domain/src/schemas/log.ts`.
  Missing snapshot data contributes to `missing_dish_role_logs_count` and `missing_pagoda_logs_count`, not to group totals.

### 4.8 Nutrition estimation

| Method | Path | Scope | Summary |
| --- | --- | --- | --- |
| `GET` | `/api/nutrition/estimate` | `member` | Deterministic nutrient and sodium breakdown for `?recipe_id=&servings=` |

- Query: `recipe_id: string`, `servings?: number` defaulting to `recipe.servings`.
- Returns `NutritionEstimate` plus per-ingredient trace `{ ingredient_id, raw_name, resolved_food_name, edible_grams, kcal, protein_g, carbs_g, fat_g, sodium_mg, status: 'resolved' | 'kcal_override_only' | 'unmatched_food' | 'unconvertible_amount' | 'optional_skipped' }[]`.

### 4.9 Family settings and memories

| Method | Path | Scope | Summary |
| --- | --- | --- | --- |
| `GET` | `/api/settings` | `member` | Read family `SettingsPayload` + `updated_at` + family member directory |
| `PUT` | `/api/settings` | `member` | Replace `SettingsPayload`; checks `updated_at` → `409` and reschedules cron timezone |
| `PUT` | `/api/members/me` | `member` | Set the current member's avatar (`avatar_style` from `AVATAR_STYLES` + `avatar_seed`); returns the updated member |
| `GET` | `/api/memories` | `member` | List assistant memories filtered by `active?: boolean` |
| `POST` | `/api/memories` | `member` | Confirm and persist memory, idempotent via `request_id` |
| `PATCH` | `/api/memories/:id` | `member` | Toggle `active` or update `content` |
| `DELETE` | `/api/memories/:id` | `member` | Permanently delete memory returning `204` |

### 4.10 Assistant: 饭搭子

| Method | Path | Scope | Summary |
| --- | --- | --- | --- |
| `POST` | `/api/assistant/chat` | `member` | Stateless turn returning prose reply + server-validated `AssistantProposalSet` |
| `GET` | `/api/assistant/status` | `member` | Active assistant mode without credentials |

Contract details:

- `GET /api/assistant/status` → `200 { llm_configured: boolean, memory_enabled: boolean }`. Never exposes endpoint URLs, model names with embedded keys, or env var values.
- `POST /api/assistant/chat` body:
  `{ message: string, context_date?: LocalDate, join_point?: 'chat' | 'capture' | 'plan' | 'swap' | 'log' | 'review' }` where `message` is `1..4000` characters.
  - Server orchestrator builds bounded context: active `memories` iff `settings.memory_enabled === true`, 14-day review digest, `pantry`, hemisphere `Season`, cached Open-Meteo weather, and `<= 20` post-hard-filter candidate recipes with `NutritionEstimate`. Prior chat transcripts and credentials are never sent.
  - Outbound LLM call uses a plain `fetch` with a `40 s` total timeout; a gateway rejecting `response_format` is retried once without it. Invalid recipe IDs, invalid meal slots, and memory items whose `evidence_quote` is not a verbatim substring of `message` are dropped server-side.
  - `context_date` defaults to today in `settings.timezone`. The response includes `reply`, `proposals` and `dropped_proposals_count`.
    For a proposed edit to an existing menu, pass the returned `menu_updated_at` as `updated_at` when confirming the draft.
  - Chat does not write data. An unconfigured model returns `503 LLM_NOT_CONFIGURED`; a failed call returns `502 LLM_UNAVAILABLE`.

### 4.11 Backup and restore

| Method | Path | Scope | Summary |
| --- | --- | --- | --- |
| `POST` | `/api/backup/export` | `member` | Stream portable versioned archive as `.tar.zst` or `.zip` |

Contract details:

- `POST /api/backup/export` query: `format?: 'tar.zst' | 'zip'` defaulting to `'tar.zst'`. Reads SQLite via a consistent snapshot transaction, bundles `manifest.json` matching `BackupManifest`, table JSON dumps, and `data/photos/`, and streams with `Content-Disposition: attachment; filename="menutoday-YYYYMMDD-HHmmss.tar.zst"`.
- Restore is offline only. See [backup and restore](Architecture.md#10-deployment-and-operations) for the CLI procedure.

### 4.12 Families and membership

| Method | Path | Scope | Summary |
| --- | --- | --- | --- |
| `GET` | `/api/families/me` | `member` | Current family with member directory and own `role`; `200 { family: null }` when the user has none |
| `POST` | `/api/families` | `member` | Create family `{ name }`; creator becomes `owner`; `409 ALREADY_IN_FAMILY` when already in one |
| `PUT` | `/api/families/me` | `member` | Rename own family `{ name }`; `owner` only → `403 FORBIDDEN` otherwise |
| `DELETE` | `/api/families/me` | `member` | Exit family; owner exit promotes the earliest-joined remaining member, last-member exit deletes the family and its data |
| `GET` | `/api/families/me/members` | `member` | Family member directory |
| `POST` | `/api/families/invitations` | `member` | Issue reusable invitation link `{ expires_in_hours?: integer \| null }`; any member may invite |
| `GET` | `/api/families/invitations` | `member` | List active invitations; revoked and expired links are hidden |
| `DELETE` | `/api/families/invitations/:id` | `member` | Revoke invitation; creator or `owner` |
| `POST` | `/api/families/join` | `member` | Join by `{ token }` as `member`; `409 ALREADY_IN_FAMILY`, `404 NOT_FOUND`, or `410 INVITATION_EXPIRED` |
| `GET` | `/api/families/invite/:token` | `public` | Invitation preview `{ family_name, expires_at, valid }` for the `/join/[token]` page |

Contract details:

- `GET /api/families/me` → `200 { family: { id, name, role, created_at, members: HouseholdMember[] } | null }`.
- `DELETE /api/families/me` runs inside one `IMMEDIATE` transaction: deleting the acting
  `family_members` row, promoting `MIN(joined_at)` to `owner` when the owner leaves others
  behind, and deleting the `families` row when nobody remains — `ON DELETE CASCADE` removes
  only family-shared data (menus, shopping checks, settings, invitations). User-owned rows
  (recipes, logs, drafts, memories, pantry) survive with their owner and reappear in the
  merged view of whichever family the user joins next.
- `POST /api/families/join` re-checks family membership inside the same transaction as the
  membership insert, so concurrent joins cannot double-place a user; `family_members.user_id`
  uniqueness is the final guard.

## 5. API invariants

1. **Zero drift across the type boundary.** Regenerate `/api/openapi.json` and `packages/api-client` after API schema changes (`npm run codegen:api`); committed generated artifacts must match the spec.
2. **No silent overwrites.** Every shared full-entity `PUT` and menu state transition checks `updated_at` transactionally and returns `409 VERSION_CONFLICT` with `current` on mismatch.
3. **Hard filters and honesty on the wire.** `/api/menu/:date/generate` never relaxes exclusions, allergens, `max_cook_minutes`, or `avoid_days`; the AI composer only picks from the filtered pool and its picks are re-validated server-side. `/api/capture/*` labels every AI-completed field and persists nothing without explicit preview confirmation; `/api/logs` and `/api/nutrition/estimate` never coerce unknown nutrients to `0`.
4. **Connect-time SSRF isolation.** Every outbound URL fetch in `/api/capture/extract` resolves DNS and validates IP ranges inside `undici` `connect.lookup` on initial request and every manual redirect hop.
5. **Public share isolation.** `GET /api/shares/:token` reads exclusively from frozen `menu_versions.snapshot` and never joins live household tables.
6. **Proposals, never side effects, from the model.** `/api/assistant/chat` is side-effect-free on domain tables, and `/api/assistant/status` and `/api/backup/export` never emit secrets or session tokens.
7. **User-owned storage, family-merged view.** Every read of user-owned data resolves the
   acting user's current `family_members` list and filters `owner_user_id IN (members)` (or
   `IS NULL` for seed recipes); menus, shopping checks, and settings filter by `family_id`.
   `403 FAMILY_REQUIRED` gates users without a family and `403 FORBIDDEN` gates owner-only
   actions. Invitation tokens are the only cross-family write path.
