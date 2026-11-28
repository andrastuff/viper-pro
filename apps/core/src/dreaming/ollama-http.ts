import { Agent as HttpAgent, request as httpRequest } from "node:http";
import { Agent as HttpsAgent, request as httpsRequest } from "node:https";
import { readBody } from "../browser/http-body.js";
import { compatibleBaseUrl, type ModelEnvironment } from "../models/providers.js";
import { DreamingExtractionError } from "./personal-runner.js";

const agents = { http: new HttpAgent(), https: new HttpsAgent() };
const maxResponseBytes = 64 * 1024;

export function dreamingOllamaOrigin(env: ModelEnvironment) {
  try {
    const url = new URL(compatibleBaseUrl("ollama", env));
    if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return null;
    if (url.pathname !== "/" && url.pathname !== "/v1") return null;
    // Numeric loopback keeps the request independent of DNS, hosts files, and proxy environment variables.
    if (url.hostname === "localhost") url.hostname = "127.0.0.1";
    return url.origin;
  } catch { return null; }
}

async function readJson(response: Parameters<typeof readBody>[0]): Promise<unknown> {
  if (response.statusCode !== 200) {
    response.destroy();
    throw new DreamingExtractionError("provider_unavailable");
  }
  const body = await readBody(response, maxResponseBytes);
  try { return JSON.parse(body.toString("utf8")) as unknown; }
  catch { throw new DreamingExtractionError("invalid_output"); }
}

export function ollamaJson(origin: string, path: "/api/version" | "/api/generate", signal: AbortSignal, body?: unknown) {
  const url = new URL(path, origin);
  const scheme = url.protocol === "https:" ? "https" : "http";
  const send = scheme === "https" ? httpsRequest : httpRequest;
  const payload = body === undefined ? undefined : JSON.stringify(body);
  const headers = payload === undefined ? undefined :
    { "content-type": "application/json", "content-length": Buffer.byteLength(payload) };
  return new Promise<unknown>((resolve, reject) => {
    const request = send(url, { signal, agent: agents[scheme], method: payload === undefined ? "GET" : "POST", headers },
      response => { void readJson(response).then(resolve, reject); });
    request.once("error", reject);
    request.end(payload);
  });
}
