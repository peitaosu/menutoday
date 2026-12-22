# menutoday

Self-hosted household daily menu web app: recipe library, balanced daily menu planning, aisle-grouped shopping lists, meal logging and 14-day review, recipe capture, public read-only sharing, optional AI assistant (饭搭子), and portable backups.

## Architecture

Monorepo using `npm` workspaces:

- `apps/api`: Fastify 5 + Better Auth + OpenAPI 3.1 (`/api/*`).
- `apps/web`: Next.js 15 + Tailwind CSS v4 + DaisyUI 5 web app with bilingual (zh/en) UI via `next-intl`.
- `packages/domain`: Canonical Zod v4 schemas, deterministic nutrition, recommendation, shopping, SSRF-guarded AI capture, and assistant engines.
- `packages/db`: Drizzle ORM + SQLite (WAL, FTS5 trigram hybrid CJK search, hot snapshots, portable backup & restore).
- `packages/images`: `sharp` WebP display/thumbnail pipeline.
- `packages/api-client`: Generated OpenAPI fetch SDK + TanStack Query hooks.
- `scripts/`: Offline nutrition reference builder, `sources/HowToCook` importer, DB seeder, CLI backup, OpenAPI codegen, and doc parity checker.

Normative specs: [Design.md](docs/Design.md) · [Architecture.md](docs/Architecture.md) · [Schemas.md](docs/Schemas.md) · [APIs.md](docs/APIs.md)

## Quick Start (Local)

Prerequisites: Node.js 22+ and `npm`.

```bash
git submodule update --init --recursive
npm install
npm run seed
```

Run API and web in two terminals:

```bash
npm run dev:api   # http://127.0.0.1:3001
npm run dev:web   # http://127.0.0.1:3000 (proxies /api/* to API)
```

Open `http://127.0.0.1:3000/login` to create the first member account, then create a family
on `/onboarding` or invite members with the links generated under Settings → 家庭.

## Environment Variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `DATABASE_PATH` | `data/menu_today.db` | SQLite database file path |
| `PHOTOS_DIR` | `data/photos` | Content-hashed WebP photo directory |
| `AUTH_SECRET` | dev fallback | Better Auth signing secret (required in production) |
| `BETTER_AUTH_URL` | `http://localhost:3001` | Public origin for Better Auth |
| `AUTH_BOOTSTRAP_TOKEN` | unset | Required header (`x-bootstrap-token`) for non-loopback initial sign-up |
| `INTERNAL_API_URL` | `http://127.0.0.1:3001` | Internal API URL used by Next.js SSR (`/s/[token]`) and rewrites |
| `ASSISTANT_API_URL`, `ASSISTANT_API_KEY`, `ASSISTANT_MODEL` | unset | Required OpenAI-compatible endpoint for 饭搭子 assistant and AI capture |
| `VISION_MODEL` | `ASSISTANT_MODEL` | Vision model used when capture intake carries photos (same endpoint/key) |
| `RATE_LIMIT_MAX` | `30` | Global per-minute request limit applied to auth and capture routes |

## Scripts

```bash
npm run build        # Build all workspaces
npm test             # Run Vitest unit & integration suites
npm run test:e2e     # Run Playwright E2E suite
npm run codegen:api  # Regenerate OpenAPI spec & packages/api-client
npm run check:docs   # Verify English / zh-CN spec heading parity
npm run backup       # Export portable archive to data/backups/
```
