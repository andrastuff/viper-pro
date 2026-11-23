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

Requires Node 22.16 (Node 22.x). SQLite is the default for new installations. PostgreSQL is optional, and
Python 3.13 is optional for skills.

| OS | Start |
| --- | --- |
| Windows | double-click `launch-windows.cmd` (or `powershell -ExecutionPolicy Bypass -File .\launch-windows.ps1`) |
| macOS / Linux | `./launch.sh` |
| Any (npm) | `npm run dev` |

The launcher installs dependencies and generates `.env` with a secret. For a new installation, choose
**Lanjut dengan penyimpanan lokal** in the optional database step. It creates and migrates SQLite in `.viper/db`.
To use PostgreSQL, enter and test the connection in the database step, then select **Gunakan Database**.
An existing `VIPER_DB_HOST` continues to select PostgreSQL unless you explicitly set `VIPER_DB_DRIVER`.
For headless installation, `npm run setup` selects SQLite by default or uses the database already configured.

After migrations, the launcher starts core (:4400) and UI (:3100), and opens the owner setup page. With SQLite,
use the one-time code supplied by the launcher. For a headless setup, read the code in the core log. Then create
the owner, finish onboarding, and configure a model key to chat. Later starts open `/chat` and prompt for login if needed.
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

## SQLite in production

Run one Viper Pro core per database directory on a local persistent disk. Set `VIPER_DB_DIR` to an absolute path
if the data should live outside the checkout, and bootstrap with `npm run setup` before running `npm start`.
Keep the database directory and `.env` private to the service account. On Windows, use a directory with restricted
NTFS permissions. Use PostgreSQL for a database shared across machines.

For a consistent backup, stop the core cleanly and copy the database directory and its matching encryption secret
from `.env` (`VIPER_SECRET_KEY`, or `VIPER_CURSOR_SECRET` when a separate key is absent). Protect the backup and test
restoring it into a separate directory before replacing production data. Back up workspace files separately when
they need to be restored alongside chat and account records.

## Working on this repo

Read `AGENTS.md` first. Claim shared areas before touching them:
`npm run claims -- claim <agent> <area>` (areas: `pro-restart`, `engine-repack`, `env`, `monorepo`).
