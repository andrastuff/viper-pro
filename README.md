# Viper Pro

A self-hosted autonomous AI agent with a chat UI. It works on your machine's files, shell, Python, background jobs and
the web (including screenshots), and asks for your approval before risky actions. Your data, chats and API keys stay
on your machine.

## Quick start (run locally)

### 1. Requirements

| | |
| --- | --- |
| **Node.js 22.16 or newer (22.x)** | Required. [nodejs.org](https://nodejs.org) |
| **Git** | To get the code. |
| **An AI model API key** | Anthropic, Google Gemini, OpenAI (or compatible) and others. You can add it later. |
| Python 3.13 | Optional: data analysis and charts. Found automatically; the first start then installs its packages (a few minutes). |
| Microsoft Edge or Google Chrome | Optional: used for web pages and screenshots. |
| PostgreSQL | Optional. The default database is SQLite, nothing to install. |

### 2. Get the code

```bash
git clone <repository-url> viper-pro
cd viper-pro
```

### 3. Start it

| OS | How |
| --- | --- |
| Windows | Double-click **`launch-windows.cmd`** |
| macOS / Linux | `./launch.sh` |
| Any | `npm run dev` |

The first start installs everything (a few minutes) and creates `.env` with fresh secrets. Leave the terminal window
open: it is Viper Pro. **Ctrl+C** stops it.

### 4. First-time setup in the browser

The browser opens by itself:

1. **Siapkan Viper Pro (database)**: click **Lanjut dengan penyimpanan lokal**. Data is stored with SQLite in `.viper/`.
   (PostgreSQL is under *Opsi lanjutan*, for shared servers.)
2. **Akun**: enter your email and a password (at least 8 characters). The *Kode setup* is already filled in by the
   launcher; it proves you are at this computer.
3. **Model AI**: pick a provider and model and paste its API key. The key is checked and stored encrypted.
   You can also skip this and add the key later in *Pengaturan → Model AI* (or as `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`,
   … in `.env`, then restart).
4. **Selesai**: confirm your name, tick the risk acknowledgement, click **Mulai dengan Viper**. You are in the chat.

You are the owner: Viper runs with your permissions on this computer. Actions such as running commands or sending
email show an approval card first; check them before approving.

### 5. Next time

Start the launcher again. It opens the chat at `http://localhost:3100` and asks you to sign in if needed.

## Everyday use

| Where | What |
| --- | --- |
| Chat | Ask in plain language. Files Viper creates appear as attachments under the answer. |
| Sidebar → **Skills** | Reusable procedures and scripts Viper can run. |
| Sidebar → **Plugin** | Connect services, e.g. Gmail/Calendar/Contacts/Drive with your own Google OAuth client (the wizard explains it). |
| Account menu → **Pengaturan** | Profile, password, active sessions, AI model and keys, API tokens, appearance, data, memory. |

When Viper needs to log in to a website, it asks for the username and password in the chat and logs in itself.
Passwords are masked on screen but are kept in the chat history and sent to the AI provider.

### Keep it running in the background

`npm run dev` runs development servers in your terminal. To run Viper Pro like a service:

```bash
npm start                      # production build, restarts a crashed part automatically
```

Windows, start automatically when you sign in:

```powershell
powershell -ExecutionPolicy Bypass -File deploy\install-windows-task.ps1      # -Remove to undo
```

Linux: see `deploy/viper-pro.service.example` (systemd). Control a running Viper Pro from the project folder with
`./viper` (macOS/Linux) or `.\viper.cmd` (Windows, e.g. `.\viper.cmd status`):

```bash
./viper status      # health and processes
./viper restart     # safe to ask from inside Viper too; keeps production/dev mode
./viper stop
```

## Troubleshooting

| Problem | Fix |
| --- | --- |
| "Node.js is not installed" or old Node | Install Node 22.16+ and run the launcher again. |
| Port 3100 or 4400 already in use | Set `VIPER_UI_PORT` / `VIPER_PRO_PORT` (and `VIPER_PRO_MCP_PORT`, default 4401) in `.env`. |
| The setup code expired (30 minutes) | Start the launcher again: it prints a new code and opens the page with it. |
| Chat says the model has no API key | *Pengaturan → Model AI*: choose the provider and paste the key. |
| Forgot the password | `npm run account -- reset-password` |
| Something else | The terminal shows `[core]` and `[ui]` logs; `.viper/logs/` holds them for background runs. |

`npm run setup` repeats the installation steps safely (e.g. after `git pull`); `-- --force` reinstalls dependencies.

## Host it on your own domain

Keep core and UI on `127.0.0.1` and put a reverse proxy with HTTPS in front of the UI (port 3100):
`deploy/Caddyfile.example` or `deploy/nginx.conf.example`. Set `VIPER_PUBLIC_URL=https://your-domain` in `.env`.
Run it with `npm start` (or the systemd unit). Sessions use secure, HttpOnly cookies on HTTPS, and the first-run setup
always asks for the terminal code.

## For developers

### Layout

| Path | What |
| --- | --- |
| `apps/core` | Agent host: HTTP API (:4400), OS/MCP tools (:4401), skills, Python, jobs. See `apps/core/README.md`. |
| `apps/ui` | Web UI (Next.js, :3100). Talks to core through `/viper-api`. See `apps/ui/README.md`. |
| `packages/` | Shared code (empty for now). |
| `deploy/` | Reverse proxy, systemd and Windows task examples. |
| `PLAN.md`, `PLAN-*.md` | Roadmap and plans. |
| `.env` | The one config file for both apps, split into a CORE and a UI section. Not tracked. Template: `.env.example`. |
| `.viper/`, `.venv/`, `output/`, `projects/`, `artifacts/` | Runtime data at the root (not tracked). Core puts it here automatically (or at `VIPER_PRO_WORKSPACE_ROOT`). |

Built on `viper-engine` (sibling checkout `../viper-engine`), vendored as a `.tgz` in `apps/core/vendor/`. After
repacking the engine, run `npm --prefix apps/core install` so the installed engine matches the lock file.

### Commands

| Command | What |
| --- | --- |
| `npm run dev` | Development: setup when needed, core + UI with hot reload, opens the browser (`-- --no-open` to skip). |
| `npm start` | Production: builds when stale, migrates, supervises core + UI. |
| `npm run build` | Production build only. |
| `npm run setup` | Setup only (idempotent). `-- --force` reinstalls dependencies. Headless: selects SQLite by default. |
| `npm run check` | Core checks + UI typecheck, lint **and tests**. Needs the local test files (not in git, PLAN-MONOREPO K4). |
| `npm run check:static` | Same without tests: for a fresh clone or CI. |
| `npm run account -- token create <name>` | API token for scripts and other agents. |
| `npm run ui:docker` | UI image via `apps/ui/compose.yaml` with the root `.env`. |

### Database

SQLite is the default for new installations (`.viper/db`). An existing `VIPER_DB_HOST` keeps selecting PostgreSQL
unless `VIPER_DB_DRIVER` says otherwise. To switch to PostgreSQL on a new installation, use *Opsi lanjutan* in the
database step (test the connection, then **Gunakan PostgreSQL**).

Run one Viper Pro core per SQLite database directory on a local persistent disk. Set `VIPER_DB_DIR` to an absolute
path if the data should live outside the checkout. Keep the database directory and `.env` private to the service
account (on Windows, a directory with restricted NTFS permissions). Use PostgreSQL for a database shared across
machines.

For a consistent backup, stop the core cleanly and copy the database directory and its matching encryption secret
from `.env` (`VIPER_SECRET_KEY`, or `VIPER_CURSOR_SECRET` when a separate key is absent). Protect the backup and test
restoring it into a separate directory before replacing production data. Back up workspace files separately when
they need to be restored alongside chat and account records.

### Working on this repo

Read `AGENTS.md` first. Claim shared areas before touching them:
`npm run claims -- claim <agent> <area>` (areas: `pro-restart`, `engine-repack`, `env`, `monorepo`).
