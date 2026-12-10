// Telegram channel for Viper Pro (PLAN 14.1): a separate process that talks to core over its normal HTTP API with an
// API token, so it can be started, stopped and restarted independently of core.
//   npm --prefix apps/core run channel:telegram
// Env (root .env): VIPER_TELEGRAM_BOT_TOKEN (from @BotFather), VIPER_TELEGRAM_ALLOWED_CHAT_IDS (comma separated, required),
// VIPER_TELEGRAM_VIPER_TOKEN (a Viper API token "vpt_..." from Settings > API tokens), optional VIPER_PRO_URL,
// VIPER_TELEGRAM_AUTO_CONTINUE (0-10, default 3).
import "../../runtime/quiet-warnings.js"; // first: hides the node:sqlite ExperimentalWarning
import path from "node:path";
import { TelegramApi } from "./api.js";
import { TelegramGateway } from "./gateway.js";
import { GatewayStateStore } from "./state.js";
import { parseAutoContinue } from "../continue.js";
import { appRoot } from "../../config/app-root.js";
import { APPROVAL_MODE_ROUTE, type ApprovalMode } from "../../auth/approval-mode.js";
import { createTelegramClient } from "./core-client.js";
import { telegramWebUrl } from "./controls.js";

export function parseTelegramConfig(env: NodeJS.ProcessEnv) {
  const required = (name: string) => { const value = env[name]?.trim(); if (!value) throw new Error(`${name} is required`); return value; };
  const allowed = required("VIPER_TELEGRAM_ALLOWED_CHAT_IDS").split(",").map(value => value.trim()).filter(Boolean);
  if (!allowed.length || allowed.some(value => !/^-?\d{1,20}$/.test(value))) throw new Error("VIPER_TELEGRAM_ALLOWED_CHAT_IDS must list numeric chat ids");
  const viperToken = required("VIPER_TELEGRAM_VIPER_TOKEN");
  if (!viperToken.startsWith("vpt_")) throw new Error("VIPER_TELEGRAM_VIPER_TOKEN must be a Viper API token (vpt_...) from Settings");
  return Object.freeze({
    botToken: required("VIPER_TELEGRAM_BOT_TOKEN"), viperToken, allowedChats: new Set(allowed.map(Number)),
    baseUrl: env.VIPER_PRO_URL?.trim() || `http://127.0.0.1:${env.VIPER_PRO_PORT?.trim() || "4400"}`,
    webUrl: telegramWebUrl(env),
    maxAutoContinue: parseAutoContinue(env.VIPER_TELEGRAM_AUTO_CONTINUE),
    stateFile: path.join(appRoot(env), ".viper", "state", "telegram.json"),
  });
}

async function main() {
  const config = parseTelegramConfig(process.env);
  const client = createTelegramClient(config.baseUrl, config.viperToken);
  const gateway = await new TelegramGateway({ api: new TelegramApi(config.botToken), client, store: new GatewayStateStore(config.stateFile),
    allowedChats: config.allowedChats, maxAutoContinue: config.maxAutoContinue,
    ...(config.webUrl ? { webUrl: config.webUrl } : {}), readApprovalMode: signal => legacyApprovalMode(config, signal) }).init();
  const lifetime = new AbortController();
  const stop = () => { lifetime.abort(); };
  process.on("SIGINT", stop); process.on("SIGTERM", stop);
  console.log(JSON.stringify({ event: "telegram_gateway_started", core: config.baseUrl, chats: config.allowedChats.size, autoContinue: config.maxAutoContinue }));
  while (!lifetime.signal.aborted) {
    try { await gateway.poll(25, lifetime.signal); } catch (error) {
      if (lifetime.signal.aborted) break;
      console.log(JSON.stringify({ event: "telegram_poll_failed", error: error instanceof Error ? error.message.slice(0, 200) : "unknown" }));
      await new Promise(resolve => setTimeout(resolve, 5000));
    }
  }
  await gateway.close();
}

async function legacyApprovalMode(config: ReturnType<typeof parseTelegramConfig>, stop?: AbortSignal): Promise<ApprovalMode> {
  const timeout = AbortSignal.timeout(5_000);
  const signal = stop ? AbortSignal.any([stop, timeout]) : timeout;
  const response = await fetch(`${config.baseUrl.replace(/\/$/, "")}${APPROVAL_MODE_ROUTE}`, {
    headers: { authorization: `Bearer ${config.viperToken}` }, redirect: "error", signal,
  });
  if (!response.ok) return "ask";
  const status = await response.json() as { mode?: unknown };
  return status?.mode === "always_allow" ? "always_allow" : "ask";
}

if (process.argv[1] && /channels[\\/]telegram[\\/]main\.(ts|js)$/.test(process.argv[1])) {
  main().catch(error => { console.error(JSON.stringify({ event: "telegram_gateway_failed", error: error instanceof Error ? error.message : String(error) })); process.exit(1); });
}
