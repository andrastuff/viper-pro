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

## 4. Competitive Matrix: Viper Pro vs. Hermes

| Dimension | Hermes Agent (Nous Research) | Viper Pro (`viper-engine` + Pro Host) |
| :--- | :--- | :--- |
| **Core Architecture** | Python monolithic script runtime. | **TypeScript Host Orchestrator** + Polyglot Sandboxes (best of both worlds). |
| **OS Awareness** | Hardcoded generic bash calls (often fails on Windows). | **Dual-Platform Native**: Auto-detects Linux server vs. Windows 11 local workstation. |
| **Skills Ecosystem** | Bespoke Python function bindings only. | **Universal Skill Engine**: Drop-in compatible with standard `SKILL.md` + scripts (Python, Bash, JS) from GitHub. |
| **Self-Evolution** | Static toolset; cannot create permanent capabilities. | **Autonomous Toolmaker**: Autonomously writes, verifies, and saves new `skills/` for permanent use in future runs. |
| **Persistence & Durability** | Ephemeral, in-memory or raw SQLite. Session dies if terminal/process restarts. | **Transactional PostgreSQL Checkpoints**: Runs can pause, wait for input, resume, and replay across server restarts. |
| **Session Control** | All-or-nothing (kill on mistake and restart from step 1). | **Time-Travel Debugger & Mid-Flight Whisper**: Rewind to step $N$, edit instructions, and steer live runs mid-flight. |
| **Execution Sandboxing** | Direct execution on host (`subprocess.run`), high risk of accidental damage or prompt injection. | **Containerized Sandbox Isolation**: Commands run inside isolated Docker workspaces with strict resource bounds. |
| **Safety & Governance** | Naive auto-execution or coarse yes/no terminal prompts. | **Fine-Grained Policy Engine**: High-risk operations (destructive edits, external calls) require explicit approval cards. |
| **Cost & Latency** | Static single model for all queries (wasteful). | **Cognitive Tiering Router**: Cheap/fast models for mechanical file/grep tasks; reasoning models for complex architecture. |
| **Error Recovery** | Blind retries or surrender on syntax/runtime traceback errors. | **Self-Healing Verification Loop**: Automatically executes dry-runs, intercepts tracebacks, and repairs code before reporting. |
| **Memory & Learning** | Stateless across sessions; repeats the same exploratory mistakes. | **Procedural Skill Bank**: Uses built-in `scoped_notes` & `memory_proposals` to distill successful playbooks for instant recall. |
| **Workspace Safety** | Direct mutations on working directories; no native rollback. | **Git Worktree Time-Travel**: Per-task isolated worktrees with visual diff review and 1-click instant rollback. |
| **Interface Surface** | Text-only CLI / terminal output. | **Dual Surface**: Rich Web Canvas (Interactive artifacts, live Plotly/Mermaid charts, terminal viewer) + Developer CLI. |
| **Concurrency & Workers** | Single-threaded Python event loop; hard to orchestrate parallel tasks. | **Asynchronous MCP Subagent Spawning** + Durable lease locking with fenced acquisition. |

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
- [ ] **3.1. Skill Directory Scanner (`src/skills/loader.ts`)**:
  - Scan `skills/*/SKILL.md`, parse YAML frontmatter (name, description, tags, schema).
- [ ] **3.2. Polyglot Script Runner (`src/skills/runner.ts`)**:
  - Dispatch skill execution to corresponding runner (Node.js for `.js/.ts`, Python runner for `.py`, Bash runner for `.sh`).
- [ ] **3.3. Open-Source Compatibility Test**:
  - Verify importing standard GitHub/Claude skills into `skills/`.

### Phase 4: Containerized Sandbox Isolation `[P1 - NEXT]`
- [ ] **4.1. Dockerized Sandbox Runner**:
  - Wrap `os_shell_exec` and script execution inside an isolated ephemeral Docker container with resource limits (RAM/CPU).
- [ ] **4.2. Workspace Mount**:
  - Mount persistent workspace volume (`/workspace`) inside container.

### Phase 5: Python Interactive Simulator Kernel `[P2 - EXPANSION]`
- [ ] **5.1. Python Simulator MCP Service**:
  - Pre-install core computational stack: `numpy`, `scipy`, `pandas`, `sympy`, `matplotlib`, `torch`.
- [ ] **5.2. Stateful Kernel Tools**:
  - `python_exec`, `python_simulate`, and visual chart return artifacts.
- [ ] **5.3. Self-Healing Closed Loop**:
  - Intercept traceback on error and auto-correct before reporting.

### Phase 6: Procedural Memory & Git Time-Travel Sandbox `[P2 - EXPANSION]`
- [ ] **6.1. Skill Bank Integration**:
  - Hook into `viper_engine.scoped_notes` and `viper_engine.memory_proposals` to store verified operational recipes.
- [ ] **6.2. Git Worktree Manager**:
  - Implement `git_worktree_create(branch)`, `git_worktree_diff()`, and `git_worktree_rollback()`.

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

---

## 7. Architectural Invariants for Agents Working on this Repo

1. **Host Orchestrator is Pure TypeScript**: All host orchestration, HTTP SSE streaming, database pooling, and engine options must remain in TypeScript.
2. **Immediate Focus is [P0]**: Build Phase 1 (Host Foundation) and Phase 2 (Dual OS Suite: Windows 11 Dev + Linux Server) first before moving to higher phases.
3. **Cross-Platform Compatibility**: Code written for OS tools must pass on Windows 11 (`D:\Development\...`) without breaking Linux POSIX conventions.
4. **Keep `viper-engine` Pure**: Do not modify or monkeypatch `viper-engine` directly in this repo. Use the packaged tarball in `vendor/`.
5. **Strict Policy Compliance**: Destructive operations must always yield `requires_approval` unless explicitly configured in an isolated non-production ephemeral sandbox.
6. **Transaction Integrity**: All conversation, run, and checkpoint operations must be executed through the engine's verified PostgreSQL schema. Never create ad-hoc state tables outside `viper_pro` migrations.
