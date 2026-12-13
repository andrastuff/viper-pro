# Engine fix: orphan `tool_search_tool_result` → Anthropic 400 after ~32 turns (Sonnet 5.5)

Audience: the agent that owns the **viper-engine** source repo (`@devduluin/viper-engine`). This Pro repo only
vendors the built package (`apps/core/vendor/viper-engine-0.1.0-a42cb486e5cd490f.tgz`), so the fix must land in the
engine source, then be repacked and vendored here.

Found and reproduced 2026-12-13 (Viper Pro, server DG). Pro workaround commit: `6a17ff5`.

## Fix status

Engine commit `4f84c88` checks paired search blocks before recovering deferred definitions and validates the
assembled provider history. The latest pending search can continue when the engine returns its client tool
results. The bundled reproduction keeps two replays at 32 turns and removes the orphaned replay at 33.
An isolated Sonnet API check with a real server search pair returned HTTP 200 at both boundaries.

Native Tool Search is now ON by default for every Anthropic model on the direct Anthropic endpoint; the
engine still limits it to eligible models (currently Sonnet 5.5 and Haiku 5.5) and catalogs.
Set `VIPER_ANTHROPIC_NATIVE_TOOL_SEARCH=0` to turn it off; no setting is needed to turn it on.
The isolated Haiku evaluation completed the 55-hop ledger fixture on both revisions with a real
native search result and 65 provider calls per run.

## Symptom
Long Sonnet 5.5 runs (native Anthropic Tool Search active) die at model call 39–41 with:

```
400 invalid_request_error
messages.1.content.13: unexpected `tool_use_id` found in `tool_search_tool_result` blocks: srvtoolu_01Vv6EPEPDfrQgx6jDhbbsL2.
Each `tool_search_tool_result` block must have a corresponding `server_tool_use` block before it.
```

Reproduced 3/3 (before build, after build, debug build). At the time, native search was enabled only for
`claude-sonnet-5-5`.

Note: `adapters/models/diagnostic.js` / `anthropic/errors.js` deliberately drop the provider error text, so the DB
only showed `400 invalid_request_error req_...`. The text above came from a temporary log patch (already reverted).

## Root cause
1. Anthropic can split one native search across **two consecutive assistant turns**. Real stored replays (decrypted
   from `viper_pro.settings` keys `ants.v1.*`):
   - turn A: `[thinking, server_tool_use:srvtoolu_X (tool_search_tool_regex), tool_use:os__os_grep]`
   - turn B: `[tool_search_tool_result:srvtoolu_X {os__os_shell_exec}, tool_use:os__os_shell_exec, tool_use:os__os_grep]`
2. `adapters/models/anthropic/tool-search.js planNativeSearch()` loads replays only for the **last 32** tool-call
   turns: `request.messages.filter(assistant with toolCalls).slice(-32)`.
3. Once turn A falls out of that window and turn B is still inside it, `to-request.js assistantReplay()` sends
   turn B's replayed blocks (with `tool_search_tool_result`), but turn A is rebuilt plainly from engine content
   (no `server_tool_use`). The result is an orphan, and Anthropic rejects **every** later request in the run.
4. Debug evidence (run-7c2809c5): native `replay.size` was 2 for calls 9–38 and dropped to 1 at call 39, which
   returned 400.

`usableSearchReplay()` validates each turn **in isolation** (`hasNativeSearch`, `matchesTurn`, `allowedReferences`).
Nothing checks that a turn's `tool_search_tool_result` has its `server_tool_use` earlier in the final request.

## Reproduction (no network)
`docs/repro/repro-toolsearch-orphan.mjs` in this repo (run: `node docs/repro/repro-toolsearch-orphan.mjs`) imports the built engine `dist` modules directly:

```
turns=32 replayedTurns=2 orphan_tool_search_tool_result=none
turns=33 replayedTurns=1 orphan_tool_search_tool_result=messages.3.content.0
```

Port it into an engine unit test (it fails before the fix).

## Required fix (engine source)
Implement in `planNativeSearch` (tool-search.ts), or as a final pass in `toAnthropicParams` (to-request.ts). Doing
both is fine.

1. **Pair-aware replay selection:** walk the selected replays in message order, keeping the set of `server_tool_use`
   ids already emitted. For a replay that holds a `tool_search_tool_result` whose `tool_use_id` is not in that set,
   do one of the following:
   - preferred: drop that turn's replay (`replay.delete(message.id)`). The turn then falls back to the plain
     assistant content plus `tool_use`, which is valid. Its tool definitions must still be loadable:
     `recoverDefinitions()` already moves names that are used but never loaded into eager (`rescue`), so recompute
     `rescue` **after** dropping. Keep the existing `rescue.size > 8 → undefined` (disable native search) rule;
   - or extend the window so the partner turn is included (load the turn before the window start when it holds the
     matching `server_tool_use`).
2. **Defensive final check in `toAnthropicParams`:** after building `messages`, scan in order. Any
   `tool_search_tool_result` whose `tool_use_id` was not emitted earlier as a `server_tool_use` id must never reach
   the wire. Strip that block, and if its `tool_reference`s are then unloaded, make those tools non-deferred.
   Apply the same rule in reverse: a `server_tool_use` with no following result in the same or next assistant turn
   is also invalid. Check the API rule before deciding whether that case needs handling too.
3. Do not touch `prompt-cache.js` for this bug. `anchorHistory` was not the cause (debug run: messages[1]/[3]
   never carried native blocks at the failing call).
4. Optional but useful: keep the provider error **type + param path** (e.g. `messages.1.content.13`) in
   `providerDiagnostic`, without the free text. That is enough to diagnose this class of bug without leaking prompt
   content.

## Tests to add (engine)
- The repro above: 33 tool-call turns, a search pair split across turns 1–2 → no orphan; `native.replay` keeps
  whatever stays valid.
- 32 turns → unchanged behaviour: both replays are kept, so the prompt cache prefix is stable.
- The pair inside a single turn (`server_tool_use` + `tool_search_tool_result` in the same turn) → still replayed.
- `rescue` recomputed after dropping, and `> 8` → native search disabled (returns `undefined`).
- `toAnthropicParams` guard: hand-crafted orphan input → block removed, the request stays valid.

## After the engine fix (Pro side)
1. Repack the engine, update `apps/core/vendor/*.tgz` plus `engine.json` (sha256/integrity), `npm install`, build.
2. Native search is on by default; for an OFF baseline set `VIPER_ANTHROPIC_NATIVE_TOOL_SEARCH=0` in `/etc/viper/.env`. Restart core.
3. Benchmark: `.viper/eval/long-eval.mjs` (55-hop chain `/srv/ledger-app`) with `EVAL_MODEL=claude-sonnet-5-5`.
   Expected: completes past 40 calls, answer total 2758 / LDG-24M-55 / 55 hops.

## Benchmark reference (n=1 each)
| Run | Status | Calls | Input tokens | Per call | Peak |
|---|---|---|---|---|---|
| Sonnet, native search ON (bug) | failed at 39–41 | 39–40 | 0.60–0.66 M | ~16 k | 22–23 k |
| Sonnet, native search OFF (`6a17ff5`) | correct | 57 | 1.98 M | ~34.7 k | 43.6 k |

Goal after the fix: correct with ~16 k per call, i.e. roughly half the input tokens of the workaround.
