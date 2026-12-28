# Architecture — menutoday

Full-TypeScript stack, decoupled: a Fastify 5 API server and a Next.js frontend,
one repo, one SQLite file. Core domain logic lives in framework-agnostic packages,
so either side can be replaced without touching the other.

## 1. Stack

| Layer | Choice | Why |
| --- | --- | --- |
| API server | Fastify 5 (`trustProxy: true`) | Fast, schema-first, first-party plugins for CORS, multipart, swagger; one Node process owns all data |
| Frontend | Next.js (App Router) + TanStack Query | Client-side app calling the API; SSR reserved for public share pages (`/s/[token]`) that need OG tags |
| Styling | Tailwind CSS v4 + DaisyUI 5 | `apps/web/src/themes.ts` drives both the theme switcher and CSS generation via `app/theme-plugin.mjs` |
| Language | TypeScript strict, everywhere | Single type system from DB rows to UI |
| DB | SQLite (`better-sqlite3`) + Drizzle ORM | Family-scale data; WAL + FK + short transactions; `drizzle-kit` SQL migrations + FTS5 search |
| Auth | Better Auth (Drizzle adapter, Fastify handler) | Email/password + httpOnly sessions; schema generated for Drizzle (`users`, `sessions`, `accounts`, `verifications`) |
| Validation | Zod v4 (`fastify-type-provider-zod`) | Shared schemas across routes, capture extraction, and forms; responses serialize via `z.output` |
| Type boundary | `@fastify/swagger` OpenAPI → `@hey-api/openapi-ts` | Generates fetch SDK, `@tanstack/react-query` hooks/keys, and matching `zod` client schemas |
| Outbound HTTP | `undici` guarded `Agent` + `ipaddr.js` | Connect-time `connect.lookup` private-IP rejection and bounded manual redirect inspection |
| Images | `sharp` | WebP conversion, thumbnails, EXIF rotation, metadata stripping |
| PWA | Web App Manifest | Installable, Screen Wake Lock, clipboard intake |
| Scheduling | `node-cron` + `job_runs` table | Timezone-aware daily hot SQLite snapshot backup |
| UI text | `next-intl` (zh/en) | Client-side locale switcher and message catalogs under `apps/web/messages` |
| Tests | Vitest + Playwright | Unit for domain pipelines, integration via `fastify.inject`, e2e for user flows, drift checks |

Decision record: the frontend and backend are deliberately decoupled instead of a
monolithic full-stack UI framework. Cost: typed boundary, cookies, two deploy
artifacts — recovered by OpenAPI + TanStack Query codegen and same-site reverse proxying
(§4, §10). Benefit: the API serves any future client (including native mobile clients), and neither
app carries the other's runtime constraints.

## 2. System shape

```mermaid
flowchart LR
    B["Browser / PWA"] -->|"Same-origin proxy"| API["Fastify 5 API"]
    SSR["Next.js SSR (/s/[token])"] -->|"INTERNAL_API_URL"| API
    API --> AUTH["Better Auth"]
    API --> DOMAIN["packages/domain"]
    DOMAIN --> REC["Recommendation engine"]
    DOMAIN --> NUT["Nutrition engine"]
    DOMAIN --> IMP["Capture pipeline (AI)"]
    DOMAIN --> AST["Assistant orchestrator"]
    API --> IMG["packages/images (sharp)"]
    API --> DB[("SQLite WAL + FTS5 / Drizzle")]
    REC --> WX["Open-Meteo (guarded fetch)"]
    IMP --> WEB["Public recipe sources (guarded fetch)"]
    NUT --> REF[("Bundled CFCT + USDA reference")]
```

```text
apps/api/            Fastify 5: route registration, auth mount, swagger, cron jobs
apps/web/            Next.js: app router pages, components, manifest
packages/domain/     zod v4 schemas, recommendation, generation, nutrition, capture, shopping, assistant
packages/db/         drizzle schema, SQL migrations, FTS5 sync, backup/restore
packages/images/     sharp pipeline
packages/api-client/ generated SDK + TanStack Query hooks + Zod schemas; sole frontend API layer
sources/HowToCook/   git submodule (Anduin2017/HowToCook), seed recipes
data/                sqlite file, hot snapshots, photos, built nutrition reference (API volume)
scripts/             build-nutrition-reference.ts, build-htc.ts, seed.ts, backup.ts, check-docs.ts
```

`packages/domain` has zero I/O dependencies except an injected guarded `fetch` interface for
weather, capture page fetches, and model calls. The frontend never hand-writes `fetch` or query keys:
every call goes through `packages/api-client`.

## 3. Data model

SQLite with WAL mode, `PRAGMA foreign_keys = ON`, and `drizzle-kit` SQL migrations applied on
boot. Because SQLite ignores `PRAGMA foreign_keys = OFF` inside a transaction during Drizzle
column/table rebuilds, the boot migrator toggles `foreign_keys = OFF` outside `migrate()`,
restores `foreign_keys = ON` in `finally`, and asserts `PRAGMA foreign_key_check` is empty.

| Table / Virtual | Key columns | Notes |
| --- | --- | --- |
| `users` (+ auth tables) | Better Auth managed (`users`, `sessions`, `accounts`, `verifications`) | generated via Better Auth CLI for Drizzle |
| `families` | id, name, created_by | tenancy unit; creator is first member and owner |
| `family_members` | family_id FK, user_id FK UNIQUE, role (`owner` \| `member`), joined_at | `UNIQUE (user_id)` = one family per user |
| `invitations` | id, family_id FK, token UNIQUE, expires_at, revoked_at | reusable join links |
| `canonical_foods` | id, name UNIQUE, pagoda_group, nutrition_id, market_aisle | shared hub for exclusions, pantry, shopping merge, nutrition |
| `food_aliases` | alias PK, food_id FK, source (`seed` \| `user`) | CN/EN synonyms + user-confirmed parse corrections |
| `recipes` | id, name, dish_role, prep_minutes, cook_minutes, servings, seasons, tags, payload JSON, source_url, source_raw JSON, owner_user_id nullable, created_by, updated_at | `payload` holds full steps/notes; `owner_user_id IS NULL` marks global read-only seed rows; `source_raw` preserves original JSON-LD/HTML extract |
| `recipe_ingredients` | id, recipe_id FK, food_id nullable FK, raw_name, raw_amount_text, raw_unit, grams nullable, group_label, optional | preserves display text when `grams` is unconvertible |
| `recipes_fts` | virtual `fts5(name, ingredients_text, steps_text, tags_text, tokenize='trigram')` | trigger-synced; handles `>=3`-char substrings |
| `recipe_photos` | id, recipe_id FK, webp_path, thumb_path, sort | files under `data/photos/`, never DB blobs |
| `menus` | id, family_id FK, date, status (`draft` \| `pinned`), current_version, servings_scale, updated_at | unique(`family_id`, `date`); supports guest scaling |
| `meal_plans` | id, menu_id FK, slot, recipe_id FK, sort, servings_override nullable | unique(`menu_id`, `slot`, `recipe_id`) |
| `menu_versions` | id, menu_id FK, version, snapshot JSON, created_at | unique(`menu_id`, `version`); immutable from creation |
| `shopping_checks` | family_id FK, date, food_key, checked, client_ts, updated_by | PK(`family_id`, `date`, `food_key`); monotonic `client_ts` toggle |
| `meal_logs` | id, owner_user_id, member_id, name, recipe_id nullable FK, date, meal, servings_eaten, rating, note, nutrition_snapshot JSON | user-owned; recipe delete → `SET NULL`; snapshot survives |
| `log_batches` | request_id PK, fingerprint, created_at | idempotent log & draft confirmation dedup |
| `drafts` | id, owner_user_id, name, narration, source_url, payload JSON, created_by, created_at | "还想做的菜" and pending capture drafts |
| `memories` | id, owner_user_id, content, evidence_quote, active, created_by, created_at | user-owned, inspectable, toggleable assistant memories |
| `pantry` | id, owner_user_id, food_id nullable FK, name, grams nullable, updated_at | user-owned rows merged per family; filtering and shopping pre-check input |
| `settings` | per-family row JSON + `updated_at`: exclusions, allergens, max_cook_minutes, avoid_days, kcal_target, adult_equivalent_factor, timezone, location, memory_enabled | PK `family_id`; optimistic concurrency via `updated_at` |
| `shares` | token PK, menu_version_id FK, expires_at, created_by | read-only public links |
| `nutritions` | id, name UNIQUE, kcal, protein, carbs, fat, sodium_mg, edible_ratio, rehydration_factor, per_piece_g, source_code, source_url | built by script from CFCT + USDA Foundation Foods |
| `job_runs` | job_name, run_key PK, ran_at, status | idempotent cron execution ledger |

Hybrid CJK search (`packages/db/search`): SQLite FTS5 `unicode61` cannot segment Chinese, while
`trigram` returns zero rows for `<3`-character tokens. Queries extract `>=3`-character tokens
into quoted FTS5 `trigram` `MATCH` clauses and resolve 1–2-character CJK tokens (e.g. `牛肉`,
`豆腐`) through indexed `canonical_foods` / `food_aliases` prefix lookups plus parameterized
`LIKE` over `recipes.name` and `tags` (`<2 ms` at household scale).

## 4. API design

JSON API under `/api/*` on Fastify 5. Zod v4 schemas in `packages/domain/schemas` are the
single source of truth; `fastify-type-provider-zod` validates inputs and serializes outputs,
`@fastify/swagger` emits `/api/openapi.json`, and `@hey-api/openapi-ts` generates
`packages/api-client` (SDK + `@tanstack/react-query` options + client Zod schemas). Regenerate
the client whenever the OpenAPI spec changes; generated artifacts must never drift from it.

```text
GET/POST/PUT/DELETE  /api/recipes[/:id]           + PATCH /favorite (PUT checks updated_at → 409)
POST                 /api/capture/search|extract|save
POST                 /api/capture/extract/:id/clarify
GET/POST/PUT/DELETE  /api/capture/drafts[/:id]
GET/POST/DELETE      /api/foods/aliases           user-learned ingredient & unit aliases
GET                  /api/menu/:date              current menu + version metadata
POST                 /api/menu/:date/generate     mode=smart|random|balanced
PUT                  /api/menu/:date              create / scale servings / edit slots
DELETE               /api/menu/:date              updated_at query parameter
POST                 /api/menu/:date/pin|swap
GET/PUT              /api/menu/:date/share        create/rotate/revoke link
GET                  /api/shopping/:date          merged aisle list + pantry pre-check
PUT                  /api/shopping/:date/checks   commutative checkoff by (food_key, client_ts)
GET                  /api/logs[/:id]              + POST (idempotent request_id) / PUT / DELETE
GET                  /api/review?days=14
GET/PUT              /api/settings                checks updated_at → 409
GET/POST/PATCH/DEL   /api/memories[/:id]          inspect, confirm, toggle active, delete
GET                  /api/nutrition/estimate?recipe_id=
POST                 /api/assistant/chat          proposals as validated drafts
GET                  /api/assistant/status        active mode, no credentials
POST                 /api/backup/export           stream a portable archive
ALL                  /api/auth/*                  Better Auth handler (isolated from JSON parser)
GET                  /api/health
```

Auth & proxy plumbing: `/api/auth/*` forwards headers (`fromNodeHeaders`) and raw request streams
in an encapsulated Fastify plugin scope so Fastify's default JSON body parser does not consume
the stream ahead of Better Auth. In development, credentialed CORS allows `localhost` only. In
production, a reverse proxy maps `/` → Next and `/api` → Fastify (`trustProxy: true`) on one
origin, keeping cookies first-party with CORS disabled; Next SSR on `/s/[token]` calls Fastify
directly over `INTERNAL_API_URL` (`http://127.0.0.1:3001`) to avoid public TLS hair-pinning.

Errors follow `{ code, message, field? }`; mutable entity conflicts return `409` with the latest
server state; the capture pipeline returns either a validated preview or a named failure reason.

Menu PUT and generation omit `updated_at` only to create a menu. Edits, regeneration, pin,
swap and delete require the current `updated_at`. A revision mismatch returns `409 VERSION_CONFLICT`
with `current` set to the latest menu or `null`. Generation and AI swaps check the revision
before calling the model and again in the write transaction.

Review `end_date` and assistant `context_date` default to today's date in the family's IANA `timezone`.

## 5. Recommendation pipeline

`packages/domain/recommendation/` — pure functions over repository interfaces, unit-testable
without a server.

```text
candidates = meal-eligible recipes (excludes condiment & alcoholic drink roles)
  → hard filters: exclusions(+allergen groups, canonical_foods + food_aliases)
                  cook_minutes ≤ max_cook_minutes
                  recent-dedup(avoid_days, cooking history ∪ meal_logs)
                  pantry/use-up canonical food hit required when requested
  → compose: AI composer (packages/domain/generation) over three prompt channels —
            system prompt carries rules and household preferences (mode semantics,
            kcal target, pagoda targets × adult_equivalent_factor);
            a labeled recipe-resource section carries the full filtered pool, uncapped,
            each candidate slim: id, name, short description, dish_role, cook_minutes,
            per-serving kcal/sodium, favorite, rating, pantry-hit ratio;
            the context section carries date, season, weather, pantry and
            use-up names, active memories, recent-cooking summary
  → verify: every recipe_id re-checked against the eligible pool; unknown ids
            dropped, duplicate ids collapsed, an empty requested slot fails
            with 502 LLM_UNAVAILABLE
  → balance: bottom-up canonical ingredient grams + sodium_mg
             against Pagoda-2022 targets × adult_equivalent_factor
  → output: slot items each with an ai reason, plus a day rationale
```

Invariants: filters run before composition and are never sent to the model for relaxation;
the composer can only pick from the filtered pool; balance is computed deterministically
server-side from canonical ingredients; every result carries `reasons[]`. If the filtered pool
is empty, generation returns `422 VALIDATION_ERROR` with `field: "constraints"` and
`unsatisfied_constraints` without calling the model or writing a menu.

The composer lives in `packages/domain/generation/` — pure prompt-building and validation
functions over the filtered pool, testable with a stubbed LLM caller. Degradation is AI-only:
`503 LLM_NOT_CONFIGURED` without credentials, `502 LLM_UNAVAILABLE` on transport or
schema-validation failure; there is no rule-based fallback path.

## 6. Nutrition pipeline

`packages/domain/nutrition/` — deterministic estimation.
Ingredient → raw edible grams (declared grams > unit conversion via density/per-piece tables ×
`edible_ratio` ÷ `rehydration_factor` when input is soaked > missing) → per-100g lookup
(`kcal`, `protein`, `carbs`, `fat`, `sodium_mg`; package-label override allowed for `kcal` only) →
sum across recipe (including soy sauce, bean paste, oil, and salt) → scale by `servings` →
freeze snapshot at log time × `servings_eaten`.

Review counts `dish_role` and sums `pagoda_grams` from log snapshots only. Serving edits
rescale nutrients and grams, not roles. Missing fields in legacy or name-only logs count
separately in `missing_dish_role_logs_count` and `missing_pagoda_logs_count`. With no recorded
group weights, `pagoda_coverage` is `[]`.

`scripts/build-nutrition-reference.ts` builds the reference table from pinned digitized *China
Food Composition Table (6th Ed.)* records (primary for Chinese ingredients and condiments) plus
*USDA FoodData Central Foundation Foods*, recording `source_code` and `source_url` on every row.
`complete` is `true` only when every non-optional ingredient resolves.

## 7. Capture pipeline

`packages/domain/capture/` — AI-native extraction. The deterministic parser cascade
(JSON-LD → microdata → site adapters → text heuristics) is removed; the model is the parser,
the server is the validator, and the user is the confirmer.

1. Intake normalization: JSON input is classified into URL / text / photos.
   Photos are uploaded through `POST /api/photos` first and passed as `PhotoDescriptor[]`; the
   pipeline reads the content-hashed WebP files by descriptor (path-validated) as vision parts;
   URLs are fetched
   through the shared `undici.Agent` guard — pre-validated scheme (`https:`) and IP literals,
   connect-time `connect.lookup` (`all: true`) rejecting private, loopback, link-local, and
   cloud-metadata IPv4/IPv6 ranges (`ipaddr.js`), 2 MB body cap, 10 s timeout, `≤3` manual
   redirect hops re-validated each hop, cross-host redirects only from allowlisted shortener
   hosts (e.g. `xhslink.com` → `xiaohongshu.com`) preserving security query tokens
   (`xsec_token`, `xsec_source`) on the fetch URL while stripping tracking noise from the
   stored display `source_url`. No cookies, no login, no CAPTCHA circumvention.
2. Model extraction: a single vision-capable OpenAI-compatible `POST /chat/completions` with
   structured JSON output and a 40 s total timeout over a plain `fetch` (the endpoint is
   operator-configured, so the SSRF page-fetch guard does not apply); gateway responses that
   reject `response_format` retry once without it; model output parsing tolerates fenced JSON
   blocks and content-parts arrays. The model
   receives the page text, transcribed text, and/or images and returns name, `dish_role`,
   ingredients with amounts, steps, times, servings, tags, optional per-field completions,
   and at most 3 clarification questions.
3. Server validation: model output is Zod-validated; invalid output is rejected, never
   repaired — the call fails with `502 LLM_UNAVAILABLE`. Ingredient canonicalization
   is deterministic server-side against `canonical_foods` / `food_aliases`; unmatched rows
   carry `candidate_foods[]`. Fields the model completed from its own knowledge are recorded
   in `ai_completed_fields`; fetched JSON-LD and raw page payload persist as `source_raw`.
4. Clarification: when questions are returned, the preview is stored in an in-memory
   extraction session (`1 h` TTL, never persisted or backed up); answering re-runs only the
   model refinement over the stored intake. A lost session means re-submitting the intake.
5. Name search: the local library is searched via FTS5 first; the model runs a generic web
   search through its gateway's native `web_search` tool to surface real recipe pages, at
   most 3 are guarded-fetched, and the AI summarizes the fetched page texts into one or
   more structured recipes — distinct source versions become separate entries. `source_raw`
   retains every fetched payload and per-recipe `ai_completed_fields` mark only ungrounded
   completions. When no page can be fetched, the model produces a clearly labeled
   AI-knowledge fallback draft from memory instead. Results stay previews until confirmed.
6. Degradation: without LLM configuration, extraction / clarify / search return
   `503 LLM_NOT_CONFIGURED`; model failure returns `502 LLM_UNAVAILABLE`.
   `POST /api/capture/save` and all draft routes remain deterministic CRUD.

Seed import: `scripts/build-htc.ts` parses all ten `sources/HowToCook/dishes/*` directories
(pinned submodule, The Unlicense) through a deterministic directory-to-`dish_role` map,
extracting formula/range amounts into `raw_amount_text` + nominal `grams`, sub-headings into
`group_label`, soaking vs. active times into `prep_minutes` / `cook_minutes`, and routing photos
through `packages/images`. Keyed on submodule file path for idempotent in-place updates. The
seed importer stays deterministic and offline; it does not use the model.

## 8. Image pipeline

Uploads arrive through `POST /api/photos` and are referenced by capture extraction and recipe
saves; `@fastify/multipart` enforces file count
and size limits on the API. `packages/images` (`sharp`) EXIF-rotates, converts to WebP, emits
display (`≤1600px`) and thumbnail (`≤480px`) variants, strips metadata, and writes content-hashed
files under `data/photos/{yyyy}/{hash}.webp` referenced by `recipe_photos`.

## 9. PWA and sharing

- Intake & installability: Next serves the manifest (`standalone`, theme colors). `/capture`
  surfaces a one-tap clipboard paste banner on focus as the clipboard intake path.
- Cook mode ergonomics: acquires `navigator.wakeLock.request("screen")` inside the user's entry
  tap handler (required by iOS Safari 18.4+ Home Screen PWAs) and re-requests on
  `visibilitychange` when returning to foreground.
- Concurrency boundary: full-entity edits (`recipes`, `menus`, `settings`) require live
  connectivity and `updated_at` conflict checks so household members never silently overwrite
  each other.
- Outbound sharing: `navigator.share({ title, url })` when available, `/s/[token]` links with
  optional expiry otherwise. Next renders OG previews via `INTERNAL_API_URL`. Pinning or sharing
  freezes the current version once, even when sharing a draft. Edits, regeneration and swaps
  increment `current_version` for drafts and pinned menus; only pinned menus automatically
  snapshot each new version. Links keep serving their original snapshot.

## 10. Deployment and operations

- Two processes behind one reverse proxy terminating TLS on a single origin: `/` → Next
  (`next start`), `/api` → Fastify (`trustProxy: true`). `data/` lives on a persistent volume
  and the health check is `/api/health`.
- Loopback-only binding until auth bootstrap completes.
- Scheduled backup: `node-cron` runs at 03:30 in the first family's IANA `timezone`.
  `job_runs` uses the same local date to skip previously successful runs.
- Backup & restore:
  1. Daily hot SQLite snapshot via `better-sqlite3` `.backup()` in `backups/` beside the database,
     safe alongside active WAL readers/writers.
  2. Portable versioned archive (`scripts/backup.ts` and `/api/backup/export`): bundles
     schema-versioned JSON + `data/photos/` into `.tar.zst`/`.zip` (HTTP export) or
     `.tar.gz` (CLI default, format inferred from the output file extension). CLI export refuses to
     overwrite existing files.
  3. Restore is offline only, with no HTTP endpoint. Stop the API and all database writers,
     wait for backups to finish, then run `npm run backup -- restore <archive> --service-stopped`
     from the repo root. Match `DATABASE_PATH` and `PHOTOS_DIR` to the service; defaults are
     `data/menu_today.db` and `data/photos`. The CLI stages archives up to 500 MiB and verifies
     the migration hash, tables, photo hashes and SQLite integrity before replacing both targets.
     It retains the originals in `backups/pre-restore-*` beside the database and attempts rollback
     on failure. If `<DATABASE_PATH>.restore-pending` remains, keep writers stopped. Use the paths
     in that file to recover the database and photos before removing the marker and restarting.
- Secrets (`AUTH_SECRET`, optional `FDC_API_KEY`, optional LLM config) live solely in env vars,
  never in logs, status endpoints, or backups.

## 11. Testing

- Unit: recommendation hard filters and scoring table, bottom-up Pagoda + `sodium_mg` balance,
  nutrition unit/edible/rehydration conversions, `HowToCook` formula/sub-group parser, capture
  extraction orchestration with a fake model (schema rejection, `ai_completed_fields` labels,
  clarify session lifecycle and TTL), deterministic ingredient canonicalization, CJK hybrid
  search (`1–2` char vs `>=3` char queries), idempotent `request_id` & `client_ts` merges.
- Migration & backup: Drizzle migration replay on non-empty FK-linked SQLite databases (verifying
  table-rebuild safety and `foreign_key_check`), plus archive backup/restore round-trip.
- Security & integration: `fastify.inject` route suite including `409` concurrency conflicts,
  auth session boundaries, and `undici` SSRF guard tests against loopback, private CIDRs, IPv6
  mapped literals, and cross-host shortener redirect hops.
- Drift checks: fail when `packages/api-client` drifts from `/api/openapi.json` (`npm run
  codegen:api`) or when section structure in `Design.zh-CN.md` / `Architecture.zh-CN.md` drifts
  from normative `Design.md` / `Architecture.md` (`scripts/check-docs.ts`).
- E2E (Playwright): AI capture with a stubbed model (paste + photo intake → clarify → labeled
  preview → save) → menu generate/scale → pin → share → logged-out `/s/[token]` OG & read-only
  check; market checkoff sync; log → 14-day review.

## 12. Security

- Better Auth httpOnly, `SameSite=Lax`, `Secure` session cookies over a single production origin;
  `trustedOrigins` and localhost-only dev CORS enforced explicitly.
- Strict Zod v4 validation at every HTTP, capture, backup, and LLM output boundary.
- Public `/s/[token]` routes are read-only, high-entropy token-gated, optionally expiring, and isolated to
  frozen `menu_versions` snapshots.
- SSRF & untrusted HTML defense: connect-time DNS/IP pinning via `undici` `connect.lookup` blocks
  all private/loopback/link-local/metadata addresses across initial fetches and manual redirects;
  fetched markup is parsed as untrusted data and never rendered as raw HTML.
- Content-hashed filenames under `data/photos/`; zero user input in filesystem paths; staged
  archive extraction guards against zip-slip path traversal and decompression bombs.
- Assistant calls send no credentials and no chat history; API keys stay strictly server-side.

## 13. Assistant integration

`packages/domain/assistant/` — pure tool orchestrator, testable without a live model.

- Flow: message → context build (active `memories` if `memory_enabled`, recent-cooking summary, pantry,
  hemisphere season, weather) → recommendation hard filters → at most 20 eligible candidates
  with computed nutrition/sodium → model call → server validation → confirmable draft.
- Model contract: OpenAI-compatible `POST /chat/completions` with structured JSON output and a
  40 s total timeout over a plain `fetch`; sends only the current message and bounded
  context, never prior chat transcripts. Parsing tolerates fenced JSON blocks and
  content-parts arrays; a gateway rejecting `response_format` is retried once without it.
- Validation: proposed recipe IDs must belong to the post-filter candidate set; `memories`
  proposals must contain a verbatim `evidence_quote` substring of the current message; unknown
  dishes and invalid slots are dropped. Persisted writes happen only upon explicit user
  confirmation through standard Zod-validated routes (`request_id` idempotent).
- Degradation: the assistant is AI-only. Without `ASSISTANT_*` configuration the chat endpoint
  answers `503 LLM_NOT_CONFIGURED`; a failing model call answers `502 LLM_UNAVAILABLE`.
  `/api/assistant/status` exposes only `llm_configured` and `memory_enabled`.
- Rollout: P1 memory extraction; P2 conversational planner and slot swap;
  P3 natural-language log parsing and review narration.
