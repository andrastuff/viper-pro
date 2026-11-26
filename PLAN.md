# VIPER PRO: Autonomous Engineering & Simulation Agent

> **Vision**: An enterprise-grade, polyglot autonomous AI agent engineered to decisively outperform Nous Research Hermes by combining safe, sandboxed OS & Python simulation execution with durable state machines, procedural memory, self-evolving skills, time-travel debugging, and transactional PostgreSQL checkpointing.

> **Monorepo (2026-11-23):** core code paths in this plan (`src/...`, `scripts/...`, `tests/...`, `skills/...`) are
> relative to `apps/core/`; the web UI is `apps/ui/`. Runtime data and `.env` stay at the repo root. See
> `PLAN-MONOREPO.md` and `README.md`.

---

## 1. Executive Summary

`viper-pro` is a dedicated, self-contained host environment built on top of `@devduluin/viper-engine`. While `viper-host` is tailored for multi-user SaaS Copilot workloads (read-only queries, HRIS, page reading), **Viper Pro** is engineered for unrestricted yet secure autonomous computing:
- **Core Host Language**: **100% TypeScript / Node.js** (preserving strict type-safety, async streaming SSE, connection pooling, and direct integration with `viper-engine`).
- **Immediate Focus [P0]**: **Cross-Platform OS Suite**:
  - **Production Target**: Native Linux/Ubuntu Server (bash, systemd, /proc, ss).
  - **Development Target**: Native Windows 11 Laptop (PowerShell 7/5.1, path normalization `D:\...`, UTF-8, Windows process & socket inspection).
- **Universal Skill Engine**: Native loader for open-source Agent Skills (`skills/<name>/SKILL.md` + scripts), fully compatible with Claude/Antigravity/GitHub skill ecosystems.
- **Polyglot Execution**: Sandboxed OS, Bash/PowerShell, Python kernel (NumPy, SciPy, PyTorch), and dynamic script execution.
- **Dedicated Persistence**: Isolated PostgreSQL database (`viper_pro_db`) with transactional checkpoints and event replay.
- **Dual Surface**: Pro Interactive Web Workspace (Next.js) + Developer Terminal CLI with real-time mid-flight steerability.

---

## 2. Priority Phasing Overview

To ensure rapid execution without distraction, features are categorized into explicit priority tiers:

| Priority Label | Focus Area | Scope & Goal |
| :--- | :--- | :--- |
| **`[P0 - IMMEDIATE]`** | **Host Foundation & Cross-Platform OS Suite** | Standalone DB, Engine Host, OS Detection, Linux/Ubuntu Server Target + Windows 11 Local Dev Tools (PowerShell, Path Normalization). |
| **`[P1 - NEXT]`** | **Universal Skill Engine & Sandboxing** | Open-source `skills/` loader, Docker containerized sandbox runner for isolated safety. |
| **`[P2 - EXPANSION]`**| **Python Simulator & Git Time-Travel** | Jupyter/IPython kernel (NumPy, PyTorch, Plotly), Git worktree isolated diffs & instant rollback. |
| **`[P3 - ADVANCED]`** | **Self-Evolution & Cost Routing** | Autonomous Toolmaker (agent writes skills), Time-Travel Scrubber, Cognitive Tiering (70-80% cost cut). |
| **`[P4 - HORIZON]`**  | **Enterprise Watchdogs & Collaboration**| Background cron daemons, Blast Radius Predictor, Multiplayer live session sharing, Air-Gapped Mode. |

---

## 3. Detailed Specification: [P0] Dual-Platform OS Suite

The OS layer is designed to run seamlessly in two environments:
1. **Windows 11 Laptop**: The primary local development & testing machine.
2. **Ubuntu / Debian Linux**: The primary production server environment.

```
src/tools/os/
├── index.ts              # Tool registrations and policy bindings
├── detector.ts           # OS Environment Fingerprinting (Linux vs Windows 11, Distro, Arch)
├── paths.ts              # Cross-platform path normalization (POSIX vs Windows drive letters)
├── shell.ts              # Command execution (bash on Linux, powershell.exe on Windows)
├── filesystem.ts         # High-precision chunked read, write, edit, grep, and directory tree
└── diagnostics.ts        # System stats (CPU, RAM, Disk, Sockets: ss/netstat, Services: systemd/sc)
```

### 3.1. Dynamic OS Detection & Fingerprinting
Before executing any system task, Viper Pro fingerprints its host environment:
- **Platform**: `process.platform` (`win32` vs `linux` vs `darwin`).
- **If Windows 11 (`win32`)**:
  - Detects Windows version & build number (`os.release()`, *e.g.*, `10.0.22631` for Windows 11 23H2).
  - Shell resolution: Prefers `pwsh.exe` (PowerShell 7) -> `powershell.exe` (Windows PowerShell 5.1) -> `cmd.exe`.
  - Encoding: Enforces `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8` for proper character streaming.
- **If Linux (`linux`)**:
  - Parses `/etc/os-release` (detects Ubuntu, Debian, Alpine, RHEL).
  - Privilege: Checks UID 0 (`root` status) vs standard user (`whoami`).
  - Shell resolution: Prefers `/bin/bash` -> `/bin/sh`.
  - Service Manager: Detects `systemd` availability vs container init.

### 3.2. Cross-Platform Path Normalizer (`paths.ts`)
To prevent slash confusion between Windows (`D:\Development\App`) and Linux (`/app/...`):
- Normalizes relative and absolute paths cleanly.
- Preserves Windows drive letters (`C:`, `D:`) during local testing.
- Guards against directory traversal exploits (`../../etc/passwd` or `..\..\Windows\System32`).

### 3.3. Complete OS Tool Matrix

| Tool Name | Parameters | Linux Behavior | Windows 11 Behavior | Default Safety Policy |
| :--- | :--- | :--- | :--- | :--- |
| `os_info` | *None* | Ubuntu/Debian distro, kernel, bash, root status | Windows 11 build, PowerShell version, arch | `execute` (Auto) |
| `os_shell_exec` | `command`, `cwd?`, `timeoutMs?`, `background?` | Spawns `/bin/bash -c "<cmd>"` | Spawns `powershell.exe -NoProfile -Command "<cmd>"` | `requires_approval` (Mutating/Dangerous) |
| `os_file_read` | `path`, `startLine?`, `endLine?` | Chunked file read | Chunked file read with Windows path support | `execute` (Auto) |
| `os_file_write` | `path`, `content`, `overwrite?` | Atomic write | Atomic write with Windows ACL support | `requires_approval` |
| `os_file_edit` | `path`, `target`, `replacement` | Precision character/line replacement | Precision replacement (CRLF / LF normalized) | `requires_approval` |
| `os_directory_list` | `path`, `recursive?`, `maxDepth?` | POSIX permissions, byte sizes, dates | Windows file attributes, byte sizes, dates | `execute` (Auto) |
| `os_grep` | `pattern`, `path`, `recursive?`, `filePattern?` | Fast grep / ripgrep | Node regex or `Select-String` fallback | `execute` (Auto) |
| `os_system_stats` | *None* | Load average, `df -h`, `/proc/meminfo` | CPU load, disk free space (`Get-PSDrive`), RAM | `execute` (Auto) |
| `os_net_stat` | `filter?` (`listening`, `all`) | `ss -tuln` / `netstat -tuln` | `Get-NetTCPConnection` or `netstat -ano` | `execute` (Auto) |
| `os_service_status` | `serviceName` | `systemctl is-active <service>` | `Get-Service <service>` | `execute` (Auto) |
| `os_docker_status` | *None* | Checks docker version & daemon responsiveness | Checks docker on Windows host/pipe | `execute` (Auto) |
| `os_docker_ps` | `all?` | Lists containers with JSON metadata | Lists containers with JSON metadata | `execute` (Auto) |
| `os_docker_logs` | `container`, `tail?` | Tails stdout/stderr from container | Tails stdout/stderr from container | `execute` (Auto) |
| `os_docker_exec` | `container`, `command`, `user?`, `workingDir?` | Runs command inside container | Runs command inside container | `requires_approval` |
| `os_docker_compose` | `action`, `composeFile?`, `cwd?`, `detached?` | Runs `docker compose <action>` | Runs `docker compose <action>` | `requires_approval` |

---

## 4. Verified capability status (audit)

Outperforming Hermes is a target, not a measured result. The previous comparison table mixed aspirations with unsupported competitor claims; it is intentionally replaced by implementation status.

| Capability | Current evidence | Remaining gate |
| --- | --- | --- |
| Durable engine/host | Packaged engine, PostgreSQL checkpoints, replay, scoped connections and singleton guard | Scenario-level evaluation with real models |
| OS suite | Windows-native process, file, shell and cancellation tests | Native Linux runtime verification |
| Universal skills | YAML/SKILL.md, explicit schemas, reviewed package revisions, polyglot runners | Not a guarantee that every third-party ecosystem is drop-in compatible |
| Python analysis | Real NumPy/pandas/SciPy/matplotlib computations and typed UI charts | Managed stateful kernels implemented in Phase 5; live Docker verification pending |
| Adaptive sandbox | Native bounded execution and Docker lifecycle contract tests | Live Docker isolation/cancellation verification; native is NOT OS isolation |
| Memory | Engine user memory plus reviewed procedural recipes with provenance | Recipes remain user assertions; no automatic executable skill promotion |
| Interfaces | Existing shared web UI and typed charts | Dedicated CLI/workspace/time-travel are future phases |
| Model routing/self-evolution | Planned | Not implemented or benchmarked |
| Web research / browser | Native read-only tools in `src/browser/*` (fetch verified live; screenshot saved but not viewable by agent; search relevance broken) | Phase 11: sessions/actions, secure login, vision; Phase 12: ergonomics; Phase 13: `web_research`, citations, research eval vs Hermes (search API providers deferred) |

Detailed audit evidence and limitations must be read before promoting phase checkboxes to production readiness.

---

## 5. High-Level Architecture

```mermaid
flowchart TD
    subgraph UI ["User Surfaces"]
        CLI["Viper Pro CLI\n(Terminal Client + Mid-Flight Steer)"]
        WEB["Viper Pro Web Workspace\n(Chat + Interactive Canvas + Scrubber Timeline)"]
    end

    subgraph Host ["viper-pro Host Environment (TypeScript / Node.js)"]
        API["Engine HTTP & SSE Gateway"]
        OS_SUITE["[P0] Dual OS Suite\n(Detector + Shell + Filesystem + Diagnostics)"]
        ROUTER["Cognitive Tiering Router\n(Fast Tier vs Reasoning Tier)"]
        SKILL_ENG["Universal Skill Engine\n(Loader + Autonomous Toolmaker)"]
        SCRUBBER["Time-Travel Debugger Engine\n(State Checkpoint Rewind)"]
        POLICY["Safety & Policy Decider\n(execute / requires_approval)"]
        WORKER["Durable Run Worker"]
        LEARN["Learning & Memory Synthesizer\n(Skill Bank Engine)"]
    end

    subgraph Core ["viper-engine (Kernel - TypeScript)"]
        SM["State Machine & Agent Loop"]
        BUDGET["Context & Token Budgeter"]
        STORE["PostgreSQL Checkpoint Ledger"]
    end

    subgraph DB ["Dedicated Persistence"]
        PG[("PostgreSQL 18\n(viper_pro_db)")]
    end

    subgraph Runtimes ["Execution Targets"]
        WIN_DEV["Local Windows 11\n(PowerShell / Native Node)"]
        LINUX_PROD["Production Linux Server\n(Ubuntu / Debian / Docker)"]
        SKILLS_DIR["Universal Skills Directory\n(Python / Bash / JS scripts)"]
        PY_BOX["Python Simulator Kernel\n(IPython / Jupyter MCP)"]
    end

    CLI -->|SSE / REST| API
    WEB -->|SSE / REST| API
    API --> Host
    Host --> OS_SUITE
    OS_SUITE --> WIN_DEV
    OS_SUITE --> LINUX_PROD
    Host --> ROUTER
    ROUTER --> Core
    Core --> DB
    Host --> Runtimes
    Host --> LEARN
    LEARN --> STORE
    SCRUBBER --> STORE
    SKILL_ENG --> SKILLS_DIR
```

---

## 6. Actionable Roadmap & Prioritized Checklist

### Phase 1: Host Foundation & Dedicated Persistence `[P0 - IMMEDIATE]`
- [x] **1.1. Project Initialization (TypeScript / ESM)**:
  - Setup `package.json` with ESM, TypeScript 5.8+, and link `"viper-engine": "file:vendor/viper-engine-0.1.0-xxxx.tgz"`.
  - Configure `tsconfig.json` for NodeNext module resolution.
- [x] **1.2. Dedicated Database Setup**:
  - Create `compose.yaml` with standalone PostgreSQL 18 container (`viper-pro-postgres`) storing to `viper-pro-data`.
  - Set default database name to `VIPER_DB_NAME=viper_pro`.
- [x] **1.3. Migration & Startup Runner**:
  - Implement `src/migrate.ts` calling `migrateDatabase` from `viper-engine`.
  - Implement `src/main.ts` with `startEngineHost` using `appId: "viper-pro"`.
- [x] **1.4. Health & Verification**:
  - Implement `scripts/health-check.mjs` verifying DB connection and schema readiness.

### Phase 2: Dual OS Suite (Windows 11 Dev + Linux Server) `[P0 - IMMEDIATE]`
- [x] **2.1. Dynamic OS Detection (`src/tools/os/detector.ts`)**:
  - Detect platform (`linux` vs `win32`), parse Windows 11 build / Linux `/etc/os-release`, CPU arch, user UID/GID (or Windows username), and default shell (PowerShell vs Bash).
- [x] **2.2. Cross-Platform Path Normalizer (`src/tools/os/paths.ts`)**:
  - Handle Windows drive letters (`D:\...`) and POSIX paths cleanly without escaping bugs.
- [x] **2.3. Terminal & Command Runner (`src/tools/os/shell.ts`)**:
  - Implement `os_shell_exec`:
    - On Windows 11: spawn `powershell.exe -NoProfile -Command "..."` with UTF-8 encoding.
    - On Linux: spawn `/bin/bash -c "..."`.
    - Support streaming stdout/stderr, timeout cancellation, and exit code capture.
- [x] **2.4. High-Precision Filesystem (`src/tools/os/filesystem.ts`)**:
  - Implement `os_file_read`, `os_file_write`, `os_file_edit` (target-replacement), `os_directory_list`, and `os_grep` with CRLF/LF tolerance.
- [x] **2.5. Server & Local Diagnostics (`src/tools/os/diagnostics.ts`)**:
  - Implement `os_system_stats` (CPU/RAM/Disk), `os_net_stat` (listening sockets), and `os_service_status` (`systemctl` on Linux, `Get-Service` on Windows).
- [x] **2.6. Local Test Harness (`scripts/test-os-local.mjs`)**:
  - Test suite directly executable on the local Windows 11 laptop to verify all OS tools pass before deployment.

### Phase 3: Universal Skill Engine `[P1 - NEXT]`
- [x] **3.1. Skill Directory Scanner (`src/skills/loader.ts` & `frontmatter.ts`)**:
  - Scan `skills/*/SKILL.md`, parse YAML/JSON frontmatter (name, description, tags, schema, version).
- [x] **3.2. Polyglot Script Runner (`src/skills/runner.ts`)**:
  - Dispatch skill execution to corresponding runner (Node.js for `.js/.ts`, Python runner for `.py`, PowerShell for `.ps1`, Bash runner for `.sh`, SQL for `.sql`).
- [x] **3.3. Open-Source Compatibility Test & Production Starter Skill**:
  - Verify importing standard GitHub/Claude skills into `skills/`.
  - Built & verified production-ready starter skill: `skills/postgres-doctor/` with live PostgreSQL healthcheck, connection inspection, and bounded diagnostic statistics (not a measured bloat diagnosis).
  - Exposed 3 MCP tools: `skill_list` (read-only discovery), `skill_read` (read-only SOP viewer), `skill_execute` (safe execution).
  - Test suite verified with `scripts/test-skills.mjs`.

### Phase 4: Containerized & Adaptive Dual-Engine Sandbox Isolation `[P1 - NEXT]`
- [x] **4.1. Adaptive Sandbox Runner (`src/sandbox/adaptive-runner.ts`)**:
  - Dual-Engine Router: Auto-detects Docker daemon. If Docker is active (production server), routes to containerized runner. If Docker is unavailable (laptop dev), gracefully falls back to Native Bounded Sandbox.
- [x] **4.2. Dockerized Sandbox Runner (`src/sandbox/docker-engine.ts`)**:
  - Ephemeral container execution (`docker run --rm`) with persistent workspace mount (`/workspace`), memory limit (`2g`), CPU limit (`2.0`), PID limit, and container kill on abort/timeout.
- [x] **4.3. Native Bounded Sandbox Runner (`src/sandbox/native-engine.ts`)**:
  - Workspace path/cwd checks (not a boundary for arbitrary native commands), execution timeouts, buffer limits (16KB default, 64KB maximum per stream), and environment sanitization (blocking host credentials & API keys).
- [x] **4.4. MCP Tools & Verification**:
  - Exposed `sandbox_info` (read-only capability inspector) and `sandbox_exec` (safe sandboxed command runner).
  - Native and Docker lifecycle contract tests pass; live Docker execution is a separate release gate.
  - [ ] Verify isolation, mounted workspace writes, timeout/abort cleanup and restart on an actual Docker daemon.

### Phase 5: Creative Python Workspace & Persistent Environments
- [x] **5.1. General creative runtime, no skill prerequisite**: managed Python code/file execution, persistent per-project venvs and project directories; short inline code and modular scripts with content hashes.
- [x] **5.2. Dependency manager**: constrained wheel installation, persistent pip cache and package locks, auto/approval/disabled policy, versioned atomic environment publication and rollback on failure. Core Viper .venv remains separate.
- [x] **5.3. Stateful kernels**: explicit reusable kernel IDs, bounded concurrency/output/idle lifetime/timeouts, cleanup on cancel/shutdown and honest state-loss reporting. Project files/dependencies persist across host restart; kernel memory does not.
- [x] **5.4. Native and Docker backend contracts**: auto follows mandatory isolation; Docker uses a configured local Python image, deterministic mount paths, no execution network, resource controls and confirmed task-owned cleanup. No silent native fallback.
- [x] **5.5. Tool-driven correction loop**: bounded traceback/installer diagnostics allow the agent to repair and verify code. No invisible retries or automatic re-execution of uncertain effects.
- [x] **5.6. Optional skill selection**: video-maker renamed narrated-slideshow; supplied scenes/images/palette replace forced studio branding. Skills are recipes, not capability limits. Real code creates animation without a skill.
- [x] **5.7. Offline and PostgreSQL validation**: real native package install/reuse, restart persistence, GIF creation, script/revision conflicts, error repair, output bounds, cancellation/idle cleanup, MCP and durable approval accept/reject.
- [ ] **Release gate**: run Docker kernels/installation/cancellation on actual target Linux/Docker; contract tests do not certify a live container.
- [ ] **Separate integration**: authenticated owner-scoped browser artifact/video delivery and live model quality evaluation remain outside this implementation. No claim of professional character animation from the slideshow recipe.

### Phase 6: Reviewed Procedural Memory & Experimental Worktrees
- [x] **6.1. Procedural Bank Integration**:
  - Use public engine learning/recall services backed by the existing memory_notes/memory_proposals schema; the old scoped_notes placeholder was not an actual packaged table. No direct writes or new migrations.
  - Outcome discovery, current feedback, structured candidate proposals, exact user-confirmed review, bounded on-demand search/read and provenance checks. Disputed/current-feedback and note-revision mismatches exclude recipes from retrieval.
  - Scope comes from engine-issued internal credentials, not model-supplied actor/tenant fields. Feedback/review always require approval. Disable tools with VIPER_PROCEDURES_ENABLED=false without deleting stored notes.
- [x] **6.2. Git Worktree Manager**:
  - os_git_worktree_create/list/diff/rollback: owned worktrees, unique branches, dirty-source snapshots, local storage exclusion, bounded diffs, preview-first reversible file rollback and registration/branch/path revalidation. Main HEAD/index/source remain unchanged.
  - No automatic merge/deletion. Worktrees share Git metadata and are not OS isolation; native Git is rejected under mandatory Docker policy.
- [x] **6.3. Validation**: local component/HTTP/real-Git tests and isolated PostgreSQL learning lifecycle plus durable worker-to-scoped-MCP retrieval. See docs/handoffs/PHASE6-INTEGRATED.md and artifacts/phase6-* evidence.
- [ ] **Separate UI enhancement**: dedicated recipe review editor (current generic approval works; exact candidate text still needs an explicit user message).
- [ ] **Release gates**: live Docker/native Linux/provider validation remain open from Phase 5; no professional-animation or competitor benchmark claim.

### Phase 7: Cognitive Tiering & Model-Agnostic Router `[P3 - ADVANCED]`
- [ ] **7.1. Smart Model Router**:
  - Route simple file/grep tasks to Fast Tier (Claude 3.5 Haiku, Qwen-2.5-Coder) and architecture/math to Reasoning Tier (Claude 3.7 Sonnet, o3-mini).
- [x] **7.2. Autonomous Toolmaker Engine**:
  - Allows agent to synthesize, dry-run test in ephemeral sandbox (`skill_dryrun`), and propose new reusable skills (`skill_propose`).
  - Protected by user approval card in UI with SOP and script code viewer (`SkillProposalApproval.tsx`).
  - Automatically compiles `SKILL.md` frontmatter, validates safe paths, saves scripts to `skills/<name>/`, and refreshes the live catalog.
- [ ] **7.3. Time-Travel Scrubber Engine**:
  - Rewind run state to Step $N$ and fork new runs from prior checkpoints.
- [ ] **7.4. Mid-Flight Steerability Handler**:
  - Inject user messages into active run loops without cancelling.

### Phase 8: Dual User Surfaces (Web Canvas + Terminal CLI) `[P3 - ADVANCED]`
- [ ] **8.1. Pro Terminal CLI**:
  - Interactive terminal client (Node.js) with streaming, approvals, and intervention keybinding.
- [ ] **8.2. Web Workspace & Generative Canvas**:
  - Next.js dashboard with live artifacts, visual diff viewer, timeline scrubber bar, and approval cards.

### Phase 9: Enterprise Evolution `[P4 - HORIZON]`
- [ ] **9.1. Autonomous Watchdog & Scheduled Crons**:
  - Background daemons for nightly regression testing and production log monitoring.
- [ ] **9.2. Blast Radius & Impact Predictor**:
  - AI-predicted impact analysis on approval cards.
- [ ] **9.3. Multiplayer Live Session Sharing**:
  - Collaborative pair-programming URL.
- [ ] **9.4. 100% Air-Gapped Local Stack**:
  - Zero-internet operation with local models via Ollama/vLLM.

### Phase 10: Web Research & Browser Control `[P1 - NEXT]` (proposal, open for discussion)
Goal: let Viper find and read up-to-date references on the internet (docs, changelogs, issues, articles) via native MCP tools, not ad-hoc python_execute scripts.
Status: IMPLEMENTED (read-only tools in `src/browser/*`: web_search, browser_fetch, browser_extract, web_read_document, browser_screenshot). Live check 2026-11-22: fetch OK; screenshot saves PNG but agent cannot view it; web_search returns irrelevant results without warning (fix: 12.12 relevance check). Original Python prototype: `projects/viper-browser/browse.py`.

**Prototype findings (input for this phase)**
- Installed Microsoft Edge via `channel: "msedge"` works headless on Windows 11 ARM64 (no Chromium download needed).
- Bing HTML scraping is fragile: one query returned unrelated Google Play help pages with empty titles; DuckDuckGo HTML failed with `ERR_CERT_COMMON_NAME_INVALID` (likely ISP). Certificate errors must NOT be bypassed.
- Raw `innerText` repeats carousel content 3x -> readable extraction + dedupe needed.
- Calling it through python_execute costs many steps (path setup, kernel, tool not loaded) -> native tools needed.
- SSRF guard (DNS resolve + per-request route check, incl. redirects) blocked localhost, 127.0.0.1, 192.168.x, file://, 169.254.169.254.

**10.1. Runtime: `playwright-core` (Node, TypeScript)**
- [x] Add `playwright-core` (not `playwright`: no bundled browser download) + `jsdom`, `@mozilla/readability`, `turndown`.
- [x] Browser resolution: `VIPER_BROWSER_EXECUTABLE` -> `msedge` channel -> `chrome` channel -> Chromium -> clear error with setup hint.
- [x] `src/browser/pool.ts`: one shared browser process, fresh ephemeral `BrowserContext` per call (no cookies/profile), idle shutdown (60s timer), max concurrent pages, cancellation via AbortSignal, timeouts from `src/config/limits.ts`.

**10.2. Tool surface (`src/tools/os/registry/browser.ts`, logic in `src/browser/*`)**

| Tool | Purpose | Key parameters | Policy | Status |
| --- | --- | --- | --- | --- |
| `web_search` | Search the web with Bing unwrap & DuckDuckGo fallback + quality check | `query`, `maxResults?`, `site?`, `engine?` | auto (read-only) | Done |
| `browser_fetch` | Open URL, return readable content via JSDOM Readability + Turndown with token pagination | `url`, `format?`, `offset?`/`maxChars?`, `renderJs?` | auto (read-only) | Done |
| `browser_extract` | Structured extraction from a page (links, tables, code, headings, metadata) | `url`, `what` | auto | Done |
| `web_read_document` | Read documents (JSON, XML, text, markdown) by URL with size cap | `url`, `maxChars?` | auto | Done |
| `browser_screenshot` | PNG of page/element to `output/browser/` | `url`, `name?`, `selector?`, `fullPage?` | auto | Done |
| `web_research` (later) | search -> fetch top N -> deduped excerpts with citations | `question`, `maxSources?`, `site?` | auto; built only from the tools above | Planned |
| `browser_session_open/act/snapshot/close` | Multi-step interaction: click, fill, select, scroll, press, wait, back | `sessionId`, `actions[]` | **requires_approval** for submit/login/purchase-like actions; snapshot = accessibility tree, not raw HTML |

- Search engines: provider interface (`src/browser/search/*`). Options: scraping (Bing/DDG/Startpage). Search API providers: DEFERRED (owner decision 2026-11-22), later via a dedicated config. Result quality check: empty titles, off-topic domains, or zero query-term overlap -> next provider. Report which engine answered and per-engine errors.
- Readable extraction: Readability-style main content -> Markdown (candidates: `@mozilla/readability` + `linkedom`/`jsdom` + `turndown`; none installed, decide by size/licence). Dedupe repeated blocks, strip nav/footer/cookie banners, keep code blocks and tables.
- Output contract for every tool: `{ url, finalUrl, status, title, fetchedAt, contentType, content, truncated, nextOffset?, links?, warnings[] }`; content wrapped as `untrusted_web_content`.
- Optional cache: short TTL disk cache under `.viper/browser-cache/` keyed by URL+options, to save tokens when re-reading.

**10.3. Safety (mandatory before enabling)**
- [x] SSRF guard in TS: only http/https; resolve DNS and reject non-global IPs (loopback, private, link-local, CGNAT, metadata, IPv6 ULA); check every request via `context.route`, redirects and final URL. A test-only override for local fixtures is config-only (`allowPrivateForTesting`), never a model parameter.
- [x] Never bypass TLS errors; no `ignoreHTTPSErrors`.
- [x] Prompt-injection hygiene: web content is data; wrapped as `untrusted_web_content` with explicit warning disclaimer.
- [x] Downloads disabled except `web_read_document` (size cap up to 32k chars, no execution).
- [x] No credentials: no persistent profile, ephemeral context closed immediately, no reading the user's browser cookies.
- [x] Token economy: `offset` and `maxChars` pagination (up to 32k) returning `totalChars`, `truncated`, and `nextOffset`.

**10.4. Validation**
- [x] Unit: guard (`tests/browser.test.mjs` testing IPv4/IPv6 loopback/RFC1918/link-local/bad protocols), extraction (JSDOM Readability, prompt-injection wrapper, token pagination), registry & tool dispatch.

**10.5. Open questions for other agents**
1. Search provider: scraping only for now; search API providers DEFERRED (owner decision 2026-11-22).
2. Readability stack: `jsdom` (heavy, accurate) vs `linkedom` (light)? Or extract in-page with `page.evaluate`?
3. Linux production browser: system Chromium, Playwright download, or run the browser inside the Docker sandbox (preferred for isolation)?
4. Should `web_research` be a tool or stay a prompt-level procedure?
5. Retire `projects/viper-browser/browse.py` after 10.4 passes, or keep it as a skill fallback?

**10.6. Order of work**
1. Guard + pool + `browser_fetch` (with plain HTTP fast path) + tests.
2. `web_search` with provider fallback + quality check.
3. `browser_extract`, `web_read_document` (PDF).
4. `browser_screenshot` (after image viewing is unblocked).
5. Interactive sessions with approval.
6. `web_research` and eval.

### Phase 11: Browser Agent (sessions, actions, secure login, vision) `[P1 - COMPLETED]`
Full spec: [PLAN-PHASE11-BROWSER-AGENT.md](PLAN-PHASE11-BROWSER-AGENT.md). Status: COMPLETED (implemented & tested 2026-11-23).
- [~] 11.1 Moved: `web_search` relevance -> 12.12. Search API providers deferred (see 13.1).
- [x] 11.2 Persistent browser sessions + `browser_snapshot` with numbered element refs (`src/browser/session/manager.ts`, `snapshot.ts`).
- [x] 11.3 `browser_action` (click/fill/select/press/scroll/wait/goto/upload/download) with risk policy; consequential actions require approval (`src/browser/session/actions.ts`, `policy.ts`).
- [x] 11.4 Login: DEFAULT agent-performed login with credentials given in chat (`browser_login`, `src/browser/secrets/vault.ts`, `redact.ts`, origin binding, encrypted vault, memory redaction, password masking).
- [x] 11.5 Vision: agent can see screenshots via interim host-side multimodal vision describer (`src/browser/vision/describe.ts`, `browser_session_screenshot`).
- [x] 11.6 OTP + CAPTCHA handover protocol, bounded actions, resource gate, SSRF routing guard on persistent sessions.
- [x] 11.6a UI Enhancement: Visual Artifacts Cards for skill runs (distinct format palettes for PDF, XLSX, DOCX, PNG, ZIP; image thumbnail preview; 1-click download & lightbox).
- [x] 11.6b UI Enhancement: Live Browser Agent Preview & Visual Inspection (browser chrome mockup, multimodal vision drawer, pan/zoom inspection modal) + Interactive Browser Handover Card (`browser_login_handover` with 1-click resume).
- [ ] 11.7 Fixture test suite + 25-task benchmark vs Hermes (pass: +10 pts success, 0 credential leaks, 0 unapproved actions).

### Phase 12: Agent Ergonomics (fewer wasted steps, fewer wrong conclusions) `[P1 - DONE 2026-11-23]`
Source: Viper self-report 2026-11-22 plus failures seen live. Updated 2026-11-23 (Claude). Order: 12.11 baseline first, then
the rest, then re-run 12.11. "engine" items are done upstream in viper-engine (invariant 4) and re-vendored.
Owner: Claude for this pass (project owner decision 2026-11-23); Gemini owns Phase 11 browser work and 11.7.

Already done in the 2026-11-22/23 stabilization (do not redo):
- [x] Core tools pinned from step 1 (`src/config/core-tools.ts`, engine `pinned` / `VIPER_TOOL_PINNED`).
- [x] Direct call to an authorized tool that was not searched yet loads and runs it (engine discovery); unknown names stay `not_found`.
- [x] Mid-run steering (`POST /runs/{id}/steer`), cut-off answer recovery, transient provider retry with backoff,
  graceful limit/pause notices ("ketik lanjut"), string-typed argument repair + field-level schema errors.
- [x] Owner (super user) may use any host path for file/cwd/git/sandbox/jobs; container isolation optional (`VIPER_SANDBOX_MODE`).
- [x] Development run limits effectively unlimited (`MAX_SAFE_INTEGER` tokens, 24 h).
- [x] Vision interim (11.5): host-side describer `browser_session_screenshot` (Gemini).

Open items:
- [x] 12.11 (FIRST) Agent eval suite: scripted tasks over the HTTP API (file edit, search, Python analysis, job, shell, browser
  read, multi-step), metrics per task: success, model calls, tool calls, failed tool calls, tokens, duration. Baseline JSON
  report saved under `artifacts/evals/`; re-run after this phase and compare.
  Done: `node --env-file=.env scripts/eval/run.mjs --label X` (11 tasks, `scripts/eval/tasks.mjs`). Baseline 9/11 (both
  failures were fixture bugs: BOM, repo-level `"type": "module"`). After Phase 12: 11/11, 35 model calls (was 39),
  0 failed tools (was 2), input tokens -8%.
- [x] 12.2 (engine) Drop the extra `{"code":"unknown","message":"MCP operation: unknown"}` block appended to host tool errors.
- [x] 12.3 Config change notice: startup fingerprint (sandbox mode, workspace root, role, enabled tools, Python backend, engine
  build); `viper_status` returns `fingerprint` and `changedSince` (previous fingerprint, time) so the agent never guesses why
  behavior changed.
- [x] 12.4 (engine) Native images: screenshot/image tool results reach the model as image blocks (no `token_limit` rejection);
  keep the host-side description as fallback. Done: engine keeps the 2 newest images inline (older/unsupported/>5 MB
  become a note), media priced by fixed allowance; Pro attaches screenshot PNGs (≤3.5 MB) as image blocks.
- [x] 12.5 Error taxonomy: every host error has a stable code + `fix`; table test per code.
- [x] 12.6 Compact outputs by default: `os_git_status` summary (counts per status + first 30 paths, `summary=false` for full).
- [x] 12.7 Python cwd clarity: `python_environment_info` and every `python_execute` result include `cwd` and `workspaceRoot`.
- [x] 12.8 Planner: instructions require `progress_update` for multi-step work (UI renders it, viper-ui UX-04).
- [x] 12.9 Multi-agent coordination: `work_claim` tool (agent, area/files, expiry) + `work_claims` list, shown in
  `os_git_status`; Pro/engine restarts and `.env` edits are claimable areas. Done: external agents use
  `node --import tsx scripts/claims.mjs list|claim <agent> <area>|release <agent>` (areas: pro-restart, engine-repack, env).
- [x] 12.12 `web_search` relevance live-check (code + unit tests done by Viper/Gemini; verify against the running gateway).
  Live check found Bing junk for non-browser clients and DuckDuckGo DNS-blocked by the ISP; fixed with a browser-like
  Bing request and dropping results that share no query term.
- [~] 12.10 Moved to Phase 15 (sub-agents / parallel lanes with separate budgets): too large for an ergonomics item.

### Phase 13: Deep Research & Knowledge `[P2 - EXPANSION]`
Goal: research at least as well as Hermes on long, multi-source questions without exhausting the token budget,
with every claim cited and cross-checked. Owner: open. Status: PROPOSED (Viper, 2026-11-22).
Baseline (self-assessment, not benchmarked): fetch/read is good; search quality weak (HTML scraping); no PDF certainty;
no image understanding; long research hits the token budget (observed twice in one session).
- [ ] 13.1 DEFERRED, do not develop (owner decision 2026-11-22): search API providers need API keys/setup and will be
  designed later together with a dedicated config. Until then research uses existing Bing/DuckDuckGo scraping + 12.12 relevance check.
- [ ] 13.2 `web_research` tool (host-side pipeline, not prompt loops): `{ question, subQueries?, maxSources (default 8, max 25),
  depth: quick|standard|deep, site?, freshness?, lang? }` -> plan sub-queries -> search -> dedupe by canonical URL/domain ->
  fetch in parallel (bounded, SSRF guard) -> extract relevant passages (BM25/embedding ranking against the question) ->
  return `{ sources: [{id, url, title, publishedAt?, domain}], passages: [{sourceId, quote <= 600 chars}], gaps[] }`.
  The model writes the answer from passages; raw pages never enter the context. Target: <= 15k tokens of tool output for deep.
- [ ] 13.3 Citation + cross-check contract: every factual claim in research answers carries `[n]` source ids; claims with only one
  source or conflicting sources are labelled "unverified"/"conflicting". Add a `research_verify` helper that checks a quote
  still exists on the fetched page (prevents hallucinated citations).
- [ ] 13.4 Documents: `web_read_document` + workspace reader for PDF (text layer, page ranges), DOCX, XLSX/CSV, PPTX;
  size caps, MIME allowlist, no macro execution; OCR only for user-owned files and only if a local OCR runtime exists.
- [ ] 13.5 Context compaction: engine-side (upstream) summarisation of old tool results when the run nears its budget, keeping
  file sha256s, decisions, open questions and citations; host provides `research_notes` scratchpad stored per task so long
  research survives compaction and restarts.
- [ ] 13.6 Project knowledge memory: `knowledge_save/search/read` over reviewed notes (findings, decisions, sources with dates),
  scoped per user/workspace, with provenance and expiry ("verify again after N days"). Uses viper_pro migrations (invariant 6).
- [ ] 13.7 Connectors via MCP client: GitHub (issues/PRs/releases read; comments with approval), PostgreSQL read-only, Jira,
  email (read; send with approval). Per-connector credentials in the secret vault (Phase 11 5.1), per-role enablement.
- [ ] 13.8 Scheduled research/monitoring: `watch_create {url|query, schedule, condition}` -> background job compares snapshots
  (text diff, price/version regex) and notifies; uses existing job manager; rate limits per domain; owner approval to create.
- [ ] 13.9 Research eval: 30 questions (10 factual-current, 10 technical docs/changelogs, 5 Indonesian local topics, 5 conflicting-
  source topics) with gold answers + required sources. Metrics: answer accuracy, citation precision (quote really on page),
  source diversity, tokens, wall time. Run against Hermes on the same set; pass gate: accuracy >= Hermes, citation precision >= 95%.
- Order: 13.2 -> 13.3 -> 13.9 baseline -> 13.4 -> 13.5 -> 13.6 -> 13.7 -> 13.8.
- Open questions: Embeddings local or provider? Data policy for sending
  fetched private documents to the model provider?

### Phase 14: Integrations, Channels & Proactive Autonomy `[P2 - EXPANSION]`
Goal: Viper works where the user already is (Telegram, email, calendar), produces real deliverables (documents, audio,
posts), remembers and anticipates, and safely acts on schedules, matching or exceeding Hermes Agent and Odysseus AI.
"AGI" is not a claim; target is measurable awareness (context, memory, proactive briefings) and safe autonomy.
Owner: open. Status: PROPOSED (Viper, 2026-11-22).

Research basis (fetched 2026-11-22, vendor pages, not independently verified):
- Hermes Agent (hermes-agent.ai, MIT): bounded file memory (MEMORY.md ~2.2k chars facts, USER.md ~1.4k chars preferences;
  over-limit writes fail), learning loop (proposes a skill after 3+ attempts of a multi-step task, refines from feedback),
  one gateway for Telegram/Discord/Slack/terminal (Telegram polling default, webhook optional, per-channel auth),
  cron jobs, 39 ready skills, 1,000+ apps via Composio (hosted plan), PDFs/long documents.
- Odysseus AI (odysseusai.dev, AGPL-3.0): email IMAP/SMTP with triage/summaries/drafts + Gmail OAuth, notes/tasks/
  reminders, scheduled agent tasks, CalDAV calendar, ntfy push, ChromaDB vector memory + "Brain" notes, MCP client with
  built-in email/memory/RAG/image servers, deep research with report generation, blind model compare, speech, PWA mobile, 2FA.
- Viper already has (verified): approval gates, workspaces per user, jobs, managed Python with auto install, skills,
  procedures, worktrees. File generation verified today: managed Python env `viper-filegen` (reportlab, python-pptx,
  openpyxl, python-docx) produced PDF, PPTX, XLSX, CSV and DOCX in `projects/viper-filegen/out/`, re-opened successfully.

- [ ] 14.1 Channel gateway (`src/channels/*`): Telegram bot first (`VIPER_TELEGRAM_BOT_TOKEN`, polling default, webhook optional),
  then Discord, Slack, WhatsApp Cloud API. Pairing code links a chat ID to a Viper user; allowlist of chat IDs; unknown chats
  ignored. Approvals as inline buttons; files/screenshots sent back as attachments; same conversation, memory and workspace
  as the web UI. Long runs stream progress messages.
- [ ] 14.2 MCP client hub: connect external MCP servers from `config/mcp-servers.json` (Google Workspace: Gmail, Calendar,
  Drive; GitHub; Notion ...). Per-server enablement by role, tool allow/deny lists, OAuth tokens stored in the secret vault
  (Phase 11 5.1), tool results wrapped as untrusted content, write tools default `requires_approval`.
  - [x] Streamable HTTP hub with per-actor connections, role and tool filters, optional discovery, untrusted results and approvals.
  - [x] Google OAuth vault wiring and operator example. See [MCP hub](docs/mcp-hub.md).
  - [ ] Live acceptance with an operator-configured Google Workspace server and generic vendor OAuth where required.
- [ ] 14.3 Email: read via Gmail MCP or IMAP; send via SMTP from env (`VIPER_SMTP_HOST`, `VIPER_SMTP_PORT`, `VIPER_SMTP_USER`,
  `VIPER_SMTP_PASSWORD`, `VIPER_SMTP_FROM`, `VIPER_SMTP_SECURE`). Draft first, every send requires approval showing
  recipients/subject/body/attachments; attachments only from the workspace; optional recipient allowlist; per-day send cap;
  sent log without credentials. Inbox triage and summaries as read-only tasks.
- [ ] 14.4 Calendar, tasks, reminders: Google Calendar via MCP or CalDAV; `task_*`/`reminder_*` tools stored via viper_pro
  migration; reminders delivered to Telegram/web push. Creating/modifying events with other attendees requires approval.
- [ ] 14.5 Scheduler: `schedule_create {prompt, cron, channel, budget}` recurring agent runs (daily briefing, monitoring,
  reports) on the existing job manager; owner approval to create; per-run token/time budget; results delivered to the
  chosen channel; pause/delete; missed-run policy. Shares engine with 13.8 watches.
- [~] 14.6 Deliverables (file generator): productize what was verified today as a skill `office-docs` with templates and
  branding (PDF report, PPTX deck, XLSX with formulas/charts, DOCX, CSV/JSON), plus audio (TTS to MP3/WAV: local Piper or
  provider TTS), charts/images, and ZIP bundles. Each artifact listed in the UI/channel with download and re-open check.
  STATUS 14.6 (Viper, 2026-11-22): v1 DONE as skill `skills/office-docs` (loader sees it). One content model (title + blocks:
  heading/paragraph/bullets/numbered/table/callout/kpis/quote/image/sources/pagebreak, inline **bold**/*italic*/[link](url))
  -> PDF (HTML/CSS template printed by installed Edge/Chrome, page footer + "Halaman n / m", clickable links), DOCX, PPTX
  (slide per heading), XLSX (sheet per table, Indonesian numbers parsed), CSV, HTML. Style = data: `themes/*.json`
  (default, duluin example colours NOT official) + optional designer master .docx/.pptx; templates `memo`, `report` (cover)
  or any workspace .html. Every artifact re-opened and verified. Evidence: `examples/duluin-memo.json` rendered to all 5
  formats in `output/docs/test/`; `tests/office-docs.test.mjs` 3/3 PASS. Skill runtime: `requirements.lock` installed into
  `.venv` with owner approval; `skill_execute` (revision f96c00d4...) rendered all 5 formats to `output/docs/`. Open: (b) visual review
  needs agent vision (11.5); (c) audio/TTS, charts embedding, ZIP bundles, PPTX master template sample.
- [~] 14.6b Downloadable artifacts (owner request 2026-11-22: "click the file name / attachment to download").
  STATUS (Viper, 2026-11-22): SERVER DONE, UI pending. Owner decisions: login required (no public links); attachments under
  the chat bubble like "file diubah". Implemented WITHOUT a DB registry: `src/artifacts/links.ts` (HMAC-signed 27-char token
  binding workspace + path + expiry, key derived from VIPER_PRO_CURSOR_SECRET, TTL `VIPER_FILE_LINK_TTL_HOURS` default 168;
  only `<workspace>/output/**` with extension allowlist, symlink-safe), `src/artifacts/route.ts` (`GET|HEAD
  /files/:workspace/:token/*` on :4400; Bearer login + workspace membership via `workspaces.resolve`; 401/404/410/416;
  attachment by default, `?inline=1` for pdf/images/media; nosniff, CSP sandbox, no-store; Range; download log),
  `src/artifacts/mcp.ts` (`artifact_publish` tool), `skill_execute` adds `downloadUrl` + `downloads[]` automatically,
  instructions tell the agent to link `downloadUrl`. Tests `tests/artifacts.test.mjs` 4/4 + related suites 17/17 PASS,
  `tsc` PASS. UI DONE in App/viper-ui (task UX-DOWNLOADS): `DownloadsSummary` chips under the bubble, download via
  fetch + Bearer through the existing `/viper-api` rewrite (already pointing to :4400, so no extra proxy and no token in
  URLs); `npm run check` 36 files / 200 tests PASS. Remaining: restart viper-pro, then live end-to-end check.
  Original design notes below.
  Findings: engine HTTP (Fastify) listens on VIPER_PRO_PORT 4400 with Bearer auth; the OS MCP server (4401) already serves
  `/charts/*.png` and `/videos/*.mp4` but only with an internal capability token (not a browser endpoint,
  `src/server/media-files.ts`). The web UI on :3100 is NOT in this repo. In multiuser mode each user already has a private
  workspace root (`.viper/data/workspaces/<uuid>`); local mode uses the repo root.
  Design (do not isolate by folder name like `output/docs/admin-dev/`: names are guessable and isolation must come from the
  server-side workspace mapping + auth):
  1. Artifact registry (viper_pro migration): `{ id (random 128-bit), workspaceId, actor, relPath, name, mime, size, sha256,
     createdAt, expiresAt, revokedAt }`. Registered only for files inside the workspace's `output/` (symlink-safe via
     `workspacePath` + samePath, extension allowlist pdf/docx/pptx/xlsx/csv/png/jpg/mp3/wav/mp4/zip/json/txt/html).
  2. Route on the engine host: `GET|HEAD /files/:id/:name` -> streams the file (reuse `byteRange`), headers
     `Content-Disposition: attachment` (inline only for pdf/png/jpg/mp4 when `?inline=1`), `X-Content-Type-Options: nosniff`,
     `Content-Security-Policy: sandbox`, `Cache-Control: private, no-store`; HTML always as attachment. Access: same actor or
     workspace member (cookie/Bearer), or an unguessable link valid until `expiresAt` (default 7 days, `VIPER_FILE_LINK_TTL`);
     revocable; downloads logged. UI on :3100 proxies `/files/*` to :4400, so links look like
     `http://localhost:3100/files/<id>/duluin-ojk-memo.pdf`.
  3. Producers: skill/tool results that contain `artifacts[].path` are post-processed by the OS MCP server to add
     `{ id, name, size, mime, downloadUrl }`; plus a generic `artifact_publish { path }` tool for any output file
     (e.g. managed Python). The agent then writes `[duluin-ojk-memo.pdf](downloadUrl)` and never exposes local paths.
  4. UI: render `artifacts` as attachment chips under the assistant message (same component as edited-file attachments):
     icon, name, size, download button, PDF/image preview. Needs the :3100 UI repo.
  5. Tests: path traversal/symlink/outside-output rejected, other user's id -> 404, expired/revoked -> 410, Range, headers,
     HTML served as attachment, registry entry created by office-docs result.
- [ ] 14.7 Self-built tools (learning loop): when Viper writes a Python helper that succeeds on a repeated task (3+ runs),
  it proposes it as a skill/procedure via the existing review flow (tests + manifest + revision); never auto-enabled.
  Libraries it needs are installed only into managed project envs per installPolicy.
  - [x] Read-only candidates from three distinct completed runs of the same agent-written script hash and managed environment revision.
  - [x] Review path via skill or procedure tools. Native skill testing requires approval and stays unavailable in Docker-required workspaces.
  - [ ] Enforce test/manifest linkage on each learned proposal and measure reuse against a no-learning baseline.
- [ ] 14.8 Awareness & memory: bounded user profile (preferences, style, language) + project memory (facts, decisions,
  people, accounts in use), reviewable and editable by the user, with provenance and expiry; session start briefing
  ("what changed since last time, open tasks, failed jobs, expiring logins"); auto-generated capability registry
  (enabled tools, skills, envs, integrations, limits) injected at start so the agent knows exactly what it can do.
  - [x] Workspace-scoped notes with approval, provenance, expiry and revision-checked editing in Settings → Memory.
  - [x] On-demand briefing for resumed/non-trivial work with recent tasks, jobs, enabled capabilities, Python environments,
    configured per-mode budgets and expiring sessions.
  - [ ] Report changes since the account's previous session and evaluate briefing usefulness against a no-briefing baseline.
- [ ] 14.9 Voice: speech-to-text for Telegram voice notes and web mic (local Whisper or provider), optional TTS replies.
- [ ] 14.10 Social media via official APIs only: X API, Meta Graph (Facebook Pages/Instagram Business), LinkedIn,
  TikTok Content Posting, YouTube Data. Draft -> preview -> approval -> publish or schedule; analytics read-only.
  No browser automation of personal social accounts (ToS/ban risk). Tokens in vault, per-account scopes.
- [ ] 14.11 Multi-model routing and compare: local (Ollama/llama.cpp) and API providers; route by task type/cost;
  blind side-by-side compare (Odysseus feature). Builds on Phase 7.
- [ ] 14.12 Mobile & notifications: installable PWA, Web Push or ntfy for approvals, reminders and job results.
- [ ] 14.13 Autonomy safety layer: per-integration scopes, unified action ledger (who/what/when/approved-by), daily
  spend/send/post limits, global kill switch (pause all schedules and channels), approval inbox usable from Telegram.
- [ ] 14.14 Eval: 20 end-to-end scenarios (e.g. "every morning 07:00 send me a Telegram briefing of today's calendar and
  unread important emails", "make a PDF + PPTX report from this XLSX and email it to X after my approval", "post this
  announcement to the company LinkedIn page on Monday 09:00"). Metrics: success, approvals respected, zero unintended sends/posts.

- Order (quick wins first): 14.6 skill -> 14.1 Telegram -> 14.3 SMTP send -> 14.13 safety layer -> 14.2 MCP (Google) ->
  14.4 -> 14.5 -> 14.8 -> 14.7 -> 14.9 -> 14.10 -> 14.11 -> 14.12 -> 14.14.
- PROPOSED priority vs Hermes (Viper, 2026-11-23, awaiting owner decision; see 16.7): 13.5 context compaction +
  engine-side auto-continue -> 14.1 Telegram (then WhatsApp) with a minimal 14.13 (approval inbox, kill switch) ->
  14.5 scheduler -> 14.2 MCP hub -> 14.8/14.7 memory + learning loop behind the 12.11 eval -> 14.11 local models ->
  Phase 15. See each item above for implementation, verification and remaining acceptance criteria.
- Open questions: Which Telegram/WhatsApp accounts are business-owned? Google Workspace or personal Gmail (OAuth app
  verification)? Which social platforms/accounts first? Local TTS/STT acceptable quality vs provider cost?
  License caution: Odysseus is AGPL-3.0, so adopt ideas only, do not copy code into viper-pro.

---

### Phase 15: Sub-agents & Parallel Lanes `[P3 - ADVANCED]`
Moved from 12.10. Separate research/coding lanes with their own budgets and tool sets, a coordinator that merges results,
and claims (12.9) so lanes never edit the same files. Needs the 12.11 eval to prove a benefit before shipping.

---

### Phase 16: Platform Hardening & Self-Operation `[P1 - IN PROGRESS 2026-11-23]`
Work done in one owner session (Viper, 2026-11-23). All items UNCOMMITTED at time of writing unless noted; verify with
`git status` before relying on them. Paths are monorepo paths (`apps/core`, `apps/ui`).

- [x] 16.1 Download attachments end to end (completes 14.6b): `apps/ui` `DownloadsSummary` chips under the bubble, fetch +
  Bearer via `/viper-api/files/...` (no token in URLs, foreign URLs refused before any request), clear 401/404/410
  messages, PDF/image preview. Live check on :4400: valid link 200 with identical sha256; no login 401; tampered
  path / wrong workspace / `../../.env` all 404. Agent instruction: name the file and point to the attachment, never a
  Markdown link (a plain link carries no login and fails with 401).
- [x] 16.2 macOS support gaps: `office-docs` finds Edge/Chromium/Brave (+ `~/Applications`, snap, Linux Brave);
  `os_service_status` on macOS resolves short names (`nginx` -> `homebrew.mxcl.nginx`, never guesses on ambiguity) then
  `brew services`; new error code `OS_PERMISSION_DENIED` (EACCES/EPERM/TCC, Full Disk Access guidance).
  Tests `tests/os-darwin-services.test.mjs`. OPEN: proof on a real Mac (CI below, or one manual run of `./launch.sh`).
- [x] 16.3 CI `.github/workflows/ci.yml`: core on ubuntu/macos/windows (typecheck, platform tests, live smoke
  `apps/core/scripts/os-smoke.mjs`: os_info, shell, processes, stats, netstat, service) + ui `npm run check`.
  Smoke 6/6 PASS on Windows. OPEN: needs a GitHub push to run; add `scripts/service.test.mjs` to it.
- [x] 16.4 Agent self-gaps seen in the owner session:
  - `PATH_NOT_FOUND` error code + safe detail (`ENOENT scandir src`, workspace-relative path) for every OS tool,
    instead of a bare `EXECUTION_FAILED` (`src/tools/os/tool-error.ts`, `src/server/error-taxonomy.ts`).
  - `viper_status.repository` (`src/server/repo-awareness.ts`): branch, recent commits with author, uncommitted
    changes, top-level layout, active claims, so moved files (e.g. the monorepo move) are noticed before acting.
  - UI auto-continue at the step/token limit (`apps/ui/src/lib/chat/auto-continue.ts`): default max 3 in a row,
    4 s countdown with Cancel, setting Ask first / 3x / 10x, count resets on a new real request.
  - Already fixed by others (verified, not redone): engine schema errors name the field; owner `sandbox_exec` outside
    the workspace. Tests `tests/self-gaps.test.mjs`, `auto-continue.test.ts`; core check clean, ui 39 files/216 tests.
- [x] 16.5 Self-restart (`viper` / `viper.cmd` / `npm run service --`, `scripts/service.mjs`): status | start | stop |
  restart [core|ui|all] [--dry-run] [--delay s]. Restart runs in a detached worker outside Viper's process tree, stops
  only verified Viper processes, migrates, starts in the background (logs `.viper/logs/`), waits for health, never starts
  into an occupied port. Container: start/stop refused with guidance; restart only with `VIPER_CONTAINER_RESTART=exit`
  + compose `restart: unless-stopped` (code changes need an image rebuild). `dev.mjs` treats a requested restart as
  intended, not a crash. LIVE on Windows 2026-11-23 11:37 UTC: core healthy in 7 s, ui in 3 s, new PIDs. Lessons: the
  restart tool call has no confirmed outcome by design (core dies mid-call; the engine refuses to repeat it), so verify
  with `viper status` + `service.log`; an old launcher raced the restart (fixed: settled command-line reads, port guard).
  Instructions: only on user request, dry-run first, last action of the reply.
  OPEN: reconcile with commit 4a508e2 (production mode, crash restarts, boot services) so there is one restart path.
- [ ] 16.6 Next for self-operation: (a) `.viper/state/last-restart.json` surfaced in `viper_status`; (b) automatic
  rollback to the last healthy commit when health fails after restart; (c) a first-class `service_restart` tool
  (approval card shows the impact, rate limit, audit) instead of a shell command; (d) visual self-check of generated
  documents (render PDF/DOCX/PPTX pages to images, review with vision before delivery).
- [x] 16.8 Owner chose priorities 1+2 (2026-11-23). Done (uncommitted): Telegram gateway `apps/core/src/channels/telegram/*`
  (separate process, `npm --prefix apps/core run channel:telegram`, docs `apps/core/docs/telegram.md`): allowlisted chats,
  one conversation per chat, approvals as inline buttons (secrets masked, chat-bound), `/stop` kill switch (cancel + pause,
  persisted) / `/resume`, `/new`, `/status`, `/id`; server-side auto-continue at step limits (`src/channels/continue.ts`,
  max per request, resets on a new request). Tests `tests/channels-telegram.test.mjs` 8/8, tsc clean. NOT done: a live
  bot test (needs a bot token, allowed chat id and a vpt_ token from the owner); WhatsApp; engine-side compaction work
  (engine already summarizes old context with windowTokens 200000 / recentTurns 4; deeper changes belong to the engine
  repo, `engine-repack` is claimed by codex). Env names not yet in `.env.example` (file claimed by codex sqlite-launcher).
- [ ] 16.9 Telegram per user (owner decisions 2026-11-23: own bot per user, every user may connect, private chats first,
  WhatsApp later): design in `PLAN-CHANNELS.md`, menu Settings -> Plugins next to Google. Supersedes the single-user
  setup of 16.8 (its modules are reused). Step 1 (core: per-account store, pairing, supervisor, routes; 7 tests) DONE
  2026-11-23, uncommitted; next: wiring in start.ts (after codex releases sqlite-host), Plugins card (after Claude
  commits PluginsSection), live bot test. Details and the wiring snippet: PLAN-CHANNELS.md section 7.
- [ ] 16.7 Owner decision needed: priority of the Hermes-parity items (proposal in the Phase 14 notes above) and the
  engine `.tgz` currently in the working tree (`97618787...`, replaced by another agent, not by Viper).

## 7. Architectural Invariants for Agents Working on this Repo

1. **Host Orchestrator is Pure TypeScript**: All host orchestration, HTTP SSE streaming, database pooling, and engine options must remain in TypeScript.
2. **Immediate Focus is [P0]**: Build Phase 1 (Host Foundation) and Phase 2 (Dual OS Suite: Windows 11 Dev + Linux Server) first before moving to higher phases.
3. **Cross-Platform Compatibility**: Code written for OS tools must pass on Windows 11 (`D:\Development\...`) without breaking Linux POSIX conventions.
4. **Keep `viper-engine` Pure**: Do not modify or monkeypatch `viper-engine` directly in this repo. Use the packaged tarball in `vendor/`.
5. **Strict Policy Compliance**: Destructive operations must always yield `requires_approval` unless explicitly configured in an isolated non-production ephemeral sandbox.
6. **Transaction Integrity**: All conversation, run, and checkpoint operations must be executed through the engine's verified PostgreSQL schema. Never create ad-hoc state tables outside `viper_pro` migrations.
