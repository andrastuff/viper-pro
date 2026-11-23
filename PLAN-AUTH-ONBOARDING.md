# Plan: authentication, roles and first-run onboarding

Status: PROPOSED (22 Nov 2026), revised 23 Nov 2026 (Claude): moved from `apps/core/docs/plans/` (untracked, K4) to
the repo root; added the end-to-end target flow, launcher hand-off of the setup code, model keys in the wizard and
recommended answers for the open decisions. Database-agnostic: works on PostgreSQL today and on SQLite after
`PLAN-SQLITE.md` S3.

**Implementation status (23 Nov 2026, Claude, branch `chore/monorepo`): P1 core + P2 done** for the launcher → setup →
chat flow. Commits: engine `4cf40f4` (publicRoutes), core `da0670a`, UI `a028ec0`, launcher/CLI (this commit).
Deviations from the text below, deliberately: scrypt instead of argon2id (built into Node, no native build on
Windows ARM64); one `credentials` table for sessions and API tokens; the session cookie is `APP_TOKEN` readable by
the chat client (SameSite=Strict, not HttpOnly; moving the bearer into the Next proxy is a later hardening); CLI is
`npm run account -- token create|list|revoke` and `reset-password`; audit table, CSRF tokens, passkeys, invites and
capabilities (P3+) not started. The `/` landing page is still viper-host's HR text (to be replaced for Pro).

## Target flow (what "done" looks like for P1 + P2)

1. User runs `launch-windows.cmd` / `launch.sh` (or `npm run setup` then `npm run dev`). Setup needs no manual
   `.env` editing: it writes `VIPER_CURSOR_SECRET` itself; with SQLite (default after PLAN-SQLITE) there is no
   database to configure.
2. Core starts with no owner → **setup mode** and a one-time setup code. The launcher opens
   `http://localhost:3100/setup#code=<code>` (fragment, never sent to logs or proxies), so nothing is copy-pasted.
   The code is also printed in the terminal for headless/remote installs.
3. `/setup`: create owner (display name, username, password) → model provider + API key (validated with a live
   test call) → short health summary → **Finish**.
4. Finish signs the owner in and lands on `/chat`. Later starts open `/chat` directly while the session is valid,
   otherwise `/login`.

The minimum for this flow is P1 (accounts, sessions, login) + P2 (setup wizard incl. model keys). Machine profile,
project folders and Docker opt-in move after the first chat (settings), so onboarding stays three screens.

## Why

Viper Pro is a general agent that can do anything and evolve. Restricting it with mandatory containers contradicts
that and fails on machines without Docker. Safety comes from **who** may ask Viper to do **what**:
authenticated accounts, one owner, per-user capability checklists and approvals. Container isolation stays an optional extra
(`VIPER_SANDBOX_MODE=native` default; `docker-preferred` / `docker-required` opt-in).

Principles:

1. Identity first: every request has a verified account. No "any token is admin".
2. One owner, then capabilities as a checklist per user (presets are templates), not role tiers.
3. Policy is data owned by the owner (DB + UI), never changed by the agent. The agent can only *request* access.
4. Least surprise for the owner: on a personal laptop the owner is not restricted (approvals per their choice).
5. Everything that grants power is audited (who, what, when, approved by whom).

## Current state (facts, 22 Nov)

| Area | Today | Gap |
| --- | --- | --- |
| Accounts | `VIPER_PRO_IDENTITIES_JSON` in `.env`: actorId + token SHA-256 + role `user`/`operator` | Restart to change; no UI; no passwords, expiry or revocation |
| Unverified mode | Without identities, any token maps to an actor (`admin-<8 chars>`) | Insecure if reachable on a network; confusing actor ids |
| Roles | `operator` boolean (host tools) vs user (`USER_TOOLS` + diagnostics) | No per-user capability checklist |
| Workspaces | private / shared / evolution; members viewer/editor | No project folder mounts; old `projects/*` not reachable from user workspaces |
| UI login | `STANDALONE_AUTH=true` turns the Duluin SSO redirect off (23 Nov), SSO cookie `APP_TOKEN` otherwise | No login or setup page yet; local users still set the `dev` token by hand |
| Model keys | API keys and model choice in `.env`; the UI model picker rewrites `.env` | Onboarding cannot set a key without file access; keys sit in plain text |
| Approvals | `python_execute`, `job_start`, `sandbox_exec`, `skill_execute` always require approval (even with `VIPER_SAFE_MODE=false`) | Not configurable per role/user |
| Status | `viper_status` tool + startup `viper_pro_sandbox` log | No HTTP status for UI; no capability UI |

## Target model

### One owner + capability checklist (no role tiers)

Decision (22 Nov): no owner/admin/member/guest tiers. Hermes Agent also uses a binary gateway allowlist plus
dangerous-command approval; tiered roles there are only a proposal (issue #527). Viper Pro uses:

- **Owner (super user)**: the first account created at onboarding. Has every capability, cannot be restricted,
  manages other users. Today's interim owner is the local user (`dev` token -> actor `admin-dev`).
- **Every other user**: a **checklist of capabilities** set by the owner (or by a user holding "Manage users").
  Presets are only templates that pre-tick boxes: *Full*, *Standard* (no host OS access), *Read only*.

| Capability (checkbox) | Covers | Full | Standard | Read only |
| --- | --- | --- | --- | --- |
| Chat & private workspace | chat, memory, files in own workspace | on | on | read |
| Run code in workspace | Python, jobs, shell started in the workspace | on | on | off |
| Host OS access | processes, network, shell outside workspace, Docker control | on | off | off |
| **Viper root access (self-repair)** | read/write Viper's own install folder (source, skills, config) | on | off | off |
| Internet / browser | web search, fetch, browser tools | on | on | off |
| Install packages | project venvs | on | on | off |
| Project folders | per folder: read or read-write | chosen | chosen | read |
| Skills & evolution | author skills, evolution runs | on | off | off |
| Manage users | invites, capability checklists (owner keeps final control) | off | off | off |
| Change policy | sandbox mode, approval defaults, model keys | owner only | - | - |

Per capability an approval mode: *ask every time* or *don't ask*. Owner default: don't ask, except shell outside the
workspace (ask). Read-only diagnostics (OS info, system stats) are part of "Chat & private workspace".

### Authentication

- Local accounts: password (argon2id) or passkey (WebAuthn). Sessions as httpOnly, SameSite=Strict cookies,
  short-lived with refresh; CSRF protection on mutations.
- API tokens: per account, hashed at rest, scoped to capabilities, expiring, revocable (replaces raw env tokens).
- Optional SSO adapter: Duluin launchpad JWT validated against SSO → mapped to an account (auto-provision as
  user with a chosen preset only when the owner allows the SSO domain/tenant).
- Engine scope unchanged: Pro resolves account → `actorId`/`tenantId` server-side. Existing actor ids are kept
  (e.g. `admin-dev` becomes the owner) so conversation history and memory stay intact.

### First-run onboarding (owner)

1. Pro starts with no owner → **setup mode**: listens only on localhost, creates a one-time setup code (expires in
   30 min, single use) and hands it to the launcher, which opens `/setup#code=…`; the code is also printed.
2. UI `/setup` screen 1: create owner (display name, username, password; passkey later).
3. Screen 2: model provider + API key + model. The key is checked with a live test call and stored **encrypted in the
   database** (key derived from `VIPER_SECRET_KEY`, else `VIPER_CURSOR_SECRET`). Keys in `.env` keep working and win
   (Docker/CI); the UI model picker writes to the database instead of rewriting `.env`.
4. Screen 3: health summary (database driver, model, Python, Docker found yes/no) → **Finish**: owner signed in,
   redirect to `/chat`. The setup endpoint is closed permanently (re-open only via CLI
   `npm run setup -- --reset-owner` on the host).
5. After the first chat (Settings, not onboarding): machine profile (personal / team server), optional Docker
   isolation, project folders (P5).

### Adding users

- Owner creates an invite (preset + checklist, expiry, project grants) → link/code → new user signs up.
- New-user onboarding: their private workspace, a capability card ("what Viper can do for you here"),
  and **Request access** (e.g. host tools, a project folder) → the owner approves/denies in the UI.
- Agent side: `viper_status` lists capabilities; a `request_access` tool drafts a request for the user to
  submit. The agent can never grant itself anything.

### Project mounts (replaces global `VIPER_PRO_WORKSPACE_ROOT` for users)

The owner registers projects (name → absolute path) and grants them to users read or read-write.
Workspace resolution exposes granted projects under stable names; file and execution tools stay confined to
the private workspace plus granted mounts. Existing `projects/*` and repo files become a project for the owner.

## Phases

| Phase | Scope | Acceptance |
| --- | --- | --- |
| P1 Accounts **(core done 23 Nov)** | `viper_pro.accounts`, `credentials`, `sessions`, `api_tokens`, `audit`; login/logout/session API; CLI `user add/reset/token`; one-time import of `VIPER_PRO_IDENTITIES_JSON` keeping actor ids | Unknown tokens refused; sessions expire/revoke; history of imported actors intact; tests for brute force limits and CSRF |
| P2 Setup wizard **(done 23 Nov)** | Setup mode, one-time code handed to the launcher (`/setup#code=`), owner creation, model provider + key (encrypted in DB, live check), health summary, redirect to `/chat`; UI `/setup` + `/login`; launcher opens the right page (`/setup` or `/chat`) | Fresh install → launcher → browser → three screens → `/chat` with a working model, no `.env` editing; setup only on localhost; after finish setup is closed and stays closed after restart; Playwright test of the full flow |
| P3 Capabilities | `user_capabilities` (checklist + approval mode per capability), presets; `tool-policy` and workspace access read capabilities instead of the `operator` flag; "Viper root access" replaces the interim owner-home rule; `viper_status` + `GET /api/pro/status` for UI | Checklist enforced by tests per tool; owner unrestricted; agent cannot alter policy; UI capability card |
| P4 Invites & requests | Invites, signup, access requests, admin user management UI | Invite expiry/one-time use; request → approve → capability active without restart; audited |
| P5 Project mounts | Projects registry, grants, mount resolution, migration of `projects/*` | Granted paths only; traversal tests; owner sees old projects |
| P6 SSO & tokens | Duluin SSO adapter, scoped API tokens for integrations/CLI | SSO users mapped/provisioned per admin rule; token scopes enforced |

Each phase ships with tests, `viper_status` updates and a short handoff in `docs/handoffs/`.

## Open decisions (owner)

Recommended answers (Claude, 23 Nov) in *italics*; the owner confirms or changes them before P1.

1. Login method for local accounts: password, passkey, or both? *Password (argon2id) in P1; passkey later.*
2. Where login lives: in the UI (Next) with Pro as the source of truth, or a minimal page served by Pro?
   *In `apps/ui` (`/setup`, `/login`): same repo now, one design system; core owns accounts, sessions and checks.*
3. Keep Duluin SSO as a login option for Pro, or Pro-only accounts for now? *Pro-only now (`STANDALONE_AUTH=true`);
   SSO adapter in P6.*
4. Default approval for the owner: ask for shell outside the workspace only, or never ask? *Ask only for shell
   outside the workspace (the current personal-laptop behavior otherwise).*
5. Should `python_execute`/`job_start` keep "always approval" (current code, also for the owner), or follow the
   capability's approval mode? *Keep "always" until P3, then follow the capability's mode.*
6. Single owner per installation, or allow transferring/adding owners (team server)? *Single owner; transfer via CLI
   later.*
7. (new) Session length: *30 days sliding on a personal computer, re-login after 12 h idle on a team server.*

## Interim (until P1-P3 ship)

- Container isolation optional: `VIPER_SANDBOX_MODE=native` default (done).
- Owner = the local user in `VIPER_PRO_ACCESS_MODE=local` (no identities in `.env`; `dev` -> `admin-dev`). Reported
  as role `owner` by `viper_status` / `sandbox_info`.
- Owner's private workspace is Viper's own root, so Viper can repair itself and reach `projects/*` (interim for the
  "Viper root access" capability). Other users keep an isolated data folder.
- viper-ui `STANDALONE_AUTH=true` disables the Duluin SSO redirect; login/onboarding pages come with P1-P2.
- Keep Pro on `127.0.0.1` and do not expose viper-ui (`0.0.0.0:3100`) on untrusted networks until P1 ships:
  any token is accepted as the owner in local mode.
