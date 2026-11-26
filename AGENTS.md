# Viper Pro monorepo: rules for agents and developers

Applies to Claude, Gemini, GPT/Codex and human developers. App-level rules live in `apps/core/AGENTS.md` (if present)
and `apps/ui/AGENTS.md`; this file covers the whole repo.

## Read first

1. `README.md` (layout, how to run)
2. `CONTRIBUTING.md` (setup, CI, and documentation policy), then the plan relevant to your task
3. The README/AGENTS.md of the app you change

## Where things are

- Core: `apps/core` (run from there or `npm run dev:core` at the root). UI: `apps/ui` (`npm run dev:ui`).
- Make Viper Pro UI changes in `apps/ui`. Start core with `npm run dev:core`.
- Runtime data and the single `.env` stay at the repo root. Never move them into `apps/`.

## Working together

- **API access needs a token.** Since the owner finished onboarding, `Bearer dev` (any token) is refused with 401.
  Agents and scripts on this machine use `VIPER_API_TOKEN` from the root `.env` (label `local-agents`):
  `Authorization: Bearer $VIPER_API_TOKEN`. Never print it, paste it into chats or commit it. For a separate,
  revocable token per agent: `npm run account -- token create <agent-name>` (list/revoke: `token list`, `token revoke <id>`).
- **Claim before shared actions**, check first, release after:
  `npm run claims -- list`, `npm run claims -- claim <agent> <area> --ttl <min>`, `npm run claims -- release <agent>`.
  Claim `pro-restart` before restarting core, `engine-repack` before repacking the engine, `env` before editing `.env`,
  and file paths for multi-file changes. Viper itself uses the `work_claim` / `work_claims` tools on the same board.
- One task per commit, message names the task ID. Commit only your own files.
- Track tests and contributor documentation. Keep setup, architecture, operational guides, and shared design plans
  current. Agent working notes stay local: `docs/handoffs/`,
  `docs/progress*.md` and dated audit reports (patterns in `.gitignore`). Never commit secrets, real tokens or `.env`.

## Quality gates

- Core: `npm run check:core` (distribution, typecheck, source rules: files ≤ 300 lines, functions ≤ 60, complexity
  ≤ 10) and its tests: `npm --prefix apps/core test` (per-test timeout; PostgreSQL tests need `VIPER_DB_*` in `.env`).
- UI: `npm run check:ui` (typecheck, lint, Vitest). On Windows run it from the uppercase path (`D:\...`).
- CI (`.github/workflows/ci.yml`) runs the same on every pull request. A change is done when both pass.
- **Done means verified.** Before reporting work as done, committing it, or releasing a claim, run `npm run verify`
  (all checks, core tests, launcher tests) and quote its result lines (violations, `# pass`/`# fail`, Vitest totals).
  A report that says "tested" without that output is not done. Also test the behaviour you changed with real inputs
  (an edge case, not only the happy path) and say what you ran.
- Config: one root `.env` (CORE + UI sections), template `.env.example`. Do not add `.env` files inside `apps/`.
- Engine changes are made in `viper-engine`, then `npm --prefix apps/core run pack:engine` and `npm --prefix apps/core ci`.
