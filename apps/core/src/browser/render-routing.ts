import type { BrowserContext } from "playwright-core";
import { readHttp, type HttpPage } from "./http.js";

/**
 * Every request of a rendered page goes through readHttp (SSRF guard, DNS pinning, size bounds). readHttp shares a
 * process-wide gate of 8 concurrent requests that refuses the 9th instead of waiting, while a normal page asks for
 * dozens of images, fonts and scripts at once: duluin.com lost 37 of ~45 resources (ERR_BLOCKED_BY_CLIENT) and the
 * screenshot came out as an empty background. A page now queues its requests (at most PAGE_CONCURRENCY at a time,
 * leaving room for other tools) and waits for a free slot instead of failing.
 */
const PAGE_CONCURRENCY = 6;
const SLOT_WAIT_MS = 20_000;
const PAGE_RESOURCE_LIMIT_BYTES = Number(process.env.VIPER_BROWSER_PAGE_MAX_BYTES) || 33554432;

export async function configureRouting(context: BrowserContext, allowPrivate: boolean, signal?: AbortSignal) {
  let totalBytes = 0;
  const queue = pageQueue(PAGE_CONCURRENCY);
  await context.route("**/*", async route => {
    try {
      if (!["GET", "HEAD"].includes(route.request().method())) throw new Error("Read-only browser method required");
      const response = await queue(() => readWhenFree(route.request().url(), allowPrivate, signal));
      totalBytes += response.body.length;
      if (totalBytes > PAGE_RESOURCE_LIMIT_BYTES) {
        throw new Error(`Page resource limit exceeded (${(totalBytes / 1048576).toFixed(2)} MB > ${(PAGE_RESOURCE_LIMIT_BYTES / 1048576).toFixed(0)} MB)`);
      }
      await route.fulfill({ status: response.status, body: response.body, headers: { "content-type": response.contentType,
        ...(response.location ? { location: response.location } : {}) } });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      if (process.env.DEBUG_BROWSER || reason.includes("limit exceeded") || reason.includes("Read-only browser method")) {
        console.warn(JSON.stringify({ event: "viper_browser_resource_blocked", url: route.request().url().slice(0, 150), reason }));
      }
      await route.abort("blockedbyclient").catch(() => undefined);
    }
  });
  await context.routeWebSocket("**/*", socket => socket.close());
}

/** readHttp, retried while the shared HTTP gate is full (other errors fail at once). */
async function readWhenFree(url: string, allowPrivate: boolean, signal?: AbortSignal): Promise<HttpPage> {
  const deadline = Date.now() + SLOT_WAIT_MS;
  for (let attempt = 0; ; attempt += 1) {
    try { return await readHttp(url, { signal, allowPrivateForTesting: allowPrivate, followRedirects: false }); }
    catch (error) {
      const full = error instanceof Error && error.message.endsWith("limit reached");
      if (!full || Date.now() > deadline || signal?.aborted) throw error;
      await new Promise(resolve => setTimeout(resolve, Math.min(400, 25 * 2 ** Math.min(attempt, 4))));
    }
  }
}

/** Runs at most `limit` tasks at a time, in arrival order. */
function pageQueue(limit: number) {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (running >= limit) await new Promise<void>(resolve => waiting.push(resolve));
    running += 1;
    try { return await task(); }
    finally { running -= 1; waiting.shift()?.(); }
  };
}
