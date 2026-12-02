# Telegram channel (PLAN 14.1)

A separate process that bridges a Telegram bot to Viper Pro through core's normal HTTP API. Core does not need a restart
to add or remove it.

## Setup

1. Create a bot with @BotFather and copy its token.
2. In Viper (Settings > API tokens) create an API token (`vpt_...`).
3. Add to the root `.env`:

   ```
   VIPER_TELEGRAM_BOT_TOKEN=123456:ABC...
   VIPER_TELEGRAM_VIPER_TOKEN=vpt_...
   VIPER_TELEGRAM_ALLOWED_CHAT_IDS=111111111      # comma separated; required, empty refuses everyone
   # optional
   VIPER_TELEGRAM_AUTO_CONTINUE=3                 # automatic "lanjut" per request at a confirmed run limit (0-10)
   VIPER_PRO_URL=http://127.0.0.1:4400
   ```

   Unknown your chat id? Start the gateway, message the bot: it refuses you and replies with your chat id.
4. Run: `npm --prefix apps/core run channel:telegram`

## Use

- Any text: a task for Viper (one Viper conversation per chat).
- Approvals arrive as a card with ✅ Setujui / ❌ Tolak; secret-looking arguments (password, token, api key) are masked.
- `/stop` kill switch: cancels running work, drops pending approval cards and pauses the gateway (persisted) until `/resume`.
- `/new` new conversation, `/status`, `/id`, `/help`.
- When the engine confirms a continuable limit, such as steps or tokens, the gateway continues up to
  `VIPER_TELEGRAM_AUTO_CONTINUE` times per request, then asks the user to continue manually.

## Safety

- Only allowlisted chat ids reach Viper; refusals are logged (`telegram_refused`).
- The gateway uses one Viper API token: everything runs as that account with its normal approvals and workspace.
- Button presses are checked against the chat that received the card; unknown or expired ids are refused.
- State (offset, conversations, kill switch) lives in `.viper/state/telegram.json`; updates are acknowledged before
  handling, so a crash never replays a message.
