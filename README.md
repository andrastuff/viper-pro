# Viper Pro

A self-hosted autonomous AI agent with a chat UI. It works on your machine's files, shell, Python, background jobs and
the web (including screenshots), and asks for your approval before risky actions. Viper stores chat history locally.
When you use a hosted model, the context needed to answer your request is sent to that provider.

## Install on your laptop

### 1. Install Node.js

Install **Node.js 22.x, version 22.16 or later**, from [nodejs.org](https://nodejs.org). Open a new terminal and run these commands.

```text
node --version
npm --version
```

The Node version should start with `v22.`. Install Git if you plan to clone the project or use `git pull`.
Python 3.13 is optional for data analysis and charts. Chrome or Edge is optional for browser tools and screenshots.
Viper uses SQLite by default and creates its database during setup.

### 2. Get Viper Pro

Download and extract the project ZIP from the repository you have access to, or clone it using the URL from
**Code**, under **HTTPS**, on that repository page. Open a terminal in the extracted or cloned folder. The correct folder
contains `package.json`, `launch-windows.cmd`, and `launch.sh`.

The launcher installs the dependencies, creates the project's `.env` with a unique secret, and starts production mode. Allow a few minutes
and keep an internet connection available for the first dependency install.

### 3. Start Viper Pro

**Windows (PowerShell)**

Run this command from the project folder.

```powershell
.\launch-windows.cmd
```

You can also double-click `launch-windows.cmd` in File Explorer. To open PowerShell in the right folder, open that
folder in File Explorer, type `powershell` into the address bar, and press Enter.

**macOS or Linux (Terminal)**

Run this command from the project folder.

```sh
sh ./launch.sh
```

Using `sh` also works with ZIP downloads where the launcher lacks executable permissions.

**Alternative on any platform**

```sh
npm start -- --open
```

Keep the terminal open while using Viper. Press **Ctrl+C** to stop it.

### 4. Complete setup in the browser

1. In the database wizard, select **Lanjut dengan penyimpanan lokal**. SQLite stores the database in `.viper/db`.
   If you already have a PostgreSQL database, open **Opsi lanjutan**, test the connection, then select **Gunakan PostgreSQL**.
2. Enter your email and a password of at least eight characters. The launcher includes the one-time setup code in
   the link. If the browser stays closed, open the setup link printed in the terminal, including the part after `#`.
3. Pick an AI provider and model. For a hosted provider such as Anthropic, Gemini, OpenAI or Qwen DashScope, enter
   that provider's API key. Viper stores keys entered in the wizard encrypted. To use local **Ollama**, start Ollama
   and install a model in it first, then select the installed model. Local Ollama does not require an API key.
   You can skip this step and configure a model later by opening **Model AI** in **Pengaturan**.
4. Confirm your name, read and accept the acknowledgement, then select **Mulai dengan Viper**. Try sending
   **Halo, jelaskan singkat apa yang bisa kamu bantu.**

Viper runs with your permissions on this computer. Review the details of an approval card before approving an action.

### 5. Start it again

Setelah setup pertama selesai, Anda tidak perlu menjalankan wizard launcher lagi. Jalankan Viper Pro di latar belakang (*background service*):

**Windows (PowerShell)**:
```powershell
.\viper start        # Jalankan core + UI di background
.\viper status       # Periksa status & port
.\viper stop         # Hentikan semua proses
.\viper restart      # Muat ulang layanan
```

**macOS / Linux**:
```bash
./viper start
./viper status
./viper stop
./viper restart
```

Atau jalankan langsung di terminal aktif (foreground):
```sh
npm start            # Production mode (otomatis recovery saat crash)
npm run dev          # Development mode
```

Alamat default adalah [http://localhost:3100](http://localhost:3100). Masuk dengan akun yang Anda buat saat setup.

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
`.\viper` (Windows PowerShell / CMD) or `./viper` (macOS / Linux):

```bash
./viper start       # start in background
./viper status      # health and processes
./viper restart     # safe to ask from inside Viper too; keeps production/dev mode
./viper stop        # stop background services
```

On Linux with systemd, `deploy/viper-work.slice.example` gives heavy commands their own memory and CPU limits, so they
cannot stall Viper. It is optional and needs a one-time setup.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| "Node.js is not installed" or old Node | Install Node 22.16+ and run the launcher again. |
| Port 3100 already in use | Stop the other app, or add `VIPER_UI_PORT=3101` to `.env`, restart, and open `http://localhost:3101`. |
| Core port 4400 already in use | If you set `VIPER_PRO_PORT=4402` in `.env`, also set `VIPER_HOST_URL=http://127.0.0.1:4402` so the UI can reach core. |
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
| `npm run check` | Core checks + UI typecheck, lint **and tests**. |
| `npm --prefix apps/core test` | Core test suite (PostgreSQL tests use the `VIPER_DB_*` settings in `.env`). |
| `npm run check:static` | Same as `check` without tests (quick). |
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

### Use a ChatGPT plan (local preview)

Open **Settings → Plugins → Model Bridge → ChatGPT plan**, choose **Continue with ChatGPT**, and authorize plan use in
the browser on the machine running Viper. After connecting, choose a model under **ChatGPT plan** in chat. Requests go
directly to OpenAI's Responses API; Viper controls tool execution and approvals. The ChatGPT connection belongs to the
signed-in Viper account and its tokens are encrypted at rest. Use **Manage usage** to view plan limits in ChatGPT.

To use another ChatGPT account or Business workspace, enter an optional label and choose **Tambah workspace** in the
ChatGPT plan plugin. Select the intended workspace and approve plan usage on OpenAI's authorization page. The plugin
keeps each connection separately and lets you switch the active one; the label is chosen by you, not verified by OpenAI.
Business plan usage also depends on the workspace administrator's app permissions and usage limits. If a connection
is disconnected, select it and choose **Continue with ChatGPT** to sign in again.

This integration currently permits interactive browser runs on the local machine; scheduled agent jobs are not enabled
for ChatGPT plan. OpenAI's preview requires streamed, stateless requests and does not support `max_output_tokens`, so
Viper cannot enforce a hard provider-side output cap before a response completes. Images and structured output are not
yet supported by this adapter. OpenAI's terms and availability govern plan usage; remotely hosted or paid deployments
may require separate access. See [OpenAI's integration overview](https://developers.openai.com/siwc/token-sharing-open-source).

### Antigravity model integration (experimental)

Sign in to the Antigravity IDE on the same machine and OS account that runs Viper. In Viper, sign in as the owner
from that machine, open **Settings → Plugins → Antigravity · Google AI**, and choose **Connect**. Available models
appear in the model settings and chat picker. Viper Engine runs its own tools and approval policy; Antigravity is used
as a model provider. The imported credential is encrypted and scoped to the Viper account, not shared with other users.
Disconnect from the same plugin to remove it.

This uses an undocumented Google service, is not an official Google AI Pro API, and may stop working or result in account
restrictions. It currently supports text and tool calling without streaming; media and structured output are unavailable.
Tool history from a different provider may require a new conversation. Windows detection is automatic for known installs;
on macOS/Linux set `VIPER_ANTIGRAVITY_BINARY` to the installed executable if it is not detected. Executable client
versions outside the verified fingerprints are rejected. This integration has not been validated on macOS or Linux.

`VIPER_MODEL_PROVIDER=antigravity` or `chatgpt` can be used as the startup default. The corresponding bridge must
still be connected for the signed-in user before requests can run; selecting a provider does not grant account access.
Global model catalog edits and synchronization require the onboarded owner or a verified, configured operator.

### Working on this repo

Start with [CONTRIBUTING.md](CONTRIBUTING.md) for setup, tests, CI, and the documentation policy.
Use the [UI architecture](apps/ui/docs/architecture.md), [design decisions](apps/ui/docs/decisions.md), and
[roadmap](PLAN.md) for shared context. Agents also read [AGENTS.md](AGENTS.md).
For audits and optimisation work, read the [run flow](docs/run-flow.md) first: the path from the first user message to the
output, with every token/cache optimisation listed at the step where it acts. Claim shared areas before editing them.
`npm run claims -- claim <agent> <area>` (areas: `pro-restart`, `engine-repack`, `env`, `monorepo`).
