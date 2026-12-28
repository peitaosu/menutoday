# Design — menutoday

A mobile-first daily menu web app for a household: keep a recipe library, get a balanced
daily menu, pin and share it, and review what was actually eaten.

## 1. Goals

1. Recipe library with photos, ingredient lists, steps, tags, dish roles.
2. Daily menu: a recommended meal set with meat/vegetable balance (荤素配比) and energy/sodium
   breakdown, filtered by conditions the user controls.
3. One fixed daily menu per day that can be pinned, scaled, edited, and shared.
4. Meal records with a review view over recent history.

## 2. Non-goals

- Enterprise multi-tenancy: families are lightweight self-service groups created via
  invitation links, not organizations with billing, roles beyond `owner`/`member`, or admin
  consoles.
- Full inventory management with stock deduction. A simple pantry list feeds filtering only.
- Medical or diagnostic advice. Nutrition values are reference estimates, never prescriptions.
- Native apps. The web app is installable as a PWA.

## 3. Users and scenarios

Any number of families on one deployment; each family has 1–5 members sharing its dataset.
A registered user belongs to at most one family: the family creator is its first member and
`owner`, later members join through invitation links as equal editors, and a user exits a
family (owner exit promotes the earliest-joined remaining member) before joining or creating
another. Primary surface is a phone browser, at home
(deciding dinner) and in the market (checking the shopping list). Secondary surface is desktop.

| Moment | Scenario |
| --- | --- |
| Afternoon | Open home, see today's menu with balance summary, swap a dish, pin it |
| Market | Open the day's shopping list, check off items across family phones |
| Cooking | Open cook mode: screen stays awake, one step at a time, scaled amounts |
| After eating | Log what was eaten in seconds, optionally rate it |
| Weekend | Review the last 14 days, browse recipes, save a new one from a share link |

## 4. Features

### F1 Recipe library

- Recipe fields: name, description, photo(s), ingredient list (`raw_name`, `raw_amount_text`,
  `raw_unit`, optional `grams`, optional sub-group label such as marinade/sauce, `optional` flag),
  steps, tags, `dish_role`, seasons, `prep_minutes`, `cook_minutes`, servings, source attribution.
- Culinary `dish_role` drives meal-slot composition: 荤菜 meat, 素菜 vegetable, 荤素同炒 mixed
  stir-fry, 汤羹 soup, 主食 staple, 凉拌 cold dish, 甜品 dessert, 饮品 drink. Nutritional food-group
  grams are derived bottom-up from canonical ingredients rather than a single dish label.
- Ingredients resolve against `canonical_foods` and user-extensible `food_aliases` so exclusions,
  pantry hits, shopping-list merge, and nutrition share one identity.
- Favorites, hybrid CJK full-text search across name/ingredients/steps/tags (covering both
  1–2-character terms like 牛肉/豆腐 and longer phrases), and filters by tag, `dish_role`, and
  active `cook_minutes`.
- Every recipe keeps `source_url`, `source_name`, and `source_raw` payload so capture
  extraction can be re-run without re-fetching.
- Cook mode shows scaled ingredients beside the current step or in a disclosure on small screens.
  Each step timer keeps its deadline across navigation. The app requests a screen wake lock on
  entry and foreground return and shows whether it is active.

### F2 Recipe capture

AI-native and AI-driven: one intake surface, one intelligence pipeline. The user dumps
anything — a link, pasted or typed text, or photos — and a model structures it; the
server validates, the user confirms. There is no parser cascade and no user-selected mode.

- **Unified intake:** `/capture` is a single drop surface accepting a pasted URL, pasted or
  typed text, and up to 5 photos (handwritten recipe cards, chat-message screenshots,
  finished-dish photos). The server classifies the mix (URL / text / photos) and
  routes it; the user never picks an entry route.
- **AI extraction:** every capture runs through a vision-capable OpenAI-compatible model.
  URLs are first fetched through the SSRF guard and reduced to page text for the model;
  photos become vision parts. The model returns a structured draft (name, `dish_role`,
  ingredients with amounts, steps, times, servings, tags) that the server re-validates with
  Zod before anything is displayed. Ingredient canonicalization stays deterministic
  server-side: raw names are matched against `canonical_foods` / `food_aliases` after
  extraction, and low-confidence rows carry `candidate_foods[]` for one-tap alias binding
  during preview.
- **Labeled AI completion:** when the source lacks steps, times, or a usable `dish_role`,
  the model may fill them from its cooking knowledge. Every field it completed is listed in
  `ai_completed_fields` and badged `AI 补全` in the preview; source wording and `source_raw`
  survive beside the completion. Saving requires explicit confirmation of the preview —
  nothing unlabeled is ever persisted.
- **Conversational clarification:** instead of guessing, extraction may return at most 3
  questions (missing servings, ambiguous ingredient, unknown `dish_role`, absent steps).
  Answers continue the same extraction session; sessions live in API memory for 1 hour and
  are never backed up — losing one means re-submitting the intake.
- **AI-driven name search:** when only the name is known, the local library is searched
  first; the model then runs a generic web search through its gateway's native
  `web_search` tool to find real recipe pages, the server guarded-fetches at most 3, and
  the AI summarizes the fetched page texts into one or more structured recipes — the same
  dish legitimately exists in distinct versions (e.g. 家常版 vs 餐馆版), and each becomes its
  own entry when the sources support it. `source_raw` retains every fetched payload;
  fields no source covered are filled from cooking knowledge and listed per-recipe in
  `ai_completed_fields`; only when every fetch fails does the model produce a clearly
  labeled AI-knowledge fallback from memory. Results stay previews until confirmed.
- **Degradation:** capture extraction is AI-only. Without `ASSISTANT_*` configuration every
  extraction, clarification, and search call answers `503 LLM_NOT_CONFIGURED`; a
  failed or schema-invalid model call answers `502 LLM_UNAVAILABLE`. Saving
  (`POST /api/capture/save`) and all draft routes stay plain deterministic CRUD. The
  deterministic parser cascade (JSON-LD → microdata → site adapters → text heuristics) is
  removed from the capture path.

Attribution is retained on every save. Unfinished drafts ("还想做的菜") are part of backups.

Seed source: the [HowToCook](https://github.com/Anduin2017/HowToCook) repository ships as
a git submodule at `sources/HowToCook` and is imported by `scripts/build-htc.ts` under The
Unlicense. Its ten `dishes/` directories (`meat_dish`, `aquatic`, `vegetable_dish`, `soup`,
`staple`, `breakfast`, `semi-finished`, `dessert`, `drink`, `condiment`) map through an explicit
curatorial table: `condiment` and alcoholic `drink` entries remain searchable in the library but
are excluded from meal-slot generation; algebraic formulas, gram ranges, marinade sub-lists, and
soaking vs. active cooking times are parsed into structured fields alongside `raw_amount_text`.

Supported sources: any public page the SSRF-guarded fetch can reach, including pages
publishing schema.org `Recipe` JSON-LD and platform pages preserving required share query
tokens such as `xsec_token` and `xsec_source` on fetch while storing clean display URLs.
Site-specific DOM adapters are gone — extraction is the model's job. Failures are explicit;
the UI offers clarification, labeled AI completion, and draft fallbacks instead of filling
results with noise.

### F3 Daily recommendation

Stage one applies hard filters and never relaxes them. If no recipes qualify, generation
returns `422 VALIDATION_ERROR` with `unsatisfied_constraints` without creating or changing a menu.

Hard filters (server-side, always applied):

- Excluded canonical foods and allergen declarations, with alias groups (海鲜, 坚果, 乳制品,
  豆制品, 蛋) and CN↔EN synonym mapping via `food_aliases`.
- Max active `cook_minutes`.
- Recent-dedup: dishes cooked or logged within the last N days (default 14) are excluded,
  drawn from both cooking history and meal logs.
- Explicit "use up" ingredient list: at least one canonical food match required when provided.

Stage two is AI-driven composition: the model composes the day plan from the eligible pool.
The prompt is split into three channels. Rules and household preferences (mode semantics,
`kcal_target`, `adult_equivalent_factor`, Pagoda targets scaled by the factor) ride in the
system prompt. The recipe pool is passed in full, uncapped, as a labeled resource section —
the only place recipe ids may come from — with each candidate carrying just an id, name,
short description, and key data (`dish_role`, `cook_minutes`, per-serving kcal and sodium,
favorite, rating, pantry-hit ratio). After the model returns ids and reasons, the server
fetches the full recipe details for display. Everything situational is context the
recommendation is based on: date, hemisphere
season, weather, pantry names, "use up" foods, active `memories` when enabled, and the
recent-cooking summary. The model returns a slot plan, a one-line rationale, and a per-dish
reason in Chinese. The server re-validates every pick against the eligible pool — invalid
ids are dropped, and a requested slot left empty fails the call — computes the day balance
bottom-up itself, and persists each dish with an `ai` reason. The model never relaxes
filters, invents recipe ids, or supplies nutrition numbers.

Balance scoring (荤素配比) stays server-side and deterministic: the Chinese Food Guide Pagoda
(2022) food groups as per-adult baselines, scaled by the household's `adult_equivalent_factor`.
Day plans aggregate grams bottom-up from each recipe's canonical ingredients (so mixed dishes
like 鱼香肉丝 credit both meat and vegetable weight) and score weighted deviation from energy
target, macro ranges, and Pagoda group coverage — 谷薯类 200–300 g, 蔬菜 ≥300 g (深色 ≥1/2),
鱼禽肉蛋 120–200 g, 奶 ≈300 g, 大豆坚果 25–35 g, 油 ≤25–30 g, 盐 ≤5 g (`≤2000 mg` sodium,
including soy/bean-paste condiments). The generate response carries the model's `rationale`
alongside the computed `balance`.

Modes frame the composer, with guidance grounded in the 膳食指南 2022 meal-pattern rules:
`smart` (best fit for the household — pantry, favorites, ratings, season, weather, quick
weeknight cooking), `balanced` (餐餐有蔬菜 with dark vegetables ≈ half, 餐餐有谷类,
complementary 荤素 pairs, 鱼禽蛋瘦肉 120–200 g/adult/day preferring fish, breakfast spanning
谷薯/蔬果/动物性/奶豆坚果, 三餐能量 ≈ 3:4:3, 清淡少油少盐 dinner, 12+ distinct foods), `random`
(maximize 食物多样 across distinct foods and rarely-cooked pool entries while keeping the
meal-pattern rules intact). All modes run through the same AI pipeline. The user can swap any
single slot without regenerating; when no replacement dish is named, the model picks one from
the eligible pool under the same validation, returning an `ai` reason.

Degradation: menu generation and AI swap are AI-only. Without `ASSISTANT_*` configuration
they answer `503 LLM_NOT_CONFIGURED`; a failed or schema-invalid model call answers
`502 LLM_UNAVAILABLE`. There is no rule-based fallback path.

### F4 Nutrition estimates

- Local, offline reference table built from digitized *China Food Composition Table (6th Ed.)*
  entries (primary for Chinese staples, vegetables, and condiments) plus *USDA FoodData Central
  Foundation Foods* (CC0); entries keep source codes/IDs and links. A build script regenerates it.
- Reference rows carry `kcal`, `protein`, `carbs`, `fat`, `sodium_mg`, `edible_portion_ratio`,
  and `rehydration_factor` (separating dry weights like `干木耳 5 g` from soaked weights).
- Unit conversion handles Chinese kitchen units: 克/千克/毫升/升 with a liquid-density table,
  spoonfuls, per-piece portions, bone-in/shell-on edible ratios, and dry-to-soaked factors.
- Unknown ingredients or unconvertible amounts (`适量`, `少许`) are marked missing, never zero.
  Per-recipe output states coverage and labels itself 参考估算 only when complete.
- Package-label kcal may override reference energy; macros and sodium stay unknown in that case.
- Estimation is deterministic and testable; the same input always yields the same output.

### F5 Daily menu: pin and share

- One `menus` record per family and date, with optional `servings_scale` and up to four dishes
  per slot (早餐/午餐/晚餐). Creating a menu omits `updated_at` and starts a draft at version 1.
  Editing, regenerating, swapping, pinning or deleting requires the latest `updated_at`.
- Edits, regeneration and swaps advance `current_version` even for drafts. Pinning or sharing
  freezes the current version without incrementing it. Sharing a draft leaves it unpinned.
  Pinned menus snapshot each subsequent version; existing snapshots never change.
- Sharing: a public link with optional expiry and read-only view (menu + recipes + shopping
  list), an OG-image card for chat apps, and `navigator.share` on mobile. Public links expose
  nothing else: no logs, memories, or settings.
- Shopping list derived from the menu (respecting `servings_scale`), merged by `canonical_foods`
  (preserving unconvertible `raw_amount_text` + `raw_unit` beside summed grams), grouped by
  market aisle and pre-checked against the pantry list. Visible shopping lists refresh every
  four seconds and on reconnect. Failed changes offer a retry.

### F6 Records and review

- Meal log: one or several dish names per entry, with date, meal slot, servings eaten, note,
  optional rating 1–5. Takeaway and name-only dishes are loggable without a recipe.
- Recipe-linked entries freeze `dish_role`, nutrients and known Pagoda group weights at log time.
  Serving edits rescale the stored nutrients and grams. Name-only entries remain uncosted.
- Review defaults to 14 days ending today in the household time zone. It shows daily nutrition
  totals, dish role counts, Pagoda coverage, unique and most-cooked dishes, and rating trends.
  Legacy entries retain known nutrients. Missing roles and weights are counted separately,
  never inferred from current recipes. Coverage is empty if no log has group weights.
- Records feed the recommender: recent-dedup, rating scoring, and weather/group analysis.
- Submission is idempotent (`request_id` dedup) so retries never double-log.

### F7 Family and preferences

- Email/password auth per user; invitation links carry a new user into the inviting family as
  an equal editor. Data a user adds — recipes, logs, drafts, memories, pantry items — belongs
  to that user: members of the same family see the merge of each other's data, and exiting a
  family keeps the user's own rows while shrinking the merged view. Menus, shopping
  checkoffs, and settings are family-shared. Seed recipes and food aliases are global
  read-only reference data. Shared mutable records carry `updated_at` conflict detection.
- Settings: excluded foods, allergens, pantry list, `food_aliases` editor, `max_cook_minutes`,
  `avoid_days`, `kcal_target`, `adult_equivalent_factor`, IANA `timezone`, `location` (for
  weather and hemisphere season), `memory_enabled`, and an inspectable/revocable `memories` list.
- Backups: daily hot SQLite snapshots and portable versioned archives of JSON and photos.
  HTTP supports export only. [Offline CLI restore](Architecture.md#10-deployment-and-operations)
  requires stopping the API and all database writers.

### F8 AI assistant (饭搭子)

An optional assistant woven into the flows above. It proposes; the server decides.

- Orchestrator pattern: the model receives the current message, active `memories` (when
  `memory_enabled` is on), a recent-cooking summary, at most 20 post-filter candidates with
  computed nutrition, and weather. It never touches the database or prior chat transcripts.
- Join points: capture extraction and clarification run inside the AI capture pipeline
  itself (F2); daily menu generation and slot swaps run inside the AI generation pipeline
  (F3); the chat assistant joins conversational day-plan proposals, natural-language log
  entry, memory extraction, and review narration.
- Every proposal is re-validated server-side: recipe IDs must intersect the eligible
  set, meal slots must be valid, memory evidence must appear verbatim in the user's
  message. Invalid output is dropped, not repaired.
- Proposals land as drafts — menu changes, log entries, `memories` — and become persisted
  records only on user confirmation. Confirmed memories remain editable and deletable in `/settings`.
  Degradation: the assistant, recipe capture (F2), and menu generation (F3) are each
  AI-only pipelines; without a configured model their endpoints answer `503
  LLM_NOT_CONFIGURED`, and a failing model call answers `502 LLM_UNAVAILABLE`.
  Proposals still pass server-side validation before display.
- Rollout: P1 memory extraction; P2 conversational planner and slot
  swap; P3 log parsing and review narration.

## 5. Screens

| Route | Purpose |
| --- | --- |
| `/` Home | Today at a glance: menu slots, balance ring, quick actions (swap, log, shop) |
| `/menu/[date]` | Day menu: generate, scale servings, swap, pin, share, checkable shopping list |
| `/recipes` `/recipes/[id]` | Library with hybrid CJK search/filter; detail with wake-locked cook mode |
| `/capture` | AI capture console: one dump surface for link/text/photos, clarify answers, labeled preview, AI name search, drafts |
| `/log` `/review` | Quick log, 14-day energy/macro/sodium review dashboard |
| `/assistant` | Chat with the 饭搭子; proposals arrive as confirmable drafts |
| `/settings` | Members, exclusions, aliases, pantry, targets, timezone, memories, backup |

Compact screens keep Today, Menu, Capture, Recipes and Log in the dock, with Review and
Assistant in the header. Wide screens use a single top navigation and show recipes, menus
and capture previews alongside their related content. Home links directly to shopping,
logging and the next planned dish. `next-intl` supports Chinese by default and English.

## 6. Visual language

The style target is **warm editorial minimalism** (暖调编辑部风): a magazine-like quiet
surface on which food photography does the emotional work. The rules below define the
design system rather than a pixel copy of any single interface.

Principles:

1. **Content leads, interface recedes.** Large food photography carries personality;
   the UI stays neutral around it. Hero imagery uses a dark scrim overlay for text
   legibility; cards are image-led with minimal chrome.
2. **Warm neutrals by default.** The default theme pairs cream surfaces, dark-brown ink and
   beige hairlines with a warm red accent for primary actions and active states.
3. **Flat, paper-like depth.** Default surfaces separate through 1px hairline borders and
   light-on-warm contrast, not shadows (`--depth: 0` in DaisyUI 5). Empty and ghost
   states use dashed borders for a hand-set feel.
4. **Editorial typography.** Tight, heavy display headings; small letter-spaced eyebrow
   labels above sections; dense micro-text for metadata; relaxed line-height for body
   reading. Chinese-first font stack (`PingFang SC` / `Microsoft YaHei` /
   `Noto Sans CJK SC`).
5. **Quiet personality.** Modest radii (8–15px), pill chips for filters and tags, small
   decorative markers on explanation lists. Personality comes from detail, not
   decoration.
6. **Accessibility & kitchen ergonomics.** Visible focus outlines, explicit `*-content`
   foreground contrast pairs, reduced-motion support, one-handed touch targets, and an
   optional warm-dark theme (`prefersdark`) for low-light evening and kitchen use.

The theme switcher and generated DaisyUI themes share the `apps/web/src/themes.ts` registry.
System mode uses `editorial-tomato` and `editorial-tomato-dark`. Default tokens:

| Token | Value | DaisyUI 5 variable |
| --- | --- | --- |
| Base surfaces | `#faf8f5` / `#f3efe9` / `#ece5de` | `--color-base-100` / `200` / `300` |
| Card surface | `#ffffff` (light) / `#241c18` (warm dark) | `--color-card` |
| Ink | `#32231d` | `--color-base-content` |
| Neutral & hairline | `#ece5de` / `#32231d` | `--color-neutral` / `--color-neutral-content` |
| Primary accent | `#e94b2c` / `#fffaf7` | `--color-primary` / `--color-primary-content` |
| Secondary tint | `#fff0e9` / `#7a2716` | `--color-secondary` / `--color-secondary-content` |
| Semantic status | `#59734c` / `#d9822b` / `#c83a2b` (+ light/dark `-content`) | `--color-success` / `warning` / `error` |
| Radius scale | `0.75rem` boxes, `0.5rem` fields, `2rem` selectors | `--radius-box` / `field` / `selector` |
| Flat surface chrome | `1px` border, zero 3D shadow, zero grain | `--border: 1px; --depth: 0; --noise: 0` |

Other themes can vary the palette, radii, borders, depth and grain.

## 7. Design invariants

These rules are load-bearing (`Design.md` and `packages/domain/schemas` are normative across translations):

1. Hard filters never relax. Empty results stay empty, with the constraint stated.
2. Unknown nutrition is missing, never zero. Every estimate labels its completeness.
3. Snapshots are frozen at log time. Editing a recipe never rewrites past records.
4. Every recommendation carries human-readable reasons.
5. AI-completed fields are labeled and require explicit confirmation; nothing unlabeled is
   ever persisted, and source wording plus `source_raw` survive beside completions.
6. Attribution and clean source links survive import alongside raw payload snapshots.
7. Portable archives are versioned. Offline restore verifies the archive before replacing data and keeps the originals for rollback.
8. Balance targets come from a named, linkable guideline, scaled to household size and computed bottom-up from ingredients.

## 8. References

- [Chinese Food Guide Pagoda 2022 (中国营养学会)](http://dg.cnsoc.org/article/04/RMAbPdrjQ6CGWTwmo62hQg.html) — per-adult food group, oil, and salt targets
- [中国居民膳食指南（2022）平衡膳食八准则](https://dg.cnsoc.org/article/04/J4-AsD_DR3OLQMnHG0-jZA.html) — 食物多样 ≥12 种/天、餐餐有蔬菜（深色 ≥1/2）、三餐能量 25–30%/30–40%/30–35% — grounds the composer's mode guidance
- [USDA FoodData Central Foundation Foods](https://fdc.nal.usda.gov/download-datasets/) — CC0 analytical nutrition data
- [Open Food Facts API v3](http://openfoodfacts.github.io/documentation/docs/Product-Opener/api/) — packaged products, ODbL, 15 req/min
- [Recipe schema markup in the wild](https://www.tinyplates.dev/blog/recipe-schema-markup-in-the-wild) — keep raw JSON-LD for reprocessing
- [OpenAI-compatible structured outputs](https://platform.openai.com/docs/guides/structured-outputs) — JSON-constrained extraction contract for capture
- [Google Recipe structured data](https://developers.google.com/search/docs/appearance/structured-data/recipe) — field normalization reference
- [HowToCook 程序员做饭指南](https://github.com/Anduin2017/HowToCook) — seed recipe source, The Unlicense
- [Frontiers: personalized healthy-eating recommendations](https://pmc.ncbi.nlm.nih.gov/articles/PMC13441720/) — two-stage filter + weighted-deviation plan scoring
- [Web Share API](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/How_to/Share_data_between_apps) · [Screen Wake Lock API](https://developer.mozilla.org/en-US/docs/Web/API/Screen_Wake_Lock_API)
- [DaisyUI 5 Themes for Tailwind CSS v4](https://daisyui.com/docs/themes/) — CSS-first theme variables and `--depth: 0`
