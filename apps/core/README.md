# Viper Pro

TypeScript host for the packaged Viper Engine, with durable runs, an approved OS tool suite, reusable skills and adaptive Docker/native execution. Model quality and comparisons with other agents require separate evaluations; roadmap items are not shipped capabilities.

## Local setup

Use Node.js 22.16+ and PostgreSQL. Copy the monorepo root `.env.example` to the root `.env` (one file for core and UI; core loads it via `--env-file-if-exists=../../.env`), configure the database/model/cursor secret, and set `VIPER_PRO_WORKSPACE_ROOT` to the existing operator/source directory. User workspaces are allocated separately under the data root. `compose.yaml` starts the dedicated PostgreSQL service only; it does not start the Pro application.

```sh
# dari root monorepo
npm run install:all
npm run db:up          # PostgreSQL via apps/core/compose.yaml + root .env (opsional bila sudah punya DB)
npm run db:migrate     # opsional: core juga memigrasi sendiri saat start (VIPER_AUTO_MIGRATE=true)
npm run setup:python   # .venv di root repo
npm run dev:core
```

`setup:python` installs pinned NumPy/pandas/SciPy/matplotlib dependencies into `.venv`. For the optional video skill, also run `npm run setup:python -- --video`. `VIPER_PYTHON_EXECUTABLE` selects another interpreter explicitly. Python dependencies are separate from npm dependencies.

## Configuration ownership

Pro reads the root `.env` with `npm run dev` and injects parsed settings into the engine dependency. It does not read a sibling engine/host `.env`. Existing process environment overrides values loaded from `.env`.

`npm run build` produces `dist/`. `npm start` uses environment provided by the process/container. For explicit local file loading after a build, use `npm start` (loads `../../.env`).

Each run selects low/medium/high effort. `VIPER_RUN_*` settings control cumulative token, model/tool-call and wall-clock ceilings. Approval waiting counts against wall time. A large run budget does not enlarge the model context window or reserve tokens upfront.

## Execution boundaries

- Keep `VIPER_SAFE_MODE=true` for approval before shell, skill and mutating operations. Autonomy level changes planning guidance; it does not grant permissions or bypass policy.
- Native shell and Python skills run on the host. Workspace paths, timeout and output limits are not OS isolation. Use a dedicated workspace and OS account appropriate for the task.
- `sandbox_exec` uses Docker when available in auto mode. `preferEngine=docker` fails if unavailable. `VIPER_SANDBOX_REQUIRE_DOCKER=true` enforces Docker and rejects alternate native shell/skill/arbitrary Docker-control tools, even with safe mode disabled. Native Python skills require the default `false` until container skill execution is added.
- Docker uses a local image (`node:22-alpine`, no automatic pull), network none, resource limits and a read-only container root. The approved workspace mount is writable. Cleanup failure is reported explicitly; do not retry an uncertain operation blindly.
- Internal MCP uses a fresh private capability token per startup. This is independent from future user authentication; do not expose that token or route the internal MCP port publicly.
- Skills receive no provider/database secrets automatically. Forward required variables explicitly with `VIPER_SKILL_ENV_ALLOWLIST`.

## Skills and results

Discover summaries with `skill_list`, inspect `skill_read`, then execute the exact reviewed revision with approval. Revisions cover instructions, scripts, manifests and supporting assets; changed packages need fresh review. Execution uses a verified snapshot. Third-party SKILL.md formats are supported within documented limits, not guaranteed to run without their dependencies.

Python chart results use bounded typed data and render directly in Viper UI, including embed. The model does not need PNG data or localhost image URLs. Video results are verified workspace artifacts; authenticated browser video delivery is a separate integration. Internal media files require a capability token and are not public browser endpoints.

## Validation and roadmap

`npm run check` verifies distribution integrity, TypeScript and source size/complexity rules; `npm run build` verifies compilation. Per repository policy, local test scripts, development plans, fixtures and audit evidence stay outside Git. Product SKILL.md files and runtime setup scripts ship with the application.

Phase 1–6 behavior is covered by local runtime and isolated PostgreSQL worker tests. Live Docker isolation and native Linux execution remain release checks; offline contract tests do not certify a production sandbox. Model routing and self-evolution belong to later phases.

## Creative workspace runtime (Phase 5)

Skills are optional recipes. `narrated-slideshow` composes supplied images, narration and captions with custom colors; it does not generate running characters. Its forced studio branding/cards/equalizer were removed. For animation, simulation or an unsupported task, the agent can implement custom code without creating a skill.

Four MCP tools provide the general Python path:

1. `python_environment_info`: inspect a stable project ID, installed packages, environment revision and live kernels.
2. `python_environment_prepare`: create/reuse a project venv and install missing package requirements into it. Core Viper dependencies remain separate. A package change publishes a new generation only after installation succeeds; previous running environments are not modified.
3. `python_execute`: run short code or a workspace `.py` file with its content hash and the expected environment revision. Reuse the returned `kernelId` for variables/imports. Execution still follows approval policy.
4. `python_kernel_close`: release a temporary kernel; project scripts, environment and package locks remain.

Persistent project files live in `projects/<project>/`. Managed venv generations and pip cache live in `.viper/python/`; neither is the application's `.venv`. Do not copy a venv between operating systems; rebuild from its package lock on the target runtime. Generations remain on disk for reuse; remove obsolete generations only after their kernels are closed.

`VIPER_PYTHON_ENABLED=false` hides these tools. `VIPER_PYTHON_INSTALL_POLICY=auto|approval|disabled` controls typed workspace package preparation; default `auto` allows the agent to prepare its project without approving each package. `disabled` prevents package additions. Arbitrary code still requires approval when safe mode is enabled. Neither mode permits global installation by default: the installer always uses the project's interpreter and isolated pip, with package/version requirements and binary wheels only. System dependencies/source builds need a separate explicit operator decision.

`VIPER_PYTHON_BACKEND=auto` selects Docker when mandatory isolation is enabled, otherwise native venvs. Set `docker` explicitly to use it without changing other tools. Docker requires the configured local `VIPER_PYTHON_IMAGE` (default `python:3.13-slim`), has no silent native fallback, and keeps the same persistent project storage. Installation runs with network access; execution runs with network disabled, a read-only container root and CPU/memory/PID limits. This is distinct from the generic Node sandbox image.

Kernel count, idle lifetime, per-call timeout, output size and memory settings are configurable through `VIPER_PYTHON_*`. Native Windows reports that it has no hard OS memory isolation. Linux applies an address-space limit; Docker also enforces its container limit. Kernels expire on idle, close on cancellation/timeout and do not survive host restart. Save important state to project files. A traceback is returned for the agent to inspect, repair and verify; code is not silently retried.

Use `job_start` for long shell or managed Python tasks and `job_status` to wait for progress without keeping a foreground call open. Python jobs execute a snapshot of the approved script, preserve the requested project working directory and accept literal arguments. The host reserves concurrent slots before asynchronous preparation. Cancellation and timeout target only processes/containers created by that job; uncertain cleanup remains `lost` and retains its resource slot until reconciled. Restarted hosts report old running jobs as `lost` and never terminate a PID merely read from saved metadata. Logs are capped and status returns bounded tails. `projects/<project>/PROGRESS.md` lets the agent discover unfinished work across conversations; project files and generated artifacts stay outside source control.

The Gemini provider uses the engine's validated OpenAI-compatible adapter. Output token limits, streaming, cancellation, usage and malformed tool arguments follow the same engine contract. Offline protocol fixtures verify this integration; they do not certify a live provider/model endpoint. Example environment values match code defaults; existing `.env` values remain explicit operator overrides. Autonomy guidance never bypasses `VIPER_SAFE_MODE` or mandatory Docker policy.

Project IDs scope reusable environments inside this host workspace; they are not a replacement for future multi-user filesystem/security isolation. Internal MCP tokens stay out of Python workers. Authenticated browser artifact/video delivery remains a separate integration.

## Procedural memory and experimental worktrees (Phase 6)

`VIPER_PROCEDURES_ENABLED=true` enables scoped procedure tools. Search returns compact summaries on demand; read a selected recipe for its requirements, steps, verification and limitations. Nothing loads all recipes into each prompt. Memory uses the engine's existing learning/recall services and schema; no separate recipe database or generated executable skill is introduced.

The review flow is `procedure_runs` / `procedure_outcome` → `procedure_feedback` → `procedure_propose` → `procedure_review`. Feedback references an owned user message after a completed run. A proposal requires a clean completed run and current confirmed feedback. Acceptance requires a new owned user message whose complete text exactly matches the candidate, its digest/revision, and tool approval. Feedback and review always require approval, even if safe mode is disabled. The current generic UI can show the tool approval; a dedicated recipe-review editor is future UI work.

`procedure_proposals` lists compact pending/rejected/stale summaries, and `procedure_proposal_read` reads one full candidate. Only accepted recipes with matching note revision and current confirmed outcome feedback appear in `procedure_search` / `procedure_read`. A copied marker in an ordinary memory note cannot fake provenance. Disputed or changed feedback removes the recipe from retrieval. Recipes remain user assertions and must be re-verified for the current task. Scoped internal credentials bind actor/app/tenant on the server; model arguments cannot select another identity. Disabling this feature hides its MCP tools and preserves stored notes.

Use `os_git_worktree_create` to create a unique `viper/...` branch and experiment under the returned cwd. By default it snapshots tracked and non-ignored untracked source changes without moving the source HEAD or index; `includeWorkingTree=false` starts from HEAD. Ignored files, node_modules and venvs are not copied. Storage is `.viper/worktrees/`, excluded with the repository's local Git exclude when necessary. This changes Git administrative metadata but not source files. `os_git_worktree_list` discovers recorded work after restart; diff and rollback revalidate registration, branch and path. All source paths must remain in the configured workspace.

`os_git_worktree_diff` compares against the original snapshot. `os_git_worktree_rollback` defaults to a dry run and retains added files unless `removeAdded=true`; an actual rollback creates a safety checkpoint. It restores worktree files, not branch history. No automatic merge or worktree deletion occurs. Native Git can execute configured repository filters/hooks, so mandatory Docker policy rejects these Git tools until a container Git implementation exists. Worktrees share a Git object database and are not OS security isolation.

## Multi-user workspaces and reviewed system evolution

Before hosting accounts, set `VIPER_PRO_ACCESS_MODE=multiuser` and configure `VIPER_PRO_IDENTITIES_JSON` with high-entropy bearer token SHA256 hashes and server-owned actor/tenant/role bindings, or inject a verified `authenticate` provider into `startPro`. Multi-user mode refuses startup without one. `local` retains developer identity compatibility and grants no operator capability without verified authentication; it is not production login. The UI login/account-administration surface is separate from this backend identity boundary.

After updating (`git pull`) just start core again: every start applies pending engine and Pro migrations itself (`VIPER_AUTO_MIGRATE=true`, default; safe with several starters thanks to PostgreSQL advisory locks and the SQLite singleton lock), then checks both schemas. With `VIPER_AUTO_MIGRATE=false` (e.g. a runtime DB user without DDL rights) core refuses to start until `npm run db:migrate` was run. No automatic migration or reassignment of old global project files occurs because their ownership is unknown.

Ordinary tool calls select a private workspace from authenticated actor/app/tenant on the server. Files, project notes, Python environments/kernels, jobs and artifact paths use that workspace root; arbitrary path/actor arguments cannot select a sibling. Data defaults to `.viper/data/workspaces/<uuid>`; `VIPER_PRO_DATA_ROOT` may select a persistent external volume. Keep that data out of source control. The infrastructure MCP token has no managed workspace access; actor-scoped internal tokens remain private to the backend.

`workspace_create` creates a shared project owned by the caller. `workspace_member_set` grants/revokes viewer/editor membership in the same tenant and always requires approval. `workspace_list` returns only accessible workspaces. To operate on a shared project, call `workspace_tool` with `{workspaceId, tool, input}`. Selection applies only to that call, so concurrent sessions cannot change each other's active workspace. Membership is rechecked on each call, including after runtime caching. Artifact transport also checks an explicit workspaceId when supplied.

Normal users and shared workspaces require containers for code execution, irrespective of operator native preferences. Their mount contains only the selected workspace. Missing Docker fails closed; native shell, host process/network/service tools, arbitrary Docker controls and native skill execution are not user capabilities. Operators are exact server-configured actor/tenant principals backed by verified authentication; their private experiments may use native execution only under operator configuration and approval. `cwd` checks alone never provide multi-user OS isolation. `VIPER_SANDBOX_MODE` native/preferred behavior cannot override the managed normal/shared container boundary.

Use `progress_read`, `progress_list` and `progress_update` for resumable work. State is keyed by workspace/project/task, uses expectedRevision compare-and-set and records every successful revision. Normal task-progress writes can proceed without a separate approval; shared ACL still applies. `projects/<project>/tasks/<task>/PROGRESS.md` is a generated view, not authority. Python environment discovery reads database summaries for the selected workspace, including multiple tasks per project; it does not scan the old application-wide `projects/viper-self` folder. Two users may use the same project/task names independently.

Workspace runtimes share aggregate admission limits (`VIPER_PRO_MAX_TOTAL_JOBS`, `VIPER_PRO_MAX_TOTAL_KERNELS`) in addition to per-workspace limits. Unconfirmed cleanup retains its slot. `VIPER_PRO_MAX_ACTIVE_WORKSPACES` bounds cached runtime instances. These are process-local limits, not multi-host quota accounting.

Verified operators can use `evolution_propose` → `evolution_prepare` → `workspace_tool` in the returned experiment → `evolution_evaluate` → `evolution_review`. Each proposal has its own workspace, revision and audit history. Evaluation requires an operator-maintained external standalone Node harness configured by `VIPER_EVOLUTION_HARNESS` and its exact SHA256. The evaluator snapshots those bytes, mounts them read-only outside the candidate, pins the local Docker image ID, disables network and bounds resources/output. It expects only JSON on stdout: `{"passed":true,"checks":[{"name":"behavior regression","passed":true}]}` with optional finite numeric metrics. The harness must provide meaningful independent regression/quality checks; a self-reported PASS is not evidence of superiority.

Missing harness/image, unsuccessful checks, changed candidate bytes, changed evaluation policy or uncertain cleanup prevent approval. Review rechecks both candidate and source base, and always requires operator approval. Acceptance creates an immutable `refs/viper/releases/<proposal>` candidate reference and stores `deployed:false`; it never edits live files, merges, deploys or restarts the application. Deployment remains an explicit operator action. Strict mandatory-Docker mode also refuses native Git evolution operations until a container Git adapter exists. Future autonomous evolution must retain these release/evaluation boundaries.
