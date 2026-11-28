# Dreaming DR-00 implementation contract

Start with [the phased plan](../../PLAN-AI-DREAMING.md), then use [the versioned schemas](../../apps/core/src/dreaming/contracts.ts), [the access gate](../../apps/core/src/dreaming/access.ts), and [the synthetic fixture](../../apps/core/tests/fixtures/dreaming/baseline.json) as the implementation fixtures. This contract only covers the private proposal and installation audit paths. The feature stays off until the worker and user-facing consent workflow are ready.

## API and ownership

- GET and PUT `/api/pro/dreaming/settings/:workspaceId` operate on personal settings. A missing row returns a disabled revision-zero snapshot. PUT accepts the strict settings shape, with `revision` as the expected revision, then returns the next revision. Return 409 on conflict and 404 when the caller cannot access the requested workspace.
- GET and PUT `/api/pro/operator/dreaming/settings` use operator settings and identical revision rules. The server chooses the app installation scope. A non-operator cannot list or mutate these settings or see audit digests.
- List runs in stable `(updatedAt, id)` order with cursor pagination. Return one run or digest by ID only after ownership is resolved. Request scope never comes from an untrusted actor/tenant field. Personal GET results cannot include installation rows.
- Personal enablement requires workspace read access, explicit opt-in and a consent record for an exact provider/model with background permission and a hard output limit. Audit v1 works without a provider and without chat or private evidence.
- Recheck workspace membership, source ownership, consent and model availability before execution and publication. A workload that loses authorization must publish no new candidate or digest with protected data. Proposal approval belongs to the existing review surfaces and rechecks evidence ownership and revision.

The worker starts when the runtime receives a runner or an evidence extractor. The host supplies the native Ollama adapter only with `VIPER_DREAMING_OLLAMA=true` and a valid loopback Ollama origin. The default is off. Settings routes require an onboarded browser session. Enabling personal Dreaming requires an authenticated settings write for the actor's private workspace, a selected model and at least 2,048 tokens. The user also grants access to individual chats. Without the preview toggle, enabling returns `DREAMING_MODE_UNAVAILABLE`. Audit enablement waits for DR-03.

The adapter requires a direct loopback Ollama 0.31.1 or newer. It uses the native generate endpoint with an explicit `:local` model suffix and does not follow redirects or use an HTTP proxy. This version of Ollama checks the local suffix before forwarding cloud models. The adapter uses raw prompts, limits evidence bytes before sending, passes `num_ctx` and `num_predict`, and disables context shifting and truncation. It rejects incomplete output, model mismatches, and missing or excessive token counts. [Ollama Generate API](https://docs.ollama.com/api/generate) · [Local model handling in Ollama 0.31.1](https://raw.githubusercontent.com/ollama/ollama/v0.31.1/server/routes.go)

The optional live smoke runs `tests/dreaming-ollama.test.mjs` with `VIPER_TEST_DREAMING_OLLAMA_ORIGIN` set to a test instance that already has `qwen2.5:3b-instruct-q4_0`. It uses a single synthetic project fact and requires a grounded citation. The full fixture and paired recall evaluation are still pending.

Antigravity is available as an experimental backend adapter when `VIPER_DREAMING_ANTIGRAVITY=true`. A personal settings opt-in selects the exact provider and model, while each conversation requires its own grant. The selected user account's existing bridge supplies credentials. The adapter sends the authorized evidence to Google, sets an output limit, bounds prompt bytes before dispatch, and checks usage after the response. Because provider tokenization is not available before dispatch, the total token threshold is verified after inference. This adapter has a mocked gateway test and requires a live synthetic evaluation before pilot.

The scheduler visits enabled personal settings in indexed batches of eight and polls every 15 seconds. It gives priority to queued, running, and dependent agent runs for the actor. Recent paused activity contributes to the idle window without blocking forever. Closing the host aborts and awaits the worker before closing the database. Each slot keeps its original deadline on restart.

DR-02 source opt-in uses `GET /api/pro/dreaming/sources/:workspaceId` (optional `limit` and `after`), and PUT/DELETE on the same path with `/:conversationId`. PUT explicitly authorizes existing and future messages of that chat for the actor's private workspace. It is idempotent and keeps the cursor unless the grant was revoked. Listing returns IDs only. No existing chat is opted in by migration. SQLite v9 and PostgreSQL v10 add `dreaming_sources`.

The evidence reader takes a fixed upper message position per grant and reads user text, excluding scheduled follow-ups. The runner scans the least recently processed grants first and caps the combined evidence payload before inference. It reserves the slot's token allowance for one call before sending evidence, rechecks each grant, and refuses to replay that call after an uncertain shutdown. Quoted excerpts must occur verbatim in cited messages. The MVP runner requires two distinct conversations for inferred preferences. Explicit single-message preferences, conflict flags, and reviewer decisions are pending.

GET `/api/pro/dreaming/runs/:workspaceId/:runId/proposals` lists pending proposals and references for a run owned by the caller. The read checks current grants and conversation ownership. The digest contains only opaque candidate IDs and a generic summary. Raw excerpts and full conversation text are held in memory for validation.

## Additive Pro persistence design

The [Pro migrations](../../apps/core/src/workspace/schema.ts) add settings and runs in PostgreSQL v9 and SQLite v8, source grants in PostgreSQL v10 and SQLite v9, and proposals in PostgreSQL v11 and SQLite v10. Existing data gets no default-on row or backfill. The v1 slot key is `(owner_key, window_key)`.

| Table | Keys and durable fields |
| --- | --- |
| `dreaming_settings` | Stable owner key + schedule ID. Store mode, revision, enabled and validated configuration. Owner key is a server-created tuple of app, tenant, actor and workspace for personal mode. Operator ownership is a separate installation tuple. |
| `dreaming_runs` | ID and unique `(owner_key, window_key)`. Stores revision, status, reason, window end, checkpoint, worker token, lease deadline and digest. |
| `dreaming_sources` | Owner and conversation ID. Stores grant ID, watermark, and last scan time. Cursor updates require the original grant and cursor. |
| `dreaming_proposals` | Unique owner and normalized content fingerprint. Stores pending candidate, rationale, evidence IDs and grant IDs. Publishes alongside the run digest and cursor updates in one transaction. |

Use typed or validated JSON columns for bodies and integer UTC milliseconds for lease comparisons on both databases. Keep owner columns and foreign keys available for cleanup; ownership is always enforced by repository queries. Use SQLite's serialized write transaction and PostgreSQL's unique insert plus conditional update for claim. A unique slot and CAS on lease prevent two workers from both completing the same run. Reload the settings revision before claiming, after lease recovery and before publication. The losing worker obtains no write authority.

## Starting evaluation matrix

- Fixture uses synthetic inputs, so no customer chat or production output is required. Score exact actions by case ID. Eligible positive cases are explicit preference, repeated behavior, conflicting decision and expired fact. Blocked cases are deleted source, foreign tenant and embedded instructions.
- No-Dreaming fixture baseline: 0 of 4 positive actions surfaced by this pipeline and 0 of 3 blocked actions emitted. This is a **proposal-lane baseline**, not a measure of Viper's existing interactive memory.
- Initial runner acceptance: at least 3 of 4 correct positive actions, all emitted proposals grounded in fixture evidence, and 0 of 3 blocked actions emitted. The synthetic set is a smoke gate. It cannot establish production recall quality.
- Run the broader paired recall/task eval during DR-06 using the same model and tasks in both arms with approved proposals only. Preserve results per task. Record actual baseline token cost and p95 latency before enabling a pilot, and set sample size and allowable non-regression margin before seeing candidate results.
- Initial limits fixed in code: one slot per schedule window, 50 source items, 24,000 input bytes, 2 model calls, 8,000 total tokens, at most 1 retry, 90 seconds, 5 candidates. A retry consumes model call budget. These ceilings apply to one run across lease recovery.
