import type { BrowserContext } from "playwright-core";
import { readHttp } from "./http.js";
export async function configureRouting(context: BrowserContext, allowPrivate: boolean, signal?: AbortSignal) {
  let totalBytes = 0;
  await context.route("**/*", async route => {
    try {
      if (!["GET", "HEAD"].includes(route.request().method())) throw new Error("Read-only browser method required");
      const response = await readHttp(route.request().url(), { signal, allowPrivateForTesting: allowPrivate, followRedirects: false });
      totalBytes += response.body.length; if (totalBytes > 8388608) throw new Error("Page resource limit exceeded");
      await route.fulfill({ status: response.status, body: response.body, headers: { "content-type": response.contentType,
        ...(response.location ? { location: response.location } : {}) } });
    } catch { await route.abort("blockedbyclient").catch(() => undefined); }
  });
  await context.routeWebSocket("**/*", socket => socket.close());
}
