# Dreaming DR-00 implementation contract

Start with [the phased plan](../../PLAN-AI-DREAMING.md), then use [the versioned schemas](../../apps/core/src/dreaming/contracts.ts), [the access gate](../../apps/core/src/dreaming/access.ts), and [the synthetic fixture](../../apps/core/tests/fixtures/dreaming/baseline.json) as the implementation fixtures. This contract only covers the private proposal and installation audit paths. The feature stays off until the worker and user-facing consent workflow are ready.

## API and ownership

- GET and PUT `/api/pro/dreaming/settings/:workspaceId` operate on personal settings. A missing row returns a disabled revision-zero snapshot. PUT accepts the strict settings shape, with `revision` as the expected revision, then returns the next revision. Return 409 on conflict and 404 when the caller cannot access the requested workspace.
- GET and PUT `/api/pro/operator/dreaming/settings` use operator settings and identical revision rules. The server chooses the app installation scope. A non-operator cannot list or mutate these settings or see audit digests.
- List runs in stable `(updatedAt, id)` order with cursor pagination. Return one run or digest by ID only after ownership is resolved. Request scope never comes from an untrusted actor/tenant field. Personal GET results cannot include installation rows.
- Personal enablement requires workspace read access, explicit opt-in and a consent record for an exact provider/model with background permission and a hard output limit. Audit v1 works without a provider and without chat or private evidence.
- Recheck workspace membership, source ownership, consent and model availability before execution and publication. A workload that loses authorization must publish no new candidate or digest with protected data. Proposal approval belongs to the existing review surfaces and rechecks evidence ownership and revision.

The worker starts with the configured model gateways; no Dreaming provider environment toggle is required. Personal Dreaming remains disabled until enabled by an authenticated user for their private workspace. Saving enabled settings probes the selected model with synthetic data under that user's scope, checks its structured response and consumes provider quota; it does not send conversation history. A failed probe does not save the change. Individual conversations require explicit grants. Ollama uses its native adapter only with a valid loopback origin.

The adapter requires a direct loopback Ollama 0.31.1 or newer. It uses the native generate endpoint with an explicit `:local` model suffix and does not follow redirects or use an HTTP proxy. This version of Ollama checks the local suffix before forwarding cloud models. The adapter uses raw prompts, limits evidence bytes before sending, passes `num_ctx` and `num_predict`, and disables context shifting and truncation. It rejects incomplete output, model mismatches, and missing or excessive token counts. [Ollama Generate API](https://docs.ollama.com/api/generate) · [Local model handling in Ollama 0.31.1](https://raw.githubusercontent.com/ollama/ollama/v0.31.1/server/routes.go)

The optional live smoke runs `tests/dreaming-ollama.test.mjs` with `VIPER_TEST_DREAMING_OLLAMA_ORIGIN` set to a test instance that already has `qwen2.5:3b-instruct-q4_0`. It uses a single synthetic project fact and requires a grounded citation. The full fixture and paired recall evaluation are still pending.

The gateway adapter supports Viper's configured providers, including Antigravity and ChatGPT, using the selected account's existing credentials and model. The adapter sends authorized evidence to the selected provider, sets an output limit, bounds prompt bytes before dispatch, and checks usage after the response. Because provider tokenization is not available before dispatch, the total token threshold is verified after inference. A successful probe does not guarantee later provider availability or model quality.

An opt-in live test in `tests/dreaming-antigravity-live.test.mjs` uses the owner's connected account and sends one synthetic project fact. Set `VIPER_TEST_DREAMING_ANTIGRAVITY=true` to run it. It checks provider token usage and validates the returned citation. One live run passed on 28 November 2026. The full fixture and paired recall evaluation remain pending.

The runtime applies each provider's evidence budget independently when multiple adapters are configured. Provider usage must contain nonnegative integer counters that are consistent with the reported total before any proposal can be published.

The scheduler visits enabled personal settings in indexed batches of eight and polls every 15 seconds. It gives priority to queued, running, and dependent agent runs for the actor. Recent paused activity contributes to the idle window without blocking forever. Closing the host aborts and awaits the worker before closing the database. Each slot keeps its original deadline on restart.

DR-02 source opt-in uses `GET /api/pro/dreaming/sources/:workspaceId` (optional `limit` and `after`), and PUT/DELETE on the same path with `/:conversationId`. PUT explicitly authorizes existing and future messages of that chat for the actor's private workspace. It is idempotent and keeps the cursor unless the grant was revoked. Listing returns IDs only. No existing chat is opted in by migration. SQLite v9 and PostgreSQL v10 add `dreaming_sources`.

The evidence reader takes a fixed upper message position per grant and reads user text, excluding scheduled follow-ups. The runner scans the least recently processed grants first and caps the combined evidence payload before inference. It reserves the slot's token allowance for one call before sending evidence, rechecks each grant, and refuses to replay that call after an uncertain shutdown. Quoted excerpts must occur verbatim in cited messages. Inferred preferences require two conversations, while model-labeled explicit preferences require direct quoted evidence and review. Conflict flags require two citations and stale flags require a past expiry. Model classification and inferred expiry remain subject to reviewer judgment.

GET `/api/pro/dreaming/runs/:workspaceId/:runId/proposals` lists pending proposals and references for a run owned by the caller. The read checks current grants and conversation ownership. The digest contains only opaque candidate IDs and a generic summary. Raw excerpts and full conversation text are held in memory for validation.

The settings UI resolves the caller's private workspace using GET `/api/pro/dreaming/workspace`, saves provider settings explicitly, and lets the user grant and revoke individual conversations. It names Google as the recipient for Antigravity. GET `/api/pro/dreaming/runs/:workspaceId/:runId/proposals/:proposalId/evidence` returns redacted user messages only while their source grants remain valid, so reviewers can inspect evidence before deciding.

POST `/api/pro/dreaming/runs/:workspaceId/:runId/proposals/:proposalId/reject` accepts the expected candidate revision and an optional reason. The authenticated owner and current grants are checked before writing. The compare-and-set makes concurrent decisions on the same revision mutually exclusive, increments the revision, and records the decision, reviewer and time. Identical rejected evidence remains suppressed. A new message ID permits a new proposal while preserving the earlier decision.

POST `/api/pro/dreaming/runs/:workspaceId/:runId/proposals/:proposalId/accept` takes the expected revision. Facts, decisions, lessons and pitfalls also require project and title. The transaction locks the candidate, source grants, conversations, workspace and referenced messages before creating project memory through the regular memory validation path. Existing titles produce a conflict instead of an overwrite. Preferences use the Engine's user-memory authoring path on the same database transaction and do not require project or title. The stored review references the resulting memory ID.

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
- Live synthetic evaluations on 28 November 2026 used Gemini 2.5 Flash. The initial run surfaced 2 of 4 positive cases with 3 grounded drafts and 752 tokens. After adding conflict, expiry and explicit-preference handling, a stricter category-aware run surfaced 3 of 4 with 4 grounded drafts and 1,036 tokens. Another run failed validation because a conflict had only one citation. Scoped source filtering excluded the three blocked cases before each call. These small samples do not establish reliability or downstream recall.
- Initial limits fixed in code: one slot per schedule window, 50 source items, 24,000 input bytes, 2 model calls, 8,000 total tokens, at most 1 retry, 90 seconds, 5 candidates. A retry consumes model call budget. These ceilings apply to one run across lease recovery.
