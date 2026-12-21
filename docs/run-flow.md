# Run flow: from the first user message to the output

Audit and improvement map. Every optimisation in the request path is listed at the step where it acts (marked **OPT**).
Read from the code on 2026-12-21 (`apps/core/src`, engine `viper-engine/dist`). Numbers come from measurements on
`engine.db` (30 days, 1,053 runs, 16,058 model calls) and may drift. Re-check against the code before relying on them.
See also [runtime-prompt-context.md](runtime-prompt-context.md).

## A. Incoming message (Telegram)

1. The bot receives the message. Attachments are downloaded (20 MB limit, `channels/telegram/inbound-media.ts`).
2. `prepareTelegramRun` (`channels/telegram/start-run.ts`):
   - creates the conversation if missing (title "Telegram · first 60 chars");
   - pins the model effort for idempotent retries;
   - calls `startRun` with an idempotency key; `telegramInput` marks the origin as Telegram.
3. A message that arrives while a run is active becomes steering. It is appended only at a step boundary, when every
   tool call is answered or before the model closes its answer.

## B. Run start

4. The model is fixed for the run. The context budget is resolved per model (`models/context-window.ts`):
   - unknown model: 1M window;
   - **OPT** compaction trigger `compactAtTokens` = min(120k x 0.85 = ~102k, calibrated ceiling);
   - **OPT** `recentTurns` 6 (window >= 200k, else 4), summary max 6,144 bytes (else 4,096);
   - **OPT** history holds the last 25 user turns (`VIPER_MAX_CHAT_BUBBLES`, passed as `maxHistoryUserTurns`);
   - **OPT** inherited history from earlier runs is capped at ~20k tokens.
5. Run limits (`config/env.ts`) are very loose: 300 steps, 4,000 tool calls, 24 h, 500 MB tool output. They are not a
   cost guard. The task token budget is the only real guard.

## C. Prompt assembly (cache layer 1)

6. **OPT** Static system prompt: core instructions and autonomy level. Byte-identical across runs, so always cached.
7. **OPT** Dynamic block: topics picked from the last 3 user messages or from used tools, plus the date, runtime lines
   (shell, Telegram status) and proactive context (briefing, pitfalls, procedures, ledger warnings).
   `runtime/proactive-context.ts`.
8. **OPT** Run-context placement (`runtime/run-context-placement.ts`): the dynamic block is placed inside the user
   message that starts the run, not in front of the whole history. It is remembered and resent byte-identical on every
   step; later turns carry only the changed lines. This prevents a cache rewrite of the whole history on each new message.

## D. Tool catalog (cache layer 2)

9. **OPT** Tool discovery (`config/core-tools.ts`, `VIPER_TOOL_DISCOVERY_MODE` default `on`): ~46 pinned tools +
   `viper__search_tools`. Other tools load on demand (Anthropic: native tool search; others: engine discovery).
   Pinned set = tools used in >= ~1.5% of runs. Re-evaluated 2026-12-20: nothing worth changing (< 1%).
10. **OPT** Slim schemas (`slimAnthropicMcpTools`): strips `$schema` and long descriptions for all providers.
11. **OPT** `stableToolCount`: tools loaded mid-run are placed after the stable part. On Anthropic the cache breakpoint
    sits on the last stable tool, so a late tool does not invalidate the cache.

## E. Per-step loop (engine `agent/runtime/run-loop`)

12. Preflight: stop/limit/deadline checks, take steering, collect sub-agent reports, increment the step counter.
13. Task token budget check. Near the budget or on the last step the run enters closing mode: no tools, output
    capped at 1,024-8,192 tokens.
14. `prepareModelContext` assembles instructions + recall evidence (max 10 messages, 32 KB) + tools + history, then
    `prepareContext` (`agent/context/prepare.js`) picks the final request shape:
    - a. **OPT** inherited-history cut (`inheritedHistoryCut`, ~20k tokens) in new runs;
    - b. **OPT** prefix summary at turn boundaries. Cuts are rare and deep, with hysteresis (CUT_HEADROOM 0.15,
      warm 0.4, proactive 0.72) because every shift breaks the cache;
    - c. **OPT** intra-turn compaction (`agent/context/intra-turn.js`) in 4 stages: summarise old tool results (key
      facts kept) -> summarise assistant text and arguments -> summarise `skill_read` (first 8 protected) -> header
      only. The number compacted is rounded to buckets of 25% of the window and the 2 newest results are untouched, so
      the cache is not rewritten every step;
    - d. **OPT** tool recall (`agent/context/tool-recall.js`): canary only, off by default.
15. **OPT** Smart pipeline (`runtime/smart-gateway.ts` `projectObservations`), run on each candidate, in this order:
    1. `rememberToolFacts` + `withCompactedFacts` (`compacted-facts.ts`): `key: value` lines of the original output are
       re-attached to compacted results. Without this the engine drops them (measured 13 Dec: recall 2/5 -> 5/5);
    2. `compaction-stabilizer`: reuses the same summary while the extract and first kept message match;
    3. `projectHistorySummary`: summary JSON envelope turned into plain text;
    4. `applySmartContext` (`smart-context.ts`): dedupe of byte-identical repeated reads to a pointer to the first copy
       (lossless, cache-safe) plus steering notes ([VERIFICATION PENDING], [DIRTY-FILE GUARD], [THRASHING GUARD],
       read-loop). Notes attach to the tool result that triggered them, so older messages never change;
    5. `trusted-markers`: markers inside tool output are defused deterministically;
    6. `placeContext`, `projectTelegramOrigin`, `addDynamicToolGuidance` (publish reminder once per user turn) and
       `withRecallHint` (how to call `conversation_read/search`);
    7. `canonical-messages`: JSON key order stabilised.

## F. Model call

16. `generate`: self-check before the call, slim schemas, prefix probe and composition log (diagnostics).
    `ResilientModelGateway` handles timeouts and output guard with `retries: 0`; the engine does the retries so each
    attempt is counted.
17. **OPT** Provider cache:
    - Anthropic: 3 breakpoints (last tool, first system block, automatic tail) + 1 history anchor that moves every
      16 blocks and lags 16 blocks (`adapters/models/anthropic/prompt-cache.js`);
    - qwen/deepseek: automatic provider prefix cache (~92% cache read overall).
18. **OPT** Calibration: `contextCalibration.observeRequest` compares estimated and billed input tokens and tunes the
    margin, which decides when the next compaction fires. Self-check after the call. Usage is written to `model_calls`.

## G. Tool execution

19. The model returns a tool call, a final answer or a question. Tool calls pass policy: allowed read-only tools and
    `os_project_check` run automatically, the rest ask for approval.
20. **OPT** Output shaping before it enters history:
    - `compressShellOutput`: collapses progress and repeated lines in non-JSON shell output above 2 KB / 40 lines;
    - MCP result display capped at 12,288 bytes; the rest goes to `.viper/tmp/mcp-output-*.txt`
      (`server/mcp-output.ts`), paged with `os_file_read`;
    - per-tool caps (for example diff 24-64 KB).
21. The result is wrapped (`outcomeMessage`, external MCP marked untrusted) and appended to history. Back to step 12.
22. Side guards: `thrashing-guard`, `read-loop`, `supersede` (replaced file reads). A recovered failure triggers
    `onPitfallRecovered` and saves an automatic pitfall when `autoPitfallMemory` is on.

## H. Output to Telegram

23. Live text goes to a draft (max 4,000 chars), temporary notes max 3,500, the final answer is split by `richChunks`,
    documents up to 50 MB. The run is persisted (`runtime_checkpoints`); the next message starts again at A with the
    same history.

## Improvement map (measured 2026-12-20/21)

- Tool schemas are ~6% of effective input; pinning changes are < 1%. Not worth tuning.
- Tool results are ~15% of effective input. `os_file_read` is 46.7% of carried tool tokens (avg 1,190 tokens);
  dedupe (15.4) only catches byte-identical reads, not overlapping ranges.
  MEASURED 2026-12-22 (480 `os_file_read` calls since 16 Dec, result sizes from the DB): 23% of all tool bytes, avg 3.8 KB.
  152 reads hit a file already read in the same run: 18 identical, 91 overlapping line ranges (the rest other ranges/symbols).
  Redundant bytes are estimated at ~224 KB, i.e. 12.5% of file-read bytes, 2.9% of tool bytes (overlap counted at 50%;
  re-reads after an edit are legitimate and not separable here). Roughly 0.4% of effective input: NOT worth a new
  overlap-merging layer; it would add complexity and risk hiding changed content.
- CORRECTED 2026-12-22: the earlier "`os_image_read` averages 21k tokens per call" counted base64 characters / 4. Billed input
  tokens (`model_calls`, next call minus previous call, 8 images since 16 Dec) are 0.4k-1.5k on deepseek and 4k-5.9k on
  claude-sonnet (upper bound: the delta also contains the assistant message). Images are 50-180 KB of stored bytes but cheap
  in tokens, so image trimming is NOT a lever. Do not use stored bytes or chars/4 to rank tool cost; use billed deltas.
- Text tool outputs are already small: of 4,586 tool messages since 16 Dec, p50 814 B, p90 3.7 KB, p99 10.7 KB. Only 11
  exceeded 30 KB: 7 were images and 4 were text (a 73 KB `viper_usage`, a 31 KB git diff, two 30 KB follow-up lists).
  A new global output cap would not change cost and could hide data, so none was added.
- The >300k-token calls (37 runs) all come from 6 very long Telegram conversations (290k-1.4M tokens of history), 120 of
  their 125 calls before the engine swap of 20 Dec 09:17 UTC; since then only 5 calls (one run) exceed 300k and the
  largest other call is 176k. The step-4 trigger is not shown to fail with the current engine (509 calls, short window).
- Compaction trigger (~102k, step 4) vs. average context of 96k per call: the main lever, untested.
- Steps 4-5: limits and output caps are loose; they do not protect cost.
- `observationMasking` is forced off (`runtime/optimization-settings.ts`); the only lossy shrink is engine compaction.
- A/B of 15 Dec vs 20 Dec: identical tool schema and first request (13,110 tokens), no measurable gain from the last 5 days.

## Not yet read (unverified)

History loading from the database (`bootstrap/engine.js`), discovery controller internals, Anthropic native tool search
behaviour, self-check, sub-agents, the Telegram steering path, memory and dreaming.
