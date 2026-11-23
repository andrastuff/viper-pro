# Viper Pro

A self-hosted autonomous agent: it works on your machine's files, shell, Python, jobs and the web, with approvals,
durable runs and a chat UI. Built on [`viper-engine`](../viper-engine) (vendored as a `.tgz`).

## Layout

| Path | What |
| --- | --- |
| `apps/core` | Agent host: HTTP API (:4400), OS/MCP tools (:4401), skills, Python, jobs. See `apps/core/README.md`. |
| `apps/ui` | Web UI (Next.js, :3100). Talks to core through `/viper-api`. See `apps/ui/README.md`. |
| `packages/` | Shared code (empty for now). |
| `PLAN.md`, `PLAN-*.md` | Roadmap and plans. |
| root `.env` | The one config file for core (database, model keys, limits). Not tracked. |
| `.viper/`, `.venv/`, `output/`, `projects/`, `artifacts/` | Runtime data at the root (not tracked). Core finds it through `VIPER_PRO_WORKSPACE_ROOT`. |

## Run (development)

Requires Node 22+, PostgreSQL (`docker compose -f apps/core/compose.yaml --env-file .env up -d`) and Python 3.13 for
skills.

```powershell
cd D:\Development\App\viper-pro      # uppercase drive letter: Vitest on Windows needs it
npm run install:all                   # npm ci in apps/core and apps/ui
copy apps\core\.env.example .env      # first time only, then fill in; set VIPER_PRO_WORKSPACE_ROOT to this folder
npm run db:migrate
npm run dev:core                      # http://127.0.0.1:4400
npm run dev:ui                        # http://localhost:3100 (apps/ui/.env.local from apps/ui/.env.example)
```

`npm run check` and `npm run build` run both apps. Tests and docs are kept out of git on purpose (PLAN-MONOREPO K4).

## Working on this repo

Read `AGENTS.md` first. Claim shared areas before touching them:
`npm run claims -- claim <agent> <area>` (areas: `pro-restart`, `engine-repack`, `env`, `monorepo`).
