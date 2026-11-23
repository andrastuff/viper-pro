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

## Run

Requires Node 22.16+, PostgreSQL (your own; `npm run db:up` only for Docker installs) and Python 3.13 for skills
(optional). SQLite as the zero-config default is planned (`PLAN-SQLITE.md`).

| OS | Start |
| --- | --- |
| Windows | double-click `launch-windows.cmd` (or `powershell -ExecutionPolicy Bypass -File .\launch-windows.ps1`) |
| macOS / Linux | `./launch.sh` |
| Any (npm) | `npm run dev` |

The first start runs `npm run setup` by itself: installs dependencies, creates `.env` from `.env.example` with a
generated secret, checks PostgreSQL and creates the database, applies migrations, prepares the Python `.venv`.
If something is missing (database settings, model API key) it stops and lists exactly what to fill in `.env`.
Then core (:4400) and UI (:3100) start in one terminal and the browser opens. On the very first start that is the
**setup wizard** (`/setup`, the one-time code is filled in by the launcher and also printed): create the owner account,
pick the AI model and key, and you land in the chat. Later starts open `/chat` (sign in at `/login` when needed).
Scripts and other agents use API tokens: `npm run account -- token create <name>`. Forgot the password:
`npm run account -- reset-password`.
Ctrl+C stops both. Add `--no-open` to skip the browser. Every setup step is skipped when already done, so
`npm run setup` is safe to repeat (e.g. after `git pull`).

| Command | What |
| --- | --- |
| `npm run setup` | Setup only (idempotent). `-- --force` reinstalls dependencies. |
| `npm run check` | Core checks + UI typecheck, lint **and tests**. Needs the local test files (not in git, PLAN-MONOREPO K4). |
| `npm run check:static` | Same without tests: for a fresh clone or CI. |
| `npm run build` | Builds both apps. |
| `npm run ui:docker` | UI image via `apps/ui/compose.yaml` with the root `.env`. |

## Working on this repo

Read `AGENTS.md` first. Claim shared areas before touching them:
`npm run claims -- claim <agent> <area>` (areas: `pro-restart`, `engine-repack`, `env`, `monorepo`).
