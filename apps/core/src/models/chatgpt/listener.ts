import { createServer, type Server, type IncomingMessage, type ServerResponse } from "node:http";
import { beginAuthorization, exchangeAuthorization, validateCallback, validState, type PendingAuthorization } from "./oauth.js";

type Connected = Awaited<ReturnType<typeof exchangeAuthorization>>;
const MAX_URL = 8192;

/** One local, short-lived OAuth attempt. No token is ever returned to the browser. */
export async function startChatGptLogin(hostId: string, onConnected: (result: Connected) => Promise<void>, clientId?: string) {
  let pending: PendingAuthorization | undefined;
  let processing = false;
  let state: "waiting" | "connected" | "failed" = "waiting";
  const server = createServer((req, reply) => { void handle(req, reply); });
  const timer = setTimeout(() => { state = "failed"; server.close(); }, 5 * 60_000);
  timer.unref();
  await listen(server);
  const address = server.address();
  if (!address || typeof address === "string") { clearTimeout(timer); server.close(); throw new Error("OAuth listener unavailable"); }
  const authorization = beginAuthorization(hostId, address.port, clientId);
  pending = authorization.pending;

  async function handle(req: IncomingMessage, reply: ServerResponse) {
    reply.setHeader("Cache-Control", "no-store");
    if (invalidRequest(req, processing) || !pending) return send(reply, 400, "Invalid request");
    const url = new URL(req.url!, "http://127.0.0.1");
    if (url.pathname !== "/auth/callback") return send(reply, 404, "Not found");
    if (url.searchParams.has("error") && validState(pending, url.searchParams)) {
      state = "failed"; clearTimeout(timer); server.close();
      return send(reply, 400, "Authorization declined. Return to Viper.");
    }
    try { validateCallback(pending, url.searchParams); }
    catch { return send(reply, 400, "Authorization failed or expired. Return to Viper and retry."); }
    processing = true;
    let stage = "token_exchange";
    try {
      const connected = await exchangeAuthorization(pending, url.searchParams);
      stage = "save_connection";
      await onConnected(connected);
      state = "connected";
      send(reply, 200, "ChatGPT connected. You may close this window and return to Viper.");
    } catch {
      console.error(JSON.stringify({ event: "chatgpt_authorization_failed", stage }));
      state = "failed"; send(reply, 400, "Authorization could not be completed. Return to Viper and retry.");
    }
    finally { clearTimeout(timer); server.close(); }
  }

  return { url: authorization.url, status: () => state, close: () => { clearTimeout(timer); server.close(); } };
}

function invalidRequest(req: IncomingMessage, processing: boolean) {
  return req.method !== "GET" || !req.url || req.url.length > MAX_URL || processing;
}

function send(reply: ServerResponse, status: number, message: string) {
  reply.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff" });
  reply.end(message);
}

async function listen(server: Server) {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => { server.off("error", reject); resolve(); });
  });
}
