# Contributing to Viper Pro

Thanks for helping. This guide gets you from a fresh clone to a merged change. The user-facing setup is in
`README.md`; AI agents working on this repo also follow `AGENTS.md`.

## 1. Set up a development environment

Requirements: **Node.js 22.16+ (22.x)** and Git. Optional: Python 3.13 (Python tools and their tests), PostgreSQL 16+
(PostgreSQL tests), Microsoft Edge or Chrome (browser tool tests).

Open the project folder using the instructions in [README.md](README.md). From that folder, run:

```sh
npm run dev
```

Finish the first-run setup in the browser (database → owner account → model → name). Development runs core (:4400)
and the UI (:3100) with hot reload. `npm run setup` repeats the install steps safely after a `git pull`.

For PostgreSQL tests, configure a dedicated test server via `VIPER_DB_HOST`, `VIPER_DB_PORT`, `VIPER_DB_USER`,
`VIPER_DB_PASSWORD`, and `VIPER_DB_NAME`. The test role needs permission to create databases. Use a disposable
server for the full suite because some tests use the configured database directly.

## 2. Repository map

| Path | What |
| --- | --- |
| `apps/core/src` | Agent host: HTTP API, auth, OS/browser/Python tools (MCP), skills, jobs, channels. |
| `apps/core/tests` | Core tests (`node:test`, `*.test.mjs`). |
| `apps/ui/src` | Next.js UI; tests live next to the code (`*.test.ts(x)`, Vitest). |
| `apps/ui/e2e` | Playwright end-to-end tests. |
| `apps/*/docs` | Architecture, decisions, deployment, security notes, plans. |
| `scripts/` | Launcher, setup, production supervisor (`start.mjs`), service control (`service.mjs`). |
| `deploy/` | Reverse proxy, systemd and Windows task examples. |
| `apps/core/vendor/` | The vendored `viper-engine` package (built from the sibling `viper-engine` repo). |

Start with `apps/ui/docs/architecture.md` and `apps/ui/docs/decisions.md`.

## 3. Make a change

1. Create a branch from `main`: `git switch -c feat/short-name` (or `fix/…`, `docs/…`).
2. Write the change **with its test**: a bug fix gets a test that fails without the fix.
3. Keep to the code rules (checked automatically):
   - files ≤ 300 lines, functions ≤ 60 lines, cyclomatic complexity ≤ 10;
   - comments explain *why* (constraints, failure modes), not *what*;
   - no secrets, tokens, `.env` contents or personal data in code, tests or docs;
   - UI text in Indonesian and English where the surrounding code has both.
4. Run the checks (next section). They must pass.
5. Commit with a clear message: `type(scope): what and why`, for example
   `fix(ui): second approval in a run could never be approved`. Types: `feat`, `fix`, `chore`, `docs`, `test`, `refactor`.

## 4. Run the checks

| Command | What |
| --- | --- |
| `npm run check` | Core distribution, lint and type checks, plus the UI checks and Vitest suite. |
| `npm run check:core` | Core distribution check, typecheck and source rules. |
| `npm --prefix apps/core test` | Core test suite (per-test timeout, so a stuck test fails by name). |
| `node --test scripts/service.test.mjs` | Launcher and service helper tests. |
| `npm run check:ui` | UI typecheck, lint and Vitest. |
| `npm --prefix apps/ui run test:embed:offline` | Offline Playwright tests. Build the UI with the fixture settings from CI first. |
| `npm --prefix apps/ui run test:e2e` | Playwright end-to-end tests (needs a running Viper Pro). |
| `npm run check:static` | Checks without tests, for a quick pass. |

Notes:
- On Windows, run the UI checks from the uppercase drive path (`D:\…`); a lowercase `d:\` breaks a few path tests.
- On Windows, clone to a short path (e.g. `D:\dev\viper-pro`). Python venvs created by the tests nest deeply, and a
  long checkout path exceeds Windows' 260-character limit (`ensurepip ... returned non-zero exit status 1`).
  Alternatively enable long paths (`LongPathsEnabled` in the registry, then restart).
- Some integration tests need PostgreSQL, Python or a supported browser. Review skipped tests alongside failures.
- Before a release, try the real thing: `npm run dev` on a fresh clone and walk through setup → chat.

## 5. Open a pull request

- Describe what changed, why, and how you verified it (tests added, manual steps).
- CI (`.github/workflows/ci.yml`) runs on every pull request. It checks core and the launcher on Linux,
  macOS and Windows, runs core tests with PostgreSQL, and runs the UI checks and offline Playwright suite.
- Keep pull requests focused: one feature or fix each. Large changes: open an issue or a short plan first.

## 6. Documentation

Track the installation and contribution guides, app READMEs, architecture and decisions, deployment guides,
security notes, and shared plans that explain a current design or work others can pick up. Update these in the
same pull request when behaviour changes. Test fixtures and test configuration belong in Git as well.

Kept **out of git** (see `.gitignore`): agent working notes (`docs/handoffs/`), running progress logs
(`docs/progress*.md`) and dated audit reports. Put lasting conclusions from those into the docs above instead.

## 7. Security

Viper runs commands on the owner's machine, so treat these areas with extra care and mention them in the pull request:
authentication and sessions (`apps/core/src/auth`, `apps/ui/src/lib/auth`, `apps/ui/src/proxy.ts`), approvals,
OS/browser tools, skills (they execute code), plugins and channels. Report a vulnerability privately to the maintainer
instead of opening a public issue.
