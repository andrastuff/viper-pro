/**
 * Single source of truth for per-call execution ceilings.
 * Tool schemas, runners and the engine MCP request timeout must agree; otherwise a
 * configured timeout is silently cut by a stricter layer (previously 120 s schemas vs 300 s config).
 */
export const TOOL_TIMEOUT_MAX_MS = 1_800_000; // 30 min hard ceiling for one tool call
export const TOOL_TIMEOUT_DEFAULT_MS = 60_000; // shell/sandbox/skill default when caller omits timeoutMs
export const PYTHON_TIMEOUT_DEFAULT_MS = 600_000; // 10 min default for managed Python
export const PYTHON_INSTALL_DEADLINE_MS = 900_000; // venv creation + pip install of large wheels
/** Margin so the engine never aborts a tool call before the tool's own timeout can report cleanly. */
export const REQUEST_TIMEOUT_MARGIN_MS = 60_000;
/**
 * Hard ceiling imposed by the innermost layer: undici's default bodyTimeout/headersTimeout is 300 s
 * (node_modules/undici/lib/dispatcher/client.js:262). The MCP transport inside the engine calls fetch
 * without a dispatcher, and McpTransportConfig exposes no way to override it, so nothing above this
 * ceiling is ever reached — a larger requestTimeoutMs only documents a wait that cannot happen.
 * Proven 2026-12-16: a fetch to a server silent for 330 s died at 301 s, a dispatcher with a larger
 * bodyTimeout survived to 330 s. Production agrees: 8 of 11 tool attempts in the 290-310 s window ended
 * `unknown`, 0 of 7 in 200-290 s.
 */
export const MCP_TRANSPORT_CEILING_MS = 300_000;

/** Background jobs run outside the tool-call lifecycle, so they get much longer ceilings than one tool call. */
export const JOB_TIMEOUT_DEFAULT_MS = 3_600_000; // 1 h
export const JOB_TIMEOUT_MAX_MS = 21_600_000; // 6 h
export const JOB_WAIT_MAX_MS = 120_000; // job_status blocks at most 2 min (safely below Node/Undici 300 s HTTP transport timeout)
export const JOB_MAX_CONCURRENT = 4;
export const JOB_LOG_CAP_BYTES = 20 * 1024 * 1024; // per stream; excess is counted but not stored
export const JOB_RETAIN = 50; // finished job directories kept under .viper/jobs
