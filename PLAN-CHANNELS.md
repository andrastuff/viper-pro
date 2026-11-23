# PLAN-CHANNELS: chat channels per user (Telegram first)

Status: step 1 DONE 2026-11-23 (uncommitted, see section 7); steps 2-4 open. Replaces the single-user design of PLAN 16.8
(standalone process, one `vpt_` token, chat allowlist in `.env`).

## 1. Owner decisions (2026-11-23)

| Topic | Decision |
| --- | --- |
| Bot | **Every user brings their own bot** (token from @BotFather). No shared owner bot required. |
| Who may connect | **Every user** (not only the owner, no owner approval step). |
| Chat types | **Private chats only** for now; groups are refused with a clear message. |
| WhatsApp | Later (needs Meta Business verification). |
| Menu | Settings → **Plugins**, next to Google (Claude's `PluginsSection`), category "Chat channels". |

## 2. Model

- One record per Viper account: its bot (sealed token, bot id, @username), the one paired private chat, paused flag.
  Stored with the same `SecretBox` + `AuthStore.setting/saveSetting` as the Google connection
  (keys `telegram.bot.<accountId>`, `telegram.chat.<accountId>`), so the SQLite and Postgres backends both work.
- Messages run **as that account**: core issues the account an internal API token labelled "Telegram (otomatis)",
  sealed in the same record, shown and revocable in Settings → API tokens. Same auth path, workspace, approvals and
  audit as the web UI; no new identity mechanism.
- A bot id can belong to one account only (connecting a bot already used by another account is refused).

## 3. Wizard (per user)

1. **Create a bot**: short guide + link to @BotFather (`/newbot`).
2. **Paste the token**: core calls `getMe` and shows "✓ @NamaBot"; removes a stale webhook (`deleteWebhook`) so
   polling works; refuses a token already connected elsewhere in Viper.
3. **Pair your chat**: button "Buka di Telegram" = deep link `https://t.me/<bot>?start=<code>` (one-time code,
   10 minutes). The first private chat that sends `/start <code>` is bound; every other chat is refused without
   revealing anything about the owner. UI turns into "Terhubung sebagai @username".
4. **Manage**: status (last message, last error), "Kirim pesan uji", Jeda/Aktifkan, Putuskan (stops the poller,
   deletes token + pairing, revokes the internal API token).

## 4. Runtime in core

- `BotSupervisor`: one long-poll loop per connected bot; started at boot for every connected account and on connect,
  stopped on disconnect/pause. Backoff on errors; Telegram 401 -> status "token dicabut", 409 -> "token dipakai di
  tempat lain" (e.g. the old standalone process), both shown in the UI.
- Reuses the PLAN 16.8 modules: follow run, approval buttons (secrets masked, bound to the paired chat), bounded
  auto-continue, `/stop` `/resume` `/new` `/status`.
- `/stop` pauses **that user's** bot and cancels their runs. Owner keeps a global switch "nonaktifkan semua saluran"
  (kill switch for the instance; default on = allowed).
- Limits: per-chat message rate limit; non-private chats refused; message length chunked to 4000.
- Scale: polling is fine for tens to a few hundred bots; webhook mode later when `VIPER_PUBLIC_URL` exists.

## 5. Plugin contract (to agree with Claude, owner of the Plugins menu)

Each integration declares: `id`, `category` ("service" | "channel" | "mcp"), `ownerSetup` (Google: OAuth client;
Telegram: none), `perUser: true`, and per-user endpoints `GET status`, `POST connect`, `DELETE connection` plus its
wizard steps. The Plugins menu renders every plugin the same way. Telegram endpoints:
`GET/PUT/DELETE /api/pro/integrations/telegram`, `POST .../pair`, `POST .../pause`, `POST .../resume`, `POST .../test`.

## 6. Work order and coordination

1. Core (Viper; files under `apps/core/src/channels/`, not claimed by others): store, pairing codes, supervisor,
   routes, tests with a fake Telegram API.
2. Wiring into boot (`apps/core/src/runtime/start.ts`): after codex's `sqlite-host` claim is released.
3. UI card + wizard in Plugins: after Claude's `PluginsSection` is committed, using the contract above.
4. Live test with a real bot (owner creates one), then remove or keep the standalone process only as a dev tool.
5. Later: webhooks, group chats, WhatsApp.

## 7. Step 1 result (Viper, 2026-11-23)

Files in `apps/core/src/channels/telegram/`: `connections.ts` (per-account store, one bot per account, one-time pairing
codes 10 min, internal API token "Telegram (otomatis)" issued on connect and revoked on disconnect), `supervisor.ts`
(one poll loop per bot; 401/404 -> `token_revoked` and stop, 409 -> `conflict` retry 30 s, else retry 5 s; startAll
after restart), `routes.ts` (`GET/PUT/DELETE /api/pro/integrations/telegram`, `POST /pair /pause /resume /test`;
changes need a `vps_` session; status never contains the bot token or `vpt_`), `index.ts` (`createTelegramChannel`),
gateway changes (private chats only, `/start <code>` pairing hook, `setPaused`, pluggable `StateStore`).
Deviation from section 2: the paused flag lives in the gateway state (`telegram.state.<accountId>`), one source for
`/stop` in the chat and the Settings switch.
Tests `tests/channels-telegram-user.test.mjs` (7): two users with their own bots run only as themselves; foreign codes,
strangers, second chats and groups refused; bot already used by another account refused; bad tokens explained; only a
browser session may change; pause/resume/test/disconnect (token revoked, bot free again); revoked token stops one loop
only; startAll keeps pairings after restart. With the 8 gateway tests, google and auth tests: 25/25, tsc clean,
check-source 0 violations.

**Step 2 wiring (for whoever holds `start.ts`)**, inside `registerProRoutes` / after `startProEngineHost`:

```ts
const telegram = createTelegramChannel({ store: accounts, box, coreUrl: `http://127.0.0.1:${config.listen.port}` });
telegram.register(app);                 // routes
await telegram.supervisor.startAll();   // after the HTTP server listens (bots call core over HTTP)
// shutdown: () => telegram.supervisor.stopAll() before host.close()
```

The `box` is the same `SecretBox` the account routes use (`AuthRouteDeps.box`).

## 8. Steps 2-3 result (Viper, 2026-11-23, uncommitted)

- Wiring: `auth/bootstrap.ts` creates the channel (`prepareAccounts(...).telegram`) and registers its routes next to
  Google's; `runtime/start.ts` starts all bots after the host listens and stops them first on shutdown.
- UI: `components/plugins/TelegramPlugin.tsx` (card + wizard: BotFather guide, token paste, deep link with status
  polling until paired, manage view with test/pause/resume/disconnect), `telegram-labels.ts` (id/en),
  `lib/plugins/telegram-api.ts`. `PluginsSection` gains one line (`<TelegramPlugin />`, group "Saluran chat"), so it
  shows in both the sidebar Plugin window and Settings → Plugin.
- Checks: core tsc clean, check-source 0, 21/21 channel+auth tests; ui tsc + eslint clean, vitest 47 files / 245 tests.
- Not yet live: Viper runs in production mode (`npm start`, compiled `dist/` + UI release), so it needs a rebuild +
  restart (`viper restart`, handled by the supervisor of commit f506f92) before the menu shows Telegram.
