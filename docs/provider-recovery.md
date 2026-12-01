# Provider failure recovery

Model adapters classify provider failures into engine model failure codes. A rejected OAuth refresh with the standardized `invalid_grant` code is `authentication_required`; Viper does not retry it as a network outage. The user must reconnect the affected ChatGPT or Antigravity account. Other HTTP 400 refresh errors remain separate and do not automatically imply a revoked token.

The engine retains the safe failure category in the durable terminal event and failed-run snapshot. The public projection uses an allowlist and never exposes provider error descriptions. The chat UI displays guidance for authentication, permission, rate limits, timeouts, transport failures, invalid responses, and unsupported requests. An old engine or old run without the category falls back to a generic message.

Transient failures can be retried by the engine; authentication and permission failures are not. When a model remains unavailable after retries, the engine may preserve work and return an explanatory assistant message. A workspace policy denial requires changing the applicable provider or organization settings; reconnecting alone does not grant access.

Regression coverage: `apps/core/tests/provider-recovery.test.mjs` uses an isolated local HTTP endpoint and fixture credentials for OAuth rejection and successful refresh; engine SQLite durable tests reopen the database and check event and snapshot projections; UI driver tests exercise terminal events and snapshot recovery. These tests do not revoke real credentials or establish that live provider policies permit access.
