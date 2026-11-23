# Plan: agentic chat UI (Viper Pro)

Status: READY (22 Nov 2026). Executor: Gemini. Owner review per task. Language of UI copy: Indonesian (id) + English (en).

Goal: the chat should show **what Viper does to the real world** (files, commands, results) so users can trust and
steer it, like the best coding agents. The base already exists: process card (`ActivityTimeline` + `ToolStep`),
steering/queue, reconnect, recovery notices. This plan builds on it; do not rewrite it.

## Read first (mandatory)

1. `AGENTS.md` (rules: one task per commit, claim in `docs/progress.md`, `npm run check` green, limits).
2. `docs/handoffs/STEER-ENDPOINT.md` (steering/timeline behavior you must not break).
3. Code: `src/lib/chat/types.ts` (contract), `src/lib/chat/assistant-stream.ts` (events -> messages),
   `src/lib/chat/http-mapping.ts` (history -> messages, `withToolResult`), `src/lib/chat/timeline.ts`,
   `src/components/chat/{ActivityTimeline,ToolStep,MessageItem,Composer,QueuedInputs,ChatErrorBanner}.tsx`,
   `src/lib/chat/mock-scenarios.ts` (mock driver: add a scenario per new view so it can be built without a backend).

## Global rules

- Next 16 / React 19 / Tailwind 4 / lucide. Read `node_modules/next/dist/docs/` before new Next APIs.
- Files <= 300 lines, functions <= 60 lines, complexity <= 10, no `any`. Split by responsibility.
- Run commands from `D:\Development\App\viper-ui` (uppercase drive) or Vitest fails.
- No `Date.now()` during render (cacheComponents): use `useNow` (`src/components/chat/use-now.ts`).
- Contract changes to `types.ts` must be **additive and optional**; update `MockChatDriver` and record the change in
  `docs/progress.md`. Never call HTTP/SSE from components (only `useChat()` + driver).
- Tool names arrive as remote names (`os_file_edit`, not `os__os_file_edit`); see `remoteToolName`.
- Dark mode and mobile width (360px) for every new view. Keyboard accessible, ARIA labels, no color-only meaning.
- Each task: Vitest for logic, component test for rendering, a mock scenario, and screenshots (light/dark) in the
  progress entry. E2E against the real backend is optional (Playwright `channel: "msedge"`; Pro on 4400, UI on 3100,
  cookie `APP_TOKEN=dev`).

## Data available today (verified)

| Need | Source |
| --- | --- |
| Tool name, arguments, start/end time, status | `ToolActivity` (`name`, `arguments`, `startedAt`, `endedAt`, `status`) |
| Tool output | `ToolActivity.result`: text, JSON pretty-printed, cut at 4000 chars (`toolResultText`). Structured data is in the tool message JSON block (`content[].type === "json"`) |
| `os_file_write` | args `{ path, content (<=64 KB), overwrite?, expectedSha256? }` |
| `os_file_edit` | args `{ path, ... }` in exactly one mode: (a) `target` + `replacement` (+`replaceAll`), (b) `edits[]` of `{ target, replacement, replaceAll? }`, (c) `startLine`/`endLine` + `replacement`. Result has new `sha256` and numbered post-edit snippets |
| `os_shell_exec` / `sandbox_exec` | args `{ command, cwd?, timeoutMs? }`; result JSON `{ command, stdout, stderr, exitCode, durationMs, timedOut, cancelled, truncated }` |
| `python_execute` | args `{ project, revision, code? | file?, kernelId?, params? }`; charts already rendered by `MessageCharts` |
| `job_start` / `job_status` | job output lines; a progress line matches `PROGRESS`, `40%` or `120/600` |
| `progress_update` | args `{ project, task, expectedRevision, progress: { goal, status: planned|working|blocked|done, completed[], next[], blockers[], evidence[] } }` |
| Limit / pause notices | final assistant text contains "ketik **lanjut**" (engine recovery notices) |

## Tasks (in order)

### UX-01 Structured tool results (foundation, contract)

- Add `ToolActivity.resultData?: unknown` = data of the first JSON block of the tool result message, bounded
  (drop if serialized > 64 KB). Fill it in `withToolResult` (`http-mapping.ts`) for live and history paths.
- Add `src/lib/chat/tool-views.ts`: `toolKind(name)` -> `"file-write" | "file-edit" | "shell" | "python" | "job" |
  "progress" | "file-read" | "search" | "system" | "other"` (reuse patterns in `components/chat/tool-icon.tsx`).
- Acceptance: unit tests for kinds and bounded `resultData`; existing tests stay green.

### UX-02 File changes as diffs

- `src/lib/chat/line-diff.ts`: line diff (LCS, cap 400 lines per side; above that show "diff terlalu besar" + sizes).
- Build hunks from args: mode (a) `target` -> `replacement`; (b) each `edits[]` item as its own hunk; (c) line range
  with `replacement` (label "baris X-Y diganti"); `os_file_write` = all lines added ("file baru" when `overwrite` is
  not true, else "ditulis ulang").
- `src/components/chat/tool-views/FileDiff.tsx`: header `path` + `+N −M`, unified diff (red/green, line numbers,
  monospace, horizontal scroll, max-height with "tampilkan semua"), copy button.
- `ToolStep` shows `FileDiff` instead of the generic panel for file-write/file-edit (keep raw JSON behind
  "Lihat input mentah").
- End-of-answer summary chip in `MessageItem`: "File diubah (3)" listing paths with `+/−`; click scrolls to the step.
- Acceptance: each edit mode renders correctly (tests with fixtures); large content truncated; dark mode.

### UX-03 Terminal view for commands and jobs

- `tool-views/TerminalView.tsx` for shell/sandbox: `$ command`, stdout, stderr (muted red), footer
  `exit 0 · 1.2 s` (green) or `exit 1` (red), "terpotong" badge when `truncated`, "dihentikan" when `cancelled`.
- Jobs: show the latest progress line; when it parses to a percentage or `a/b`, render a progress bar.
- Acceptance: tests for exit-code/truncation states and progress parsing (`40%`, `120/600`, `PROGRESS 3/10`).

### UX-04 Visible plan (todo checklist)

- When a `progress_update` call exists in the current answer, render a compact checklist **above** the process card:
  goal, `completed[]` checked, `next[]` unchecked, `blockers[]` warning rows, status chip. The latest call wins.
- Process card header shows "langkah N dari M" when the plan has items (M = completed + next).
- Acceptance: tests with consecutive updates (latest wins), history reload shows the same plan.

### UX-05 Rich views for read/search/system/python

- file-read: `path:start-end` + snippet (monospace, line numbers); search (`os_grep`): matches grouped by file.
- system (`os_system_stats`, `os_info`): small stat cards (RAM %, CPU, disk) with bars, from `resultData`.
- python: code block (from `args.code`, or `file` name) with copy, output below (stdout/error from `resultData`).
- Images: if `resultData` holds an image URL/media reference or the result has an image block, show a thumbnail that
  opens full size. Check the actual shape of Pro browser screenshot results first; if it needs a Pro endpoint, stop and
  write the requirement into the progress entry instead of guessing.
- Acceptance: each view has a fixture test and a mock scenario.

### UX-06 Artifact panel (right side)

- Toggle button in the chat header; panel lists artifacts of the conversation: files written/edited (path, last change,
  diff on click), charts, images, and running jobs (live progress). Mobile: bottom sheet.
- v1 uses only data already in messages. Viewing a file's current content needs a Pro read endpoint: list it as a
  backend dependency in the handoff, do not add one yourself.
- Acceptance: panel state survives reload (derived from history), keyboard accessible, no layout shift in chat.

### UX-07 Navigation and control polish

- "↓ Pesan baru" button when the user scrolled up while Viper writes (`Thread.tsx` already tracks pinning).
- "Lanjutkan" chip under an answer that ended with a limit/pause notice (text contains "ketik **lanjut**" and the run
  is not running): sends "lanjut" with the same effort.
- Keyboard: `Esc` = Stop while running (not while typing in a modal), `↑` in an empty composer = put the last user
  message back for editing (sends as a new message), `Ctrl+K` = focus conversation search.
- Acceptance: tests for each shortcut and the chip condition.

### UX-08 Viper Pro identity

- `NEXT_PUBLIC_VIPER_EDITION=pro|host` (default `host`, baked at build like other public values). `pro`: title
  "Viper Pro", empty-state subtitle and 4 suggestions about real tasks (e.g. "Cek kenapa laptop lambat", "Analisis file
  CSV", "Rapikan folder proyek", "Buat ringkasan dari halaman web"). `host` keeps current HRIS copy.
- Acceptance: both editions render; i18n id/en.

## Out of scope (needs engine/Pro work first)

- "Izinkan untuk percakapan ini" approvals and risk labels: comes with the auth/capabilities plan
  (`PLAN-AUTH-ONBOARDING.md` di root monorepo).
- Token/cost per answer: needs usage in public run events; note it, do not compute in the UI.
- Editing/branching an earlier message: the engine has no branching; UX-07 only refills the composer.

## Definition of done (every task)

`npm run check` green (typecheck, lint, tests), new tests for the task, mock scenario added, light+dark+mobile
screenshots attached to the progress entry, `docs/progress.md` updated with CLAIM then DONE, one commit per task
(`UX-0N: ...`). No change to steering/reconnect behavior; `timeline-steer`, `activity-ui` and `resilience` tests must
stay green.
