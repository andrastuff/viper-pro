# VIPER PRO: Autonomous Engineering & Simulation Agent

> **Vision**: An enterprise-grade, polyglot autonomous AI agent engineered to decisively outperform Nous Research Hermes by combining safe, sandboxed OS & Python simulation execution with durable state machines, procedural memory, self-evolving skills, time-travel debugging, and transactional PostgreSQL checkpointing.

---

## 1. Executive Summary

`viper-pro` is a dedicated, self-contained host environment built on top of `@devduluin/viper-engine`. While `viper-host` is tailored for multi-user SaaS Copilot workloads (read-only queries, HRIS, page reading), **Viper Pro** is engineered for unrestricted yet secure autonomous computing:
- **Core Host Language**: **100% TypeScript / Node.js** (preserving strict type-safety, async streaming SSE, connection pooling, and direct integration with `viper-engine`).
- **Universal Skill Engine & Autonomous Toolmaker**: Discovers existing skills (`skills/<name>/SKILL.md`) AND autonomously synthesizes new permanent skills when facing novel capability gaps.
- **Polyglot Execution**: Sandboxed OS, Bash, Python kernel (NumPy, SciPy, PyTorch), and dynamic script execution.
- **Time-Travel Debugger & Flight Recorder**: Scrubber timeline backed by durable PostgreSQL checkpoints; rewind to any step and branch off without starting from zero.
- **Cognitive Tiering Router**: Multi-model routing (Fast/Cheap tier for mechanical tasks vs. Reasoning tier for deep architecture) cutting API costs by 70-80%.
- **Dedicated Persistence**: Isolated PostgreSQL database (`viper_pro_db`) with transactional checkpoints and event replay.
- **Dual Surface**: Pro Interactive Web Workspace (Next.js) + Developer Terminal CLI with real-time mid-flight steerability.

---

## 2. Competitive Matrix: Viper Pro vs. Hermes

| Dimension | Hermes Agent (Nous Research) | Viper Pro (`viper-engine` + Pro Host) |
| :--- | :--- | :--- |
| **Core Architecture** | Python monolithic script runtime. | **TypeScript Host Orchestrator** + Polyglot Sandboxes (best of both worlds). |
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

## 3. High-Level Architecture

```mermaid
flowchart TD
    subgraph UI ["User Surfaces"]
        CLI["Viper Pro CLI\n(Terminal Client + Mid-Flight Steer)"]
        WEB["Viper Pro Web Workspace\n(Chat + Interactive Canvas + Scrubber Timeline)"]
    end

    subgraph Host ["viper-pro Host Environment (TypeScript / Node.js)"]
        API["Engine HTTP & SSE Gateway"]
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
        SKILLS_DIR["Universal Skills Directory\n(Python / Bash / JS scripts)"]
        OS_BOX["OS & Terminal Sandbox\n(Docker / Linux Container)"]
        PY_BOX["Python Simulator Kernel\n(IPython / Jupyter MCP)"]
        BROWSER["Web Browser Agent\n(Puppeteer / Playwright MCP)"]
        GIT_MGR["Git Worktree Sandbox Manager\n(Time-Travel & Diffs)"]
    end

    CLI -->|SSE / REST| API
    WEB -->|SSE / REST| API
    API --> Host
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

## 4. Universal Skill Engine: How Skills Work in TypeScript

Viper Pro maintains **TypeScript** for the host orchestrator while running any skill script (Python, Bash, Node.js) inside the sandbox.

### 4.1. Directory Structure of a Skill
Drop any open-source skill (from Claude, Antigravity, or GitHub) directly into `skills/<skill-name>/`:

```
skills/
└── github-repo-analyst/
    ├── SKILL.md            # Frontmatter (name, description, triggers) + SOP instructions
    ├── tool.json           # JSON Schema for function parameters
    ├── scripts/            # Executable code (Python, Bash, Node.js)
    │   └── analyze.py
    └── references/         # API docs, domain templates, cheat-sheets
```

### 4.2. Runtime Lifecycle in TypeScript
1. **Discovery (Startup)**: TypeScript Skill Loader scans `skills/`, extracts YAML frontmatter, and registers tools into `viper-engine`'s dynamic catalog.
2. **Dynamic Ingestion (On Demand)**: When a user query matches a skill's description, the engine loads `SKILL.md` into the agent's context budget.
3. **Execution**: When the model calls the skill tool, the TypeScript host invokes `scripts/*` inside the Docker/Python sandbox container with structured arguments and streams stdout/stderr back as tool results.

---

## 5. Key Differentiators & Advanced Capabilities

### 5.1. Self-Healing & Automated Verification Loop (Auto-Debug)
Viper Pro does not blindly present untested code or simulations. It implements a closed-loop execution cycle:
$$\text{Generate Code} \longrightarrow \text{Execute Dry-Run in Sandbox} \longrightarrow \text{Intercept Traceback} \longrightarrow \text{Self-Repair Code} \longrightarrow \text{Verify Success} \longrightarrow \text{Present to User}$$
The user only receives code, scripts, or simulation outputs that have passed execution verification.

### 5.2. Autonomous Skill Bank & Procedural Memory
Utilizing `viper-engine`'s built-in schema tables (`viper_engine.scoped_notes`, `viper_engine.memory_proposals`, `viper_engine.outcome_feedback`):
- When a complex engineering or simulation task is successfully solved, the agent distills the method into an operational **Skill Playbook**.
- When similar tasks appear in future conversations, the agent retrieves the validated playbook directly instead of starting from scratch.

### 5.3. Autonomous Toolmaker (Self-Evolving Skill Synthesis)
When Viper Pro encounters a novel task where no pre-built skill exists:
1. It autonomously generates a new skill package (`skills/<name>/SKILL.md` + executable script in `scripts/`).
2. It validates the new skill against a test harness in the Docker sandbox.
3. Upon verified success, the skill is saved permanently to disk and hot-reloaded into the engine. From that moment forward, Viper Pro possesses that skill for all future sessions.

### 5.4. Time-Travel Debugger & Flight Recorder (Timeline Scrubber)
Backed by `viper-engine`'s PostgreSQL tables (`run_steps`, `runtime_checkpoints`):
- The Web Workspace and CLI expose an interactive timeline scrubber (Step 1 to $N$).
- If an agent veers off course at Step 25 of 30, the user drags the timeline back to Step 24, modifies the instruction, and branches a new execution path without losing previous valid steps or wasting tokens restarting from Step 1.

### 5.5. Cognitive Tiering & Dynamic Model Router (70-80% Cost Reduction)
Instead of invoking expensive frontier models for trivial file manipulation:
- **Fast/Mechanical Tier** (Claude 3.5 Haiku / GPT-4o-mini / local Qwen-2.5-Coder): Handles terminal navigation, `grep`, regex parsing, format conversion, and test runner executions.
- **Deep Reasoning Tier** (Claude 3.7 Sonnet Reasoning / OpenAI o3-mini / DeepSeek-R1): Dynamically routed for architectural design, root-cause debugging, mathematical proofs, and complex simulation algorithms.

### 5.6. Mid-Flight Steerability (Real-Time Intervention Without Cancellation)
Leveraging `viper-engine`'s cooperative lease management:
- Users can "whisper" or intervene into an active run (*e.g.*, *"Switch to Redis instead of PostgreSQL for caching"*).
- The engine injects the user's guidance into the current run context at the next tool boundary without aborting the conversation or corrupting the checkpoint state.

### 5.7. Git Worktree Time-Travel Sandbox (Instant Rollback & Diffs)
- For any codebase or multi-file project, Viper Pro spawns a dedicated Git worktree branch (`viper/task-<id>`).
- The user can inspect side-by-side **Visual Git Diffs** before merging.
- If the user rejects the changes or a simulation run fails, a **1-click rollback** discards the worktree, guaranteeing zero data corruption in the user's primary working tree.

### 5.8. Asynchronous Subagent Delegation via MCP
- While the primary agent handles user interaction and synthesis, it can spawn specialized background workers via an MCP tool (`mcp-agent-spawner`):
  - *Worker A*: Researching documentation or querying web sources.
  - *Worker B*: Running a compute-heavy 10,000-step numerical simulation in a dedicated container.
- Results stream back to the coordinator without blocking conversational reactivity.

### 5.9. Generative Canvas & Interactive Visual Artifacts
Beyond plain terminal text:
- **Plotly & HTML5 Charts**: Interactive data plots, fluid dynamics, and statistical distributions.
- **Dynamic Mermaid Diagrams**: Auto-generated architecture and workflow graphs.
- **Live Terminal & Log Stream**: Interactive ANSI-rendered terminal viewer with pause, search, and export capabilities.

---

## 6. Phased Implementation Roadmap & Checklist

### Phase 1: Host Foundation & Dedicated Persistence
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

### Phase 2: Universal Skill Engine & Autonomous Toolmaker
- [ ] **2.1. Skill Directory Scanner**:
  - Build `src/skills/loader.ts`: Scan `skills/*/SKILL.md`, parse YAML frontmatter (name, description, tags, schema).
- [ ] **2.2. Dynamic Catalog Registration**:
  - Integrate discovered skills with `viper-engine` tool catalog and eager/search discovery options.
- [ ] **2.3. Polyglot Script Runner**:
  - Build `src/skills/runner.ts`: Dispatch skill execution to corresponding runner (Node.js for `.js/.ts`, Python runner for `.py`, Bash runner for `.sh`).
- [ ] **2.4. Autonomous Toolmaker Engine**:
  - Build `src/skills/synthesizer.ts`: Expose `skill_create(name, prompt, script_code)` tool allowing the agent to author, verify in sandbox, and persist new skills into `skills/`.

### Phase 3: Sandboxed OS Execution & File Workspace
- [ ] **3.1. Dockerized OS Workspace MCP Server**:
  - Expose terminal and filesystem operations:
    - `shell_exec(cmd, cwd, timeout)`
    - `file_read(path, start_line, end_line)`
    - `file_write(path, content, overwrite)`
    - `file_edit(path, target, replacement)`
    - `directory_list(path, recursive)`
- [ ] **3.2. Safety Policy Integration**:
  - Wire `policy.decide` in host engine options:
    - Read-only tools (`file_read`, `directory_list`) -> `execute`.
    - Mutating tools (`shell_exec`, `file_write`, `file_edit`) -> `requires_approval` with human confirmation or rule-based auto-approval for safe directories.
- [ ] **3.3. Workspace Persistence**:
  - Mount persistent workspace volume (`/workspace`) inside sandbox container for long-lived projects and repositories.

### Phase 4: Python Interactive Simulator & Computing Kernel
- [ ] **4.1. Python Simulator MCP Service**:
  - Build a Python MCP server container (using `FastMCP` / `mcp-python`).
  - Pre-install core computational stack: `numpy`, `scipy`, `pandas`, `sympy`, `matplotlib`, `torch`.
- [ ] **4.2. Stateful Kernel Tools**:
  - `python_exec(code)`: Execute Python code statefully or in ephemeral sessions.
  - `python_simulate(parameters, duration, model_type)`: Run discrete/continuous simulations.
  - Return structured data, text tables, and base64/SVG chart visual artifacts.
- [ ] **4.3. Self-Healing Closed Loop**:
  - Implement automatic traceback interception: when Python raises exceptions, feed the error back into the model prompt to self-correct and re-run up to a configurable max attempt budget.

### Phase 5: Procedural Memory, Time-Travel Debugger & Git Sandboxes
- [ ] **5.1. Skill Bank Integration**:
  - Implement hooks into `viper_engine.scoped_notes` and `viper_engine.memory_proposals` to store verified operational recipes and solution patterns.
- [ ] **5.2. Time-Travel Scrubber Engine**:
  - Build `src/debug/scrubber.ts`: Query `viper_engine.runtime_checkpoints` to rewind run state to Step $N$ and fork new runs from prior checkpoints.
- [ ] **5.3. Git Worktree Manager**:
  - Implement `git_worktree_create(branch)`, `git_worktree_diff()`, and `git_worktree_rollback()` MCP tools for isolated code experimentation.

### Phase 6: Cognitive Tiering & Model-Agnostic Router
- [ ] **6.1. Smart Model Router**:
  - Build `src/routing/tier-router.ts`: Dynamically route simple/mechanical tool tasks to Fast Tier (Claude 3.5 Haiku, Qwen-2.5-Coder) and deep planning/math to Reasoning Tier (Claude 3.7 Sonnet, o3-mini, DeepSeek-R1).
- [ ] **6.2. Mid-Flight Steerability Handler**:
  - Wire interactive message injection into active run loops via engine cooperative lease hooks.

### Phase 7: Dual User Surfaces (Web Canvas + Terminal CLI)
- [ ] **7.1. Pro Terminal CLI**:
  - Interactive terminal client (Node.js / Ink or Commander) connecting via SSE to `viper-pro`.
  - Supports streaming responses, interactive confirmation prompts for tool approvals, mid-flight intervention keybinding, and syntax highlighting.
- [ ] **7.2. Web Workspace & Generative Canvas**:
  - Deployable Next.js dashboard supporting multi-conversation management, live artifact rendering (SVG, Mermaid, Plotly charts), visual diff viewer, timeline scrubber bar, and interactive approval cards.

### Phase 8: Benchmarks, Evals & Comparison vs Hermes
- [ ] **8.1. Benchmark Suite**:
  - Define evaluation scenarios:
    1. Multi-step software bug fix in a real git repository.
    2. Numerical simulation with graph visualization.
    3. Autonomous skill creation and subsequent reuse.
    4. Time-travel rewind and mid-flight steering verification.
    5. Cost and token efficiency benchmark vs monolithic agent.
- [ ] **8.2. Side-by-side Hermes Comparison**:
  - Measure task completion rate, token efficiency, crash recovery rate, and total latency.

---

## 7. Architectural Invariants for Agents Working on this Repo

1. **Host Orchestrator is Pure TypeScript**: All host orchestration, HTTP SSE streaming, database pooling, and engine options must remain in TypeScript.
2. **Keep `viper-engine` Pure**: Do not modify or monkeypatch `viper-engine` directly in this repo. Use the packaged tarball in `vendor/`.
3. **Isolate OS, Python & Skill Sandboxes**: Never run arbitrary user/agent commands or untrusted skill scripts directly on the host machine. Always delegate to containerized or sandboxed runners.
4. **Strict Policy Compliance**: Destructive operations must always yield `requires_approval` unless explicitly configured in an isolated non-production ephemeral sandbox.
5. **Transaction Integrity**: All conversation, run, and checkpoint operations must be executed through the engine's verified PostgreSQL schema. Never create ad-hoc state tables outside `viper_pro` migrations.
