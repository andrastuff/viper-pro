# VIPER PRO: Autonomous Engineering & Simulation Agent

> **Vision**: An enterprise-grade, polyglot autonomous AI agent engineered to decisively outperform Nous Research Hermes by combining safe, sandboxed OS & Python simulation execution with durable state machines, procedural memory, self-evolving skills, time-travel debugging, and transactional PostgreSQL checkpointing.

---

## 1. Executive Summary

`viper-pro` is a dedicated, self-contained host environment built on top of `@devduluin/viper-engine`. While `viper-host` is tailored for multi-user SaaS Copilot workloads (read-only queries, HRIS, page reading), **Viper Pro** is engineered for unrestricted yet secure autonomous computing:
- **Core Host Language**: **100% TypeScript / Node.js** (preserving strict type-safety, async streaming SSE, connection pooling, and direct integration with `viper-engine`).
- **Immediate Focus [P0]**: **Comprehensive Linux-First OS Suite** with dynamic OS detection (Linux/Ubuntu vs Windows), full server terminal execution, filesystem manipulation, and system diagnostics.
- **Universal Skill Engine**: Native loader for open-source Agent Skills (`skills/<name>/SKILL.md` + scripts), fully compatible with Claude/Antigravity/GitHub skill ecosystems.
- **Polyglot Execution**: Sandboxed OS, Bash, Python kernel (NumPy, SciPy, PyTorch), and dynamic script execution.
- **Dedicated Persistence**: Isolated PostgreSQL database (`viper_pro_db`) with transactional checkpoints and event replay.
- **Dual Surface**: Pro Interactive Web Workspace (Next.js) + Developer Terminal CLI with real-time mid-flight steerability.

---

## 2. Priority Phasing Overview

To ensure rapid execution without distraction, features are categorized into explicit priority tiers:

| Priority Label | Focus Area | Scope & Goal |
| :--- | :--- | :--- |
| **`[P0 - IMMEDIATE]`** | **Host Foundation & Complete Linux OS Suite** | Standalone DB, Engine Host, OS Detection (Linux/Ubuntu vs Windows), Full Server Terminal & File Tools. |
| **`[P1 - NEXT]`** | **Universal Skill Engine & Sandboxing** | Open-source `skills/` loader, Docker containerized sandbox runner for isolated safety. |
| **`[P2 - EXPANSION]`**| **Python Simulator & Git Time-Travel** | Jupyter/IPython kernel (NumPy, PyTorch, Plotly), Git worktree isolated diffs & instant rollback. |
| **`[P3 - ADVANCED]`** | **Self-Evolution & Cost Routing** | Autonomous Toolmaker (agent writes skills), Time-Travel Scrubber, Cognitive Tiering (70-80% cost cut). |
| **`[P4 - HORIZON]`**  | **Enterprise Watchdogs & Collaboration**| Background cron daemons, Blast Radius Predictor, Multiplayer live session sharing, Air-Gapped Mode. |

---

## 3. Detailed Specification: [P0] Linux-First OS Suite

The initial milestone is turning Viper Pro into a world-class Server Operator and Linux Administrator.

```
src/tools/os/
├── index.ts              # Tool registrations and policy bindings
├── detector.ts           # OS Environment Fingerprinting (Linux vs Windows, Distro, Arch)
├── shell.ts              # Command execution (bash on Linux, powershell on Windows)
├── filesystem.ts         # High-precision chunked read, write, edit, grep, and directory tree
└── diagnostics.ts        # System stats (CPU, RAM, Disk df, Listening ports ss/netstat, systemd)
```

### 3.1. Dynamic OS Detection & Fingerprinting
Before executing any system task, Viper Pro fingerprints its host environment:
- **Platform**: `process.platform` (`linux` vs `win32` vs `darwin`).
- **Linux Distribution**: Parses `/etc/os-release` (detects Ubuntu, Debian, Alpine, RHEL/CentOS).
- **Architecture & Kernel**: `os.arch()`, `os.release()`.
- **Privilege & User**: Checks if running as `root` (UID 0) or unprivileged user (`whoami`).
- **Available Shells**: Prefers `/bin/bash` -> `/bin/sh` on Linux; `powershell.exe` -> `cmd.exe` on Windows.
- **Service Manager**: Detects `systemd` availability vs container init.

### 3.2. Complete OS Tool Matrix

| Tool Name | Parameters | Purpose | Default Safety Policy |
| :--- | :--- | :--- | :--- |
| `os_info` | *None* | Returns complete OS fingerprint, distro, kernel, user, and available shells. | `execute` (Auto) |
| `os_shell_exec` | `command`, `cwd?`, `timeoutMs?`, `background?` | Executes shell command with streaming output, exit codes, and timeout guards. | `requires_approval` (Mutating/Dangerous) |
| `os_file_read` | `path`, `startLine?`, `endLine?` | Reads entire file or specific line ranges (prevents context bloat). | `execute` (Auto) |
| `os_file_write` | `path`, `content`, `overwrite?` | Writes content to file atomically, creating parent folders if needed. | `requires_approval` |
| `os_file_edit` | `path`, `target`, `replacement` | Replaces exact matching character/line block in a file (diff-safe). | `requires_approval` |
| `os_directory_list` | `path`, `recursive?`, `maxDepth?` | Lists directory contents with permissions, byte sizes, and timestamps. | `execute` (Auto) |
| `os_grep` | `pattern`, `path`, `recursive?`, `filePattern?` | Fast regex and string search across files and directories. | `execute` (Auto) |
| `os_system_stats` | *None* | Returns CPU utilization, memory usage (free/total), and disk mounts (`df -h`). | `execute` (Auto) |
| `os_net_stat` | `filter?` (`listening`, `all`) | Checks listening network sockets (`ss -tuln` / `netstat`), open ports, and routing. | `execute` (Auto) |
| `os_service_status` | `serviceName` | Inspects systemd/service status (e.g., `nginx`, `postgresql`, `docker`). | `execute` (Auto) |

---

## 4. Competitive Matrix: Viper Pro vs. Hermes

| Dimension | Hermes Agent (Nous Research) | Viper Pro (`viper-engine` + Pro Host) |
| :--- | :--- | :--- |
| **Core Architecture** | Python monolithic script runtime. | **TypeScript Host Orchestrator** + Polyglot Sandboxes (best of both worlds). |
| **OS Awareness** | Hardcoded generic bash calls. | **Dynamic OS Detection**: Distro-aware (Ubuntu/Debian/Alpine) + fallback to Windows. |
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
        OS_SUITE["[P0] Linux-First OS Suite\n(OS Detector + Shell + Filesystem + Diagnostics)"]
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

    subgraph Sandboxes ["Tool & Skill Execution Sandboxes (MCP / Container)"]
        OS_BOX["[P0] OS & Linux Terminal Runner\n(Native Server / Docker Linux)"]
        SKILLS_DIR["Universal Skills Directory\n(Python / Bash / JS scripts)"]
        PY_BOX["Python Simulator Kernel\n(IPython / Jupyter MCP)"]
        BROWSER["Web Browser Agent\n(Puppeteer / Playwright MCP)"]
        GIT_MGR["Git Worktree Sandbox Manager\n(Time-Travel & Diffs)"]
    end

    CLI -->|SSE / REST| API
    WEB -->|SSE / REST| API
    API --> Host
    Host --> OS_SUITE
    OS_SUITE --> OS_BOX
    Host --> ROUTER
    ROUTER --> Core
    Core --> DB
    Host --> Sandboxes
    Host --> LEARN
    LEARN --> STORE
    SCRUBBER --> STORE
    SKILL_ENG --> SKILLS_DIR
```

---

## 6. Actionable Roadmap & Prioritized Checklist

### Phase 1: Host Foundation & Dedicated Persistence `[P0 - IMMEDIATE]`
- [ ] **1.1. Project Initialization (TypeScript / ESM)**:
  - Setup `package.json` with ESM, TypeScript 5.8+, and link `"viper-engine": "file:vendor/viper-engine-0.1.0-xxxx.tgz"`.
  - Configure `tsconfig.json` for NodeNext module resolution.
- [ ] **1.2. Dedicated Database Setup**:
  - Create `compose.yaml` with standalone PostgreSQL 18 container (`viper-pro-postgres`) storing to `viper-pro-data`.
  - Set default database name to `VIPER_DB_NAME=viper_pro`.
- [ ] **1.3. Migration & Startup Runner**:
  - Implement `src/migrate.ts` calling `migrateDatabase` from `viper-engine`.
  - Implement `src/main.ts` with `startEngineHost` using `appId: "viper-pro"`.
- [ ] **1.4. Health & Verification**:
  - Implement `scripts/health-check.mjs` verifying DB connection and schema readiness.

### Phase 2: Complete Linux-First OS Suite `[P0 - IMMEDIATE]`
- [ ] **2.1. Dynamic OS Detection (`src/tools/os/detector.ts`)**:
  - Detect platform (`linux` vs `win32`), parse `/etc/os-release` (Ubuntu/Debian), detect CPU arch, user UID/GID (root status), and default shell.
- [ ] **2.2. Terminal & Command Runner (`src/tools/os/shell.ts`)**:
  - Implement `os_shell_exec`: spawn bash/sh (or powershell on win32), stream stdout/stderr, enforce timeout cancellation, capture exit code.
- [ ] **2.3. High-Precision Filesystem (`src/tools/os/filesystem.ts`)**:
  - Implement `os_file_read`, `os_file_write`, `os_file_edit` (target-replacement), `os_directory_list`, and `os_grep`.
- [ ] **2.4. Server Diagnostics (`src/tools/os/diagnostics.ts`)**:
  - Implement `os_system_stats` (CPU/RAM/df), `os_net_stat` (`ss -tuln`), and `os_service_status` (`systemctl is-active`).
- [ ] **2.5. Safety Policy Binding**:
  - Configure `policy.decide`: read-only tools run automatically; destructive tools require explicit user approval.

### Phase 3: Universal Skill Engine `[P1 - NEXT]`
- [ ] **3.1. Skill Directory Scanner (`src/skills/loader.ts`)**:
  - Scan `skills/*/SKILL.md`, parse YAML frontmatter (name, description, tags, schema).
- [ ] **3.2. Polyglot Script Runner (`src/skills/runner.ts`)**:
  - Dispatch skill execution to corresponding runner (Node.js for `.js/.ts`, Python runner for `.py`, Bash runner for `.sh`).
- [ ] **3.3. Open-Source Compatibility Test**:
  - Verify importing standard GitHub/Claude skills into `skills/`.

### Phase 4: Containerized Sandbox Isolation `[P1 - NEXT]`
- [ ] **4.1. Dockerized Sandbox Runner**:
  - Option to wrap `os_shell_exec` and script execution inside an isolated ephemeral Docker container with resource limits (RAM/CPU).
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
2. **Immediate Focus is [P0]**: Build Phase 1 (Host Foundation) and Phase 2 (Linux OS Suite) first before moving to higher phases.
3. **Keep `viper-engine` Pure**: Do not modify or monkeypatch `viper-engine` directly in this repo. Use the packaged tarball in `vendor/`.
4. **Strict Policy Compliance**: Destructive operations must always yield `requires_approval` unless explicitly configured in an isolated non-production ephemeral sandbox.
5. **Transaction Integrity**: All conversation, run, and checkpoint operations must be executed through the engine's verified PostgreSQL schema. Never create ad-hoc state tables outside `viper_pro` migrations.
