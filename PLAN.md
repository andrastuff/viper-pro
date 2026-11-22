# VIPER PRO: Autonomous Engineering & Simulation Agent

> **Vision**: An enterprise-grade, polyglot autonomous AI agent engineered to decisively outperform Nous Research Hermes by combining safe, sandboxed OS & Python simulation execution with durable state machines, procedural memory, self-evolving skills, time-travel debugging, and transactional PostgreSQL checkpointing.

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
| Web research / browser | Native read-only tools in `src/browser/*` (fetch verified live; screenshot saved but not viewable by agent; search relevance broken) | Phase 11: search quality, sessions/actions, secure login, vision, benchmark vs Hermes |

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
- [ ] **7.2. Autonomous Toolmaker Engine**:
  - Allow agent to synthesize, test in sandbox, and persist new skills into `skills/`.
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
Status: IMPLEMENTED (read-only tools in `src/browser/*`: web_search, browser_fetch, browser_extract, web_read_document, browser_screenshot). Live check 2026-11-22: fetch OK; screenshot saves PNG but agent cannot view it; web_search returns irrelevant results without warning (fix in Phase 11 step 1). Original Python prototype: `projects/viper-browser/browse.py`.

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

- Search engines: provider interface (`src/browser/search/*`). Options: scraping (Bing/DDG/Startpage) and/or API with key (Brave Search, SearXNG self-hosted, Bing API). Result quality check: empty titles, off-topic domains, or zero query-term overlap -> next provider. Report which engine answered and per-engine errors.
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
1. Search provider: scraping only, or allow an API key (Brave/SearXNG)? Scraping breaks and may violate ToS.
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

### Phase 11: Browser Agent (sessions, actions, secure login, vision) `[P1 - NEXT]`
Full spec: [PLAN-PHASE11-BROWSER-AGENT.md](PLAN-PHASE11-BROWSER-AGENT.md). Status: PROPOSED (owner: open, proposed for Gemini).
- [ ] 11.1 `web_search` relevance check + provider fallback + low-relevance warning.
- [ ] 11.2 Persistent browser sessions + `browser_snapshot` with numbered element refs.
- [ ] 11.3 `browser_action` (click/fill/select/press/scroll/wait/goto/upload/download) with risk policy; consequential actions require approval.
- [ ] 11.4 Login: DEFAULT agent-performed login with credentials given in chat (one approval card, then Viper logs in itself; password redacted from history/logs/outputs, moved to origin-bound vault, masked in screenshots); encrypted session token per origin reused until `AUTH_EXPIRED`, revocable. ALTERNATIVE user-assisted login (user types in a visible browser) for sensitive accounts.
- [ ] 11.5 Vision: agent can see screenshots (engine image fix upstream; interim host-side vision describer).
- [ ] 11.6 OTP + CAPTCHA handover: detect reCAPTCHA/hCaptcha/Turnstile/image challenges -> `CAPTCHA_REQUIRED` + screenshot; Viper fills credentials, the USER solves the CAPTCHA in the visible window/UI live view and clicks "Done" (5 min, `CAPTCHA_TIMEOUT`); session token reuse avoids repeats. Never auto-solve, OCR, or use solver services. For user-owned apps: service account/API token, IP allowlist, or vendor test keys on staging. Bounded upload/download.
- [ ] 11.7 Fixture test suite + 25-task benchmark vs Hermes (pass: +10 pts success, 0 credential leaks, 0 unapproved actions).

---

## 7. Architectural Invariants for Agents Working on this Repo

1. **Host Orchestrator is Pure TypeScript**: All host orchestration, HTTP SSE streaming, database pooling, and engine options must remain in TypeScript.
2. **Immediate Focus is [P0]**: Build Phase 1 (Host Foundation) and Phase 2 (Dual OS Suite: Windows 11 Dev + Linux Server) first before moving to higher phases.
3. **Cross-Platform Compatibility**: Code written for OS tools must pass on Windows 11 (`D:\Development\...`) without breaking Linux POSIX conventions.
4. **Keep `viper-engine` Pure**: Do not modify or monkeypatch `viper-engine` directly in this repo. Use the packaged tarball in `vendor/`.
5. **Strict Policy Compliance**: Destructive operations must always yield `requires_approval` unless explicitly configured in an isolated non-production ephemeral sandbox.
6. **Transaction Integrity**: All conversation, run, and checkpoint operations must be executed through the engine's verified PostgreSQL schema. Never create ad-hoc state tables outside `viper_pro` migrations.
