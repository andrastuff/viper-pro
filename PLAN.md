# VIPER PRO: Autonomous Engineering & Simulation Agent

> **Vision**: An enterprise-grade, polyglot autonomous AI agent engineered to decisively outperform Nous Research Hermes by combining safe, sandboxed OS & Python simulation execution with durable state machines, procedural memory, and transactional PostgreSQL checkpointing.

---

## 1. Executive Summary

`viper-pro` is a dedicated, self-contained host environment built on top of `@devduluin/viper-engine`. While `viper-host` is tailored for multi-user SaaS Copilot workloads (read-only queries, HRIS, page reading), **Viper Pro** is engineered for unrestricted yet secure autonomous computing:
- Full sandboxed OS and terminal command execution (bash, git, filesystem, processes).
- Stateful Python execution kernel (NumPy, SciPy, PyTorch, Matplotlib, physics/math simulators).
- Isolated, dedicated PostgreSQL persistence (`viper_pro_db`).
- Dual surface: Pro Interactive Web Workspace + Terminal CLI.
- Resilient recovery: Every step, run, and tool attempt is journaled and durable.

---

## 2. Competitive Matrix: Viper Pro vs. Hermes

| Dimension | Hermes Agent (Nous Research) | Viper Pro (`viper-engine` + Pro Host) |
| :--- | :--- | :--- |
| **Persistence & Durability** | Ephemeral, in-memory or raw SQLite. Session dies if terminal/process restarts. | **Transactional PostgreSQL Checkpoints**: Runs can pause, wait for input, resume, and replay across server restarts. |
| **Execution Sandboxing** | Direct execution on host (`subprocess.run`), high risk of accidental damage or prompt injection. | **Containerized Sandbox Isolation**: Commands run inside isolated Docker workspaces with strict resource bounds. |
| **Safety & Governance** | Naive auto-execution or coarse yes/no terminal prompts. | **Fine-Grained Policy Engine**: High-risk operations (destructive edits, external calls) require explicit approval cards. |
| **Error Recovery** | Blind retries or surrender on syntax/runtime traceback errors. | **Self-Healing Verification Loop**: Automatically executes dry-runs, intercepts tracebacks, and repairs code before reporting. |
| **Memory & Learning** | Stateless across sessions; repeats the same exploratory mistakes. | **Procedural Skill Bank**: Uses built-in `scoped_notes` & `memory_proposals` to distill successful playbooks for instant recall. |
| **Workspace Safety** | Direct mutations on working directories; no native rollback. | **Git Worktree Time-Travel**: Per-task isolated worktrees with visual diff review and 1-click instant rollback. |
| **Language & Tool Protocol** | Python-centric. Non-Python integrations require bespoke wrappers. | **Model Context Protocol (MCP)**: Universal standard supporting Python, Bash, Node.js, Go, Rust, and REST services seamlessly. |
| **Context Management** | Context window bloat causes loss of instructions or early compaction errors. | **Active Token Budgeting**: Built-in eager pruning, message sliding windows, and automatic recall caches. |
| **Interface Surface** | Text-only CLI / terminal output. | **Dual Surface**: Rich Web Canvas (Interactive artifacts, live Plotly/Mermaid charts, terminal viewer) + Developer CLI. |
| **Concurrency & Workers** | Single-threaded Python event loop; hard to orchestrate parallel tasks. | **Asynchronous MCP Subagent Spawning** + Durable lease locking with fenced acquisition. |

---

## 3. High-Level Architecture

```mermaid
flowchart TD
    subgraph UI ["User Surfaces"]
        CLI["Viper Pro CLI\n(Terminal Client)"]
        WEB["Viper Pro Web Workspace\n(Chat + Interactive Canvas + Terminal Viewer)"]
    end

    subgraph Host ["viper-pro Host Environment"]
        API["Engine HTTP & SSE Gateway"]
        PROV["MCP Dynamic Provisioner"]
        POLICY["Safety & Policy Decider\n(execute / requires_approval)"]
        WORKER["Durable Run Worker"]
        LEARN["Learning & Memory Synthesizer\n(Skill Bank Engine)"]
    end

    subgraph Core ["viper-engine (Kernel)"]
        SM["State Machine & Agent Loop"]
        BUDGET["Context & Token Budgeter"]
        STORE["PostgreSQL Checkpoint Ledger"]
    end

    subgraph DB ["Dedicated Persistence"]
        PG[("PostgreSQL 18\n(viper_pro_db)")]
    end

    subgraph Sandboxes ["Tool Execution Sandboxes (MCP)"]
        OS_BOX["OS & Terminal Sandbox\n(Docker / Linux Container)"]
        PY_BOX["Python Simulator Kernel\n(IPython / Jupyter MCP)"]
        BROWSER["Web Browser Agent\n(Puppeteer / Playwright MCP)"]
        SPAWNER["Subagent Delegation Spawner\n(Parallel Worker MCP)"]
        GIT_MGR["Git Worktree Sandbox Manager\n(Time-Travel & Diffs)"]
    end

    CLI -->|SSE / REST| API
    WEB -->|SSE / REST| API
    API --> Host
    Host --> Core
    Core --> DB
    Host --> Sandboxes
    Host --> LEARN
    LEARN --> STORE
```

---

## 4. Key Differentiators & Advanced Capabilities

### 4.1. Self-Healing & Automated Verification Loop (Auto-Debug)
Viper Pro does not blindly present untested code or simulations. It implements a closed-loop execution cycle:
$$\text{Generate Code} \longrightarrow \text{Execute Dry-Run in Sandbox} \longrightarrow \text{Intercept Traceback} \longrightarrow \text{Self-Repair Code} \longrightarrow \text{Verify Success} \longrightarrow \text{Present to User}$$
The user only receives code, scripts, or simulation outputs that have passed execution verification.

### 4.2. Autonomous Skill Bank & Procedural Memory
Utilizing `viper-engine`'s built-in schema tables (`viper_engine.scoped_notes`, `viper_engine.memory_proposals`, `viper_engine.outcome_feedback`):
- When a complex engineering or simulation task is successfully solved, the agent distills the method into an operational **Skill Playbook**.
- When similar tasks appear in future conversations, the agent retrieves the validated playbook directly instead of starting from scratch.

### 4.3. Git Worktree Time-Travel Sandbox (Instant Rollback & Diffs)
- For any codebase or multi-file project, Viper Pro spawns a dedicated Git worktree branch (`viper/task-<id>`).
- The user can inspect side-by-side **Visual Git Diffs** before merging.
- If the user rejects the changes or a simulation run fails, a **1-click rollback** discards the worktree, guaranteeing zero data corruption in the user's primary working tree.

### 4.4. Asynchronous Subagent Delegation via MCP
- While the primary agent handles user interaction and synthesis, it can spawn specialized background workers via an MCP tool (`mcp-agent-spawner`):
  - *Worker A*: Researching documentation or querying web sources.
  - *Worker B*: Running a compute-heavy 10,000-step numerical simulation in a dedicated container.
- Results stream back to the coordinator without blocking conversational reactivity.

### 4.5. Generative Canvas & Interactive Visual Artifacts
Beyond plain terminal text:
- **Plotly & HTML5 Charts**: Interactive data plots, fluid dynamics, and statistical distributions.
- **Dynamic Mermaid Diagrams**: Auto-generated architecture and workflow graphs.
- **Live Terminal & Log Stream**: Interactive ANSI-rendered terminal viewer with pause, search, and export capabilities.

---

## 5. Phased Implementation Roadmap & Checklist

### Phase 1: Host Foundation & Dedicated Persistence
- [ ] **1.1. Project Initialization**:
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

### Phase 2: Sandboxed OS Execution & File Workspace
- [ ] **2.1. Dockerized OS Workspace MCP Server**:
  - Create an MCP server exposing terminal and filesystem operations:
    - `shell_exec(cmd, cwd, timeout)`
    - `file_read(path, start_line, end_line)`
    - `file_write(path, content, overwrite)`
    - `file_edit(path, target, replacement)`
    - `directory_list(path, recursive)`
- [ ] **2.2. Safety Policy Integration**:
  - Wire `policy.decide` in host engine options:
    - Read-only tools (`file_read`, `directory_list`) -> `execute`.
    - Mutating tools (`shell_exec`, `file_write`, `file_edit`) -> `requires_approval` with human confirmation or rule-based auto-approval for safe directories.
- [ ] **2.3. Workspace Persistence**:
  - Mount persistent workspace volume (`/workspace`) inside sandbox container for long-lived projects and repositories.

### Phase 3: Python Interactive Simulator & Computing Kernel
- [ ] **3.1. Python Simulator MCP Service**:
  - Build a Python MCP server container (using `FastMCP` / `mcp-python`).
  - Pre-install core computational stack: `numpy`, `scipy`, `pandas`, `sympy`, `matplotlib`, `torch`.
- [ ] **3.2. Stateful Kernel Tools**:
  - `python_exec(code)`: Execute Python code statefully or in ephemeral sessions.
  - `python_simulate(parameters, duration, model_type)`: Run discrete/continuous simulations.
  - Return structured data, text tables, and base64/SVG chart visual artifacts.
- [ ] **3.3. Self-Healing Closed Loop**:
  - Implement automatic traceback interception: when Python raises exceptions, feed the error back into the model prompt to self-correct and re-run up to a configurable max attempt budget.

### Phase 4: Procedural Memory & Git Time-Travel Sandbox
- [ ] **4.1. Skill Bank Integration**:
  - Implement hooks into `viper_engine.scoped_notes` and `viper_engine.memory_proposals` to store verified operational recipes and solution patterns.
- [ ] **4.2. Git Worktree Manager**:
  - Implement `git_worktree_create(branch)`, `git_worktree_diff()`, and `git_worktree_rollback()` MCP tools for isolated code experimentation.

### Phase 5: Model-Agnostic Intelligence & Fallbacks
- [ ] **5.1. Model Adapter Configuration**:
  - Support high-end reasoning models:
    - Anthropic Claude 3.7 Sonnet / Opus (deep reasoning & tool execution).
    - OpenAI o1 / o3-mini / GPT-4o.
    - DeepSeek-R1 / Hermes-3 / Qwen-2.5-Coder (local/hosted OpenAI-compatible endpoint via vLLM/Ollama).
- [ ] **5.2. Effort & Reasoning Modes**:
  - Map runtime effort (`fast` / `balanced` / `deep`) to model reasoning budgets.

### Phase 6: Dual User Surfaces (Web Canvas + Terminal CLI)
- [ ] **6.1. Pro Terminal CLI**:
  - Interactive terminal client (Node.js / Ink or Commander) connecting via SSE to `viper-pro`.
  - Supports streaming responses, interactive confirmation prompts for tool approvals, and syntax highlighting.
- [ ] **6.2. Web Workspace & Generative Canvas**:
  - Deployable Next.js dashboard supporting multi-conversation management, live artifact rendering (SVG, Mermaid, Plotly charts), visual diff viewer, and interactive approval cards.

### Phase 7: Benchmarks, Evals & Comparison vs Hermes
- [ ] **7.1. Benchmark Suite**:
  - Define evaluation scenarios:
    1. Multi-step software bug fix in a real git repository.
    2. Numerical simulation with graph visualization.
    3. Complex server diagnostic and log analysis.
    4. Self-healing code loop (executing, reading traceback, fixing, verifying).
- [ ] **7.2. Side-by-side Hermes Comparison**:
  - Measure task completion rate, token efficiency, crash recovery rate, and total latency.

---

## 6. Architectural Invariants for Agents Working on this Repo

1. **Keep `viper-engine` Pure**: Do not modify or monkeypatch `viper-engine` directly in this repo. Use the packaged tarball in `vendor/`.
2. **Isolate OS & Python Sandboxes**: Never run arbitrary user/agent commands directly on the host machine running `viper-pro`. Always delegate to containerized MCP sandboxes.
3. **Strict Policy Compliance**: Destructive operations must always yield `requires_approval` unless explicitly configured in an isolated non-production ephemeral sandbox.
4. **Transaction Integrity**: All conversation, run, and checkpoint operations must be executed through the engine's verified PostgreSQL schema. Never create ad-hoc state tables outside `viper_pro` migrations.
