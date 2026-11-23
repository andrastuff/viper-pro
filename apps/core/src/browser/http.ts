import http from "node:http";
import https from "node:https";
import { resolveTarget } from "./guard.js";
import { ResourceGate } from "../runtime/resource-gate.js";
import { readBody } from "./http-body.js";
const gate = new ResourceGate("Public HTTP", 8);
export interface HttpPage { url: string; status: number; contentType: string; text: string; body: Buffer; location?: string }
export interface HttpOptions { timeoutMs?: number | undefined; signal?: AbortSignal | undefined; allowPrivateForTesting?: boolean | undefined; maxBytes?: number | undefined; followRedirects?: boolean; browserLike?: boolean }
/** Public-only, DNS-pinned GET with validation BEFORE every redirect and bounded decompressed input. */
export async function readHttp(url: string, options: HttpOptions = {}): Promise<HttpPage> {
  const signal = operationSignal(options), release = gate.reserve();
  try {
    let current = url;
    for (let redirects = 0; redirects <= 5; redirects++) {
      signal.throwIfAborted();
      const target = await abortable(resolveTarget(current, options), signal); signal.throwIfAborted();
      const result = await requestPage(target, signal, options.maxBytes ?? 2097152, options.browserLike === true);
      if (!result.location) return { ...result, url: target.url.href };
      if (options.followRedirects === false) {
        const redirect = await abortable(resolveTarget(new URL(result.location, target.url).href, options), signal);
        return { ...result, url: target.url.href, location: redirect.url.href };
      }
      if (redirects === 5) throw new Error("HTTP redirect limit exceeded");
      current = new URL(result.location, target.url).href;
    }
    throw new Error("HTTP redirect limit exceeded");
  } finally { release(); }
}
function operationSignal(options: HttpOptions) {
  const timeout = options.timeoutMs ?? 30000;
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 120000) throw new Error("Invalid HTTP timeout");
  const deadline = AbortSignal.timeout(timeout);
  return options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
}
/** Search engines serve unrelated "trending" results to non-browser clients (PLAN 12.12 live check), so search asks as a browser. */
const BROWSER_HEADERS = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml", "Accept-Language": "en-US,en;q=0.9,id;q=0.8", "Accept-Encoding": "identity" };
const DEFAULT_HEADERS = { "User-Agent": "Viper-Pro/1.0", Accept: "text/html,text/plain,application/json,application/xml,*/*;q=0.5", "Accept-Encoding": "identity" };
async function requestPage(target: Awaited<ReturnType<typeof resolveTarget>>, signal: AbortSignal, maxBytes: number, browserLike = false) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 2097152) throw new Error("Invalid HTTP body bound");
  return new Promise<{ status: number; contentType: string; text: string; body: Buffer; location?: string }>((resolve, reject) => {
    const api = target.url.protocol === "https:" ? https : http;
    const req = api.get(target.url, { signal, agent: false, family: target.family,
      lookup: (_hostname, _options, callback) => callback(null, target.address, target.family),
      headers: browserLike ? BROWSER_HEADERS : DEFAULT_HEADERS }, res => {
      const status = res.statusCode ?? 0;
      if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
        const location = res.headers.location; res.destroy(); resolve({ status, contentType: "", text: "", body: Buffer.alloc(0), location }); return;
      }
      try {
        readBody(res, maxBytes).then(body => resolve({ status, contentType: String(res.headers['content-type'] ?? "text/plain"), text: body.toString("utf8"), body }), reject);
      } catch (error) { res.destroy(); reject(error); }
    });
    req.once("error", reject);
  });
}
function abortable<T>(work: Promise<T>, signal: AbortSignal) {
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason); signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}
