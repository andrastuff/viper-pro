# Audit Notes — Uncommitted Batch Review (`viper-pro`)

Document this uncommitted working tree for external audit (Claude / GPT) prior to commit & push.

## 1. Summary of Changes in Working Tree

1. **Claude Pro OAuth Bridge Priority, Live Switching, & Hardening**
   - `apps/core/src/integrations/claude/credentials.ts`: persists `authMode: "claude_pro" | "api_key"`, seals tokens at rest via `SecretBox` (`VIPER_SECRET_KEY` / `VIPER_CURSOR_SECRET`), serializes storage operations, refreshes once under concurrency, validates manual tokens (`length >= 8`).
   - `apps/core/src/integrations/claude/oauth.ts`: enforces single-use & 10-minute TTL on PKCE OAuth state.
   - `apps/core/src/integrations/claude/bridge.ts` & `bridge-proxy.ts`: backs up pre-existing `ANTHROPIC_API_KEY` & `ANTHROPIC_BASE_URL` on `start()`, restores on `stop()`, guards `start()` with `startPromise` against parallel listener races, rejects browser `Origin` and non-loopback `Host` headers (`403`).
   - `apps/core/src/integrations/claude/routes.ts` & `apps/core/src/models/dynamic.ts`: adds `POST /api/pro/integrations/claude/switch-auth` (`"claude_pro"` ↔ `"api_key"`), exposes `hasEnvApiKey`, `authMode`, `activeAuthSource`, calls `DynamicModelManager.rebindCurrent()` so switches take effect without server restart, and falls back if a default Anthropic model fails catalog validation.
   - `apps/core/src/models/remote.ts`: skips sentinel API keys (`"claude-pro-active"`, `"not-configured"`) during remote Anthropic model listing.
   - `apps/core/src/server/status-tool.ts` & `apps/core/src/runtime/start.ts`: exposes active model + `claudeAuthSource` via `viper_status`.
   - UI: `apps/ui/src/lib/plugins/claude-api.ts`, `ClaudeCodePlugin.tsx`, `ClaudeProConnectView.tsx`, `InstalledSkillsTab.tsx` (terminology updated to **"OAuth Bridge Proxy"** vs **"MCP"**, no OS-specific or hardcoded old model strings, confirmation choice when `.env` API key exists, 1-click switch, `"viper:model-changed"` live sync across `ModelPicker`, `ModelSection`, `SystemStatusDialog`, and `ContextWindowBadge`).

2. **Prompt v2 Default Without Env**
   - `apps/core/src/runtime/instructions-v2.ts` & `engine-options.ts`: `promptMessagesV2()` is now used unconditionally; `promptVersion()` always returns `"v2"`. `.env.example` no longer lists `# VIPER_PROMPT=v1`.

3. **Composer Cleanup: Approval Mode, Gear Menu, & Slash Commands (`/`)**
   - `apps/ui/src/components/chat/Composer.tsx`: keeps `ApprovalModePicker` (`Tanya Izin` / `Selalu Izinkan`) directly visible in the pill bar; moves sub-agent delegation, `SendToAgent`, agent team settings, and quick shortcuts into `ComposerGearMenu.tsx` (⚙️).
   - `apps/ui/src/components/chat/slash-commands.ts`, `use-slash-commands.ts`, `SlashCommandPopup.tsx`, `ChatScreen.tsx`: enables `/` popup with `/agent`, `/delegation`, `/send-agent`, `/allow`, `/mode`, `/model`, `/plugins`, `/skills`, `/status`, `/new`, `/clear`, `/help` (`standaloneOnly` commands are hidden in `/embed`; `EmbedLayout` listens to `viper:new-chat`).

4. **Always-Allow Safety Guard & Quota Quick Recovery**
   - `apps/ui/src/lib/chat/approval-guard.ts` & `http-driver.ts`: prevents auto-approval even when `approvalMode === "always_allow"` for `skill_propose`, `os_git_rollback`, `os_process_kill`, `os_docker_compose`, external MCP write tools (`ext*__*`), and destructive argument patterns (using recursive string extraction `collectArgText`, so commands at index 0 of JSON strings cannot evade prefix anchors).
   - `apps/ui/src/components/chat/ApprovalCard.tsx`: surfaces a warning banner when manual confirmation is triggered under `always_allow`.
   - `apps/ui/src/components/chat/ChatErrorBanner.tsx`: shows **"Pindah ke API Key (.env) & Coba Lagi"** + **"Ganti Model"** on provider/quota errors, with visible error reporting if switching fails.

5. **External MCP Hub Management Panel (`config/mcp-servers.json`)**
   - Core: `apps/core/src/integrations/mcp/hub.ts` (`reload`, `readinessForAccount`) & `routes.ts` (`GET /api/pro/integrations/mcp`, `POST /toggle`, `POST /reload` restricted to onboarded owner browser sessions; returns HTTP 400 cleanly if `config/mcp-servers.json` is malformed).
   - UI: `apps/ui/src/lib/plugins/mcp-api.ts`, `McpHubPlugin.tsx`, mounted in `PluginsSection.tsx`.

6. **Context Window Indicator**
   - `apps/ui/src/components/chat/ContextWindowBadge.tsx` + `ChatScreen.tsx` + `apps/ui/src/lib/viper/types.ts` (`ModelInfo.contextWindow`).

---

## 2. Specific Edge Cases / Follow-Ups for External Audit (Claude / GPT)

Please review and harden these known boundaries if needed:

1. **Context Window Token Telemetry Accuracy (`ContextWindowBadge.tsx`)**
   - Currently displays a character-based estimate (`Math.round(chars / 4) + 1200`) because `viper-engine` SSE `DurableEvent` payloads are not yet plumbed with exact `usage.inputTokens` into `HttpChatDriver`.
   - Image attachments (`ChatMessage.image`) are not counted in `estimateThreadTokens()` yet (can add ~1,000 tokens per attached image frame), and `tool.arguments` are not stored on UI `ToolActivity` unless `summary` captures them.
   - *Suggested improvement:* Emit latest `usage.inputTokens` from engine `step.completed` / `run.completed` events so UI displays exact tokens when reported by the provider and falls back to estimation otherwise.

2. **Defense-in-Depth on `approval-guard.ts`**
   - `requiresExplicitApproval()` runs in the frontend `HttpChatDriver` (`apps/ui/src/lib/chat/approval-guard.ts`) and inspects literal string arguments via regex (`rm`, `del`, `Remove-Item`, `git push --force`, `git reset --hard`, `drop table/database`, `truncate`).
   - Determined obfuscation in a generated script (e.g. `base64 -d`, python `shutil.rmtree`, PowerShell `-EncodedCommand`, or variable indirection) is not statically caught by regex alone.
   - *Suggested improvement:* Consider adding `python -c` / `shutil.rmtree` / `-EncodedCommand` / `iex` patterns OR moving sensitive-tool classification (`skill_propose`, `os_shell_exec`, external writes) into a configurable server-side policy rather than frontend-only preferences.

3. **`ClaudeBridgeServer` & `ClaudeCredentialsManager` Module Singletons (`integrations/claude/routes.ts`)**
   - `activeBridge` and `activeManager` are module-level singletons (`getClaudeBridge(workspaceRoot)`), which assumes a single `workspaceRoot` per Node process. Multi-workspace unit tests running in the same process share one instance.
   - Also check `ClaudeBridgeServer.listen()`: if binding `preferredPort` hits `EADDRINUSE` and falls back to port `0`, multiple `start()` errors should clean up unstarted `http.Server` listeners cleanly.

4. **`McpHubPlugin` Scope (`integrations/mcp/routes.ts` & `McpHubPlugin.tsx`)**
   - Currently supports listing, toggling `enabled`, and reloading `config/mcp-servers.json`. Creating or deleting server entries still requires editing `config/mcp-servers.json` on disk (intentional safety choice while validating `parseMcpHubConfig`, though a guarded "Add Server" form could be added later).
   - Also check `McpHub.connections(scope)`: changing `config/mcp-servers.json` updates `McpHub` in memory and calls `touchConnectionRevision()`, which refreshes active sessions on their next step/run.

5. **Non-Anthropic Provider Parity**
   - Priority/fallback switching (`OAuth Bridge` vs `API Key .env`) is implemented specifically for `anthropic` (`Claude Pro` ↔ `ANTHROPIC_API_KEY`). If Vertex AI (GCP) support is later added alongside `GEMINI_API_KEY`, extract a shared provider auth-source registry rather than duplicating `routes.ts` patterns.

6. **Composer Draft Interaction with Slash Commands (Fixed during self-audit)**
   - `matchExactCommand()` now requires a single token without whitespace (`!/\s/.test(trimmed)`) so multi-word prompts starting with `/` (e.g. `/status error 500 di server`) are sent normally instead of accidentally triggering `/status` or `/new`.

## 3. External audit — 26 November 2026

**Status: not fully passed.** Targeted checks passed, but the full core suite has unresolved failures and cancellations. No live provider credentials were used.

- Hardened the Claude bridge: owner-only management, workspace switching guard, bounded request bodies, reliable stop during startup, and forwarding the requested model without silently replacing it.
- MCP hub management is owner-only and configuration writes are serialized within the host process. Editing preserves enabled state and deny rules. The UI now includes save/remove; section 2.4 describes an older snapshot.
- Sensitive shell, Python, sandbox, skill, background-job and external MCP calls require explicit approval even when automatic approval is enabled. The browser resets automatic approval when signing in or out to avoid inheriting it across accounts.
- Model gateway timeouts and cancellation settle even when a provider ignores abort, and late streaming events are discarded. A provider that ignores abort may continue processing in the background.
- The context badge identifies an estimate of UI history, not the actual model context. Exact provider usage and image token accounting remain outstanding.
- Validation: core distribution, typecheck and lint passed; 35 targeted Claude/MCP/gateway tests passed; UI checks and all 283 UI tests passed after the final auth change. Full verification reported 288 passed, 2 failed and 2 cancelled core tests: browser audit timeouts, persistent Python environment preparation (`PYTHON_COMMAND_FAILED`), and OS process inspection unavailable/exceeding bounds. These results do not establish that the underlying features work in production.
- Remaining security boundary: the automatic-approval guard is frontend logic, not an authoritative per-request server policy. The local Claude bridge also does not authenticate local processes; loopback binding and browser-origin checks alone do not isolate mutually untrusted OS users/processes. Address these before treating multi-user approval and bridge isolation as production-ready.
