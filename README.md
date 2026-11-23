# Viper Pro

A self-hosted autonomous agent: it works on your machine's files, shell, Python, jobs and the web, with approvals,
durable runs and a chat UI. Built on `viper-engine` (a sibling checkout, `D:\Development\App\viper-engine`), vendored
here as a `.tgz` in `apps/core/vendor/`.

## Layout

| Path | What |
| --- | --- |
| `apps/core` | Agent host: HTTP API (:4400), OS/MCP tools (:4401), skills, Python, jobs. See `apps/core/README.md`. |
| `apps/ui` | Web UI (Next.js, :3100). Talks to core through `/viper-api`. See `apps/ui/README.md`. |
| `packages/` | Shared code (empty for now). |
| `PLAN.md`, `PLAN-*.md` | Roadmap and plans. |
| `.env` | The one config file for both apps, split into a CORE and a UI section. Not tracked. Template: `.env.example`. |
| `.viper/`, `.venv/`, `output/`, `projects/`, `artifacts/` | Runtime data at the root (not tracked). Core puts it here automatically (or at `VIPER_PRO_WORKSPACE_ROOT`). |

## Run (development)

Requires Node 22+, Python 3.13 (skills) and PostgreSQL (your own, or `npm run db:up`, which needs Docker).

```powershell
cd D:\Development\App\viper-pro      # uppercase drive letter: Vitest on Windows needs it
npm run install:all                   # npm ci in apps/core and apps/ui
copy .env.example .env                # first time only, then fill in the CORE and UI sections
npm run db:up                         # optional: PostgreSQL in Docker, matching the .env.example values
npm run db:migrate
npm run setup:python                  # .venv at the repo root for skills
npm run dev:core                      # http://127.0.0.1:4400
npm run dev:ui                        # http://localhost:3100 (reads the same root .env)
```

| Command | What |
| --- | --- |
| `npm run check` | Core checks + UI typecheck, lint **and tests**. Needs the local test files (not in git, PLAN-MONOREPO K4). |
| `npm run check:static` | Same without tests: for a fresh clone or CI. |
| `npm run build` | Builds both apps. |
| `npm run ui:docker` | UI image via `apps/ui/compose.yaml` with the root `.env`. |

## Working on this repo

Read `AGENTS.md` first. Claim shared areas before touching them:
`npm run claims -- claim <agent> <area>` (areas: `pro-restart`, `engine-repack`, `env`, `monorepo`).
