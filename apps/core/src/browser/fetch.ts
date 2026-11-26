import { checkUrl } from "./guard.js";
import { extractPageContent } from "./extract.js";
import type { ExtractedContent } from "./extract.js";
import { getSharedBrowserPool } from "./pool.js";
import { readHttp } from "./http.js";

const DEFAULT_TIMEOUT_MS = 30_000;

export interface BrowserFetchOptions {
  url: string;
  format?: "markdown" | "text" | "html-outline" | undefined;
  selector?: string | undefined;
  offset?: number | undefined;
  maxChars?: number | undefined;
  query?: string | undefined;
  renderJs?: boolean | undefined;
  timeoutMs?: number | undefined;
  allowPrivateForTesting?: boolean | undefined;
  signal?: AbortSignal | undefined;
}

export interface BrowserFetchResult {
  url: string;
  finalUrl: string;
  status: number;
  title: string;
  fetchedAt: number;
  contentType: string;
  content: ExtractedContent;
  links?: Array<{ text: string; url: string }> | undefined;
  warnings: string[];
}

async function fastHttpFetch(url: string, timeoutMs: number, signal?: AbortSignal): Promise<{ finalUrl: string; status: number; contentType: string; html: string }> {
  const result = await readHttp(url, { timeoutMs, signal });
  return { finalUrl: result.url, status: result.status, contentType: result.contentType, html: result.text };
}

async function renderedBrowserFetch(url: string, timeoutMs: number, allowPrivate: boolean, signal?: AbortSignal): Promise<{ finalUrl: string; status: number; contentType: string; html: string; links: Array<{ text: string; url: string }> }> {
  const pool = getSharedBrowserPool();
  return pool.withPage(async page => {
    const resp = await page.goto(url, { timeout: timeoutMs, waitUntil: "domcontentloaded" });
    try {
      await page.waitForLoadState("networkidle", { timeout: Math.min(5000, timeoutMs) });
    } catch {
      // Ignore networkidle timeout, domcontentloaded is enough
    }
    const finalUrl = page.url();
    await checkUrl(finalUrl, { allowPrivateForTesting: allowPrivate });

    const html = await page.content(); if (Buffer.byteLength(html) > 1048576) throw new Error("Rendered HTML exceeds size limit");
    const rawLinks = await page.$$eval("a[href]", els => els.slice(0, 80).map(a => ({ text: (a.textContent || "").trim().slice(0, 80), url: a.getAttribute("href") || "" })));
    const links = rawLinks.filter(l => l.url.startsWith("http")).slice(0, 40);
    return { finalUrl, status: resp ? resp.status() : 200, contentType: "text/html", html, links };
  }, { signal, allowPrivateForTesting: allowPrivate });
}

export async function browserFetch(options: BrowserFetchOptions): Promise<BrowserFetchResult> {
  const fetchResult = await fetchPage(options), warnings: string[] = [];
  const content = extractPageContent(fetchResult.html, fetchResult.finalUrl, {
    offset: options.offset, maxChars: options.maxChars, format: options.format, query: options.query,
  });
  return { url: options.url, finalUrl: fetchResult.finalUrl, status: fetchResult.status, title: content.title,
    fetchedAt: Date.now(), contentType: fetchResult.contentType, content, ...(fetchResult.links ? { links: fetchResult.links } : {}), warnings };
}
export async function fetchPage(options: BrowserFetchOptions) {
  const safeUrl = await checkUrl(options.url, { allowPrivateForTesting: options.allowPrivateForTesting });
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;

  let fetchResult: { finalUrl: string; status: number; contentType: string; html: string; links?: Array<{ text: string; url: string }> | undefined };
  if (options.renderJs) {
    fetchResult = await renderedBrowserFetch(safeUrl, timeoutMs, !!options.allowPrivateForTesting, options.signal);
  } else {
    if (options.allowPrivateForTesting) {
      const response = await readHttp(safeUrl, { timeoutMs, signal: options.signal, allowPrivateForTesting: true });
      fetchResult = { finalUrl: response.url, status: response.status, contentType: response.contentType, html: response.text };
    } else fetchResult = await fastHttpFetch(safeUrl, timeoutMs, options.signal);
  }

  return fetchResult;
}
