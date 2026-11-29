import type { FastifyInstance } from "fastify";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { TrustedScope } from "viper-engine";
import { createEngineClient } from "viper-engine";
import type { SecretBox } from "../../auth/crypto.js";
import type { AuthStore } from "../../auth/store.js";
import { TelegramApi } from "./api.js";
import { TelegramConnections } from "./connections.js";
import { registerTelegramRoutes } from "./routes.js";
import { BotSupervisor } from "./supervisor.js";
import { parseAutoContinue } from "../continue.js";
import { registerTelegramTools } from "./mcp.js";

export { registerTelegramTools } from "./mcp.js";

/**
 * Wiring for core (PLAN-CHANNELS step 2). Call once at startup after the HTTP server listens:
 *   const telegram = createTelegramChannel({ store, box, coreUrl: `http://127.0.0.1:${port}` });
 *   telegram.register(app); await telegram.supervisor.startAll();   // and supervisor.stopAll() on shutdown
 * Each bot talks to core over its normal HTTP API with the account's internal API token, so every message runs as
 * that user with their workspace, approvals and audit.
 */
export function createTelegramChannel(options: {
  readonly store: AuthStore; readonly box: SecretBox; readonly coreUrl: string;
  readonly env?: NodeJS.ProcessEnv; readonly channelsEnabled?: () => boolean;
}) {
  const env = options.env ?? process.env;
  const connections = new TelegramConnections(options.store, options.box);
  const supervisor = new BotSupervisor({
    connections,
    apiFor: token => new TelegramApi(token),
    clientFor: viperToken => createEngineClient({ baseUrl: options.coreUrl, getToken: async () => viperToken }),
    maxAutoContinue: parseAutoContinue(env.VIPER_TELEGRAM_AUTO_CONTINUE),
    followupsFor: async (viperToken, conversationId) => {
      const response = await fetch(`${options.coreUrl}/api/pro/followups?conversationId=${encodeURIComponent(conversationId)}`, { headers: { authorization: `Bearer ${viperToken}` } });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json() as { followups: { runId: string | null; phase: "pending" | "running"; dueAt: string; prompt: string }[] };
      return data.followups;
    },
    modelFor: async (viperToken, choice) => {
      const headers = { authorization: `Bearer ${viperToken}`, "content-type": "application/json" };
      const read = async () => {
        const response = await fetch(`${options.coreUrl}/api/v1/models`, { headers });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return await response.json() as { current: { provider: string; model: string }; providers: { id: string; models: { id: string }[] }[] };
      };
      const catalog = await read();
      if (!choice) {
        const lines = catalog.providers.map(p => `${p.id}: ${p.models.slice(0, 6).map(m => m.id).join(", ")}`);
        return [`🤖 Model aktif: ${catalog.current.provider}/${catalog.current.model}`, ...lines, "Ganti: /model <model> atau /model <provider>/<model>"].join("\n");
      }
      const [first, ...rest] = choice.split("/");
      const known = catalog.providers.find(p => p.id === first && rest.length > 0);
      const provider = known ? known.id : catalog.providers.find(p => p.models.some(m => m.id === choice))?.id;
      const model = known ? rest.join("/") : choice;
      if (!provider || !catalog.providers.find(p => p.id === provider)!.models.some(m => m.id === model)) return `Model "${choice}" tidak ada di katalog. Ketik /model untuk daftar.`;
      const response = await fetch(`${options.coreUrl}/api/v1/models`, { method: "POST", headers, body: JSON.stringify({ provider, model }) });
      return response.ok ? `✅ Model diganti ke ${provider}/${model} (berlaku untuk run berikutnya).` : `Gagal mengganti model (HTTP ${response.status}).`;
    },
    usageFor: async viperToken => {
      const response = await fetch(`${options.coreUrl}/api/v1/usage?days=7`, { headers: { authorization: `Bearer ${viperToken}` } });
      if (!response.ok) return `Gagal mengambil usage (HTTP ${response.status}).`;
      const data = await response.json() as { days: number; models: { model: string; calls: number; inputTokens: number; outputTokens: number; cacheHitRatio: number | null }[];
        total: { calls: number; inputTokens: number; outputTokens: number } };
      const lines = data.models.slice(0, 5).map(m => `• ${m.model}: ${m.calls} call, in ${m.inputTokens}, out ${m.outputTokens}, cache ${m.cacheHitRatio === null ? "-" : Math.round(m.cacheHitRatio * 100) + "%"}`);
      return [`📊 Usage ${data.days} hari terakhir`, `Total: ${data.total.calls} call, in ${data.total.inputTokens}, out ${data.total.outputTokens}`, ...lines].join("\n");
    },
  });
  return {
    connections, supervisor,
    register: (app: FastifyInstance) => registerTelegramRoutes(app, { store: options.store, connections, supervisor,
      adminFor: token => new TelegramApi(token), ...(options.channelsEnabled ? { channelsEnabled: options.channelsEnabled } : {}) }),
    registerMcp: (server: McpServer, scope?: TrustedScope) => registerTelegramTools(server,
      { connections, supervisor, store: options.store, ...(options.channelsEnabled ? { channelsEnabled: options.channelsEnabled } : {}) }, scope),
  };
}
