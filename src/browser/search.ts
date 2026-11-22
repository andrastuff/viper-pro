import { JSDOM } from "jsdom";
import { readHttp } from "./http.js";

export interface SearchResultItem {
  title: string;
  url: string;
  snippet: string;
}

export interface WebSearchResult {
  query: string;
  engine: string | null;
  results: SearchResultItem[];
  warnings: string[];
}

export interface WebSearchOptions {
  query: string;
  maxResults?: number | undefined;
  engine?: "auto" | "bing" | "duckduckgo" | undefined;
  site?: string | undefined;
  timeoutMs?: number | undefined;
  signal?: AbortSignal | undefined;
}

function unwrapBingUrl(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.hostname.endsWith("bing.com") && parsed.pathname.startsWith("/ck/")) {
      const uParam = parsed.searchParams.get("u") || "";
      if (uParam.startsWith("a1")) {
        const b64 = uParam.slice(2).replace(/-/g, "+").replace(/_/g, "/");
        const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
        return Buffer.from(padded, "base64").toString("utf-8");
      }
    }
  } catch {}
  return url;
}

function parseBingHtml(html: string): SearchResultItem[] {
  const dom = new JSDOM(html);
  const items = dom.window.document.querySelectorAll("li.b_algo");
  const results: SearchResultItem[] = [];
  for (const item of items) {
    const a = item.querySelector("h2 a");
    const snippetEl = item.querySelector(".b_caption p, .b_lineclamp2, .b_lineclamp3");
    const title = textOf(a);
    let url = a?.getAttribute("href") || "";
    if (url) url = unwrapBingUrl(url);
    const snippet = textOf(snippetEl);
    if (title && url.startsWith("http")) {
      results.push({ title, url, snippet });
    }
  }
  dom.window.close(); return results;
}

function textOf(element: Element | null) { return (element?.textContent || "").trim(); }
function parseDuckDuckGoHtml(html: string): SearchResultItem[] {
  const dom = new JSDOM(html);
  const items = dom.window.document.querySelectorAll(".result");
  const results: SearchResultItem[] = [];
  for (const item of items) {
    const a = item.querySelector(".result__a");
    const snippetEl = item.querySelector(".result__snippet");
    const title = (a?.textContent || "").trim();
    const url = a?.getAttribute("href") || "";
    const snippet = (snippetEl?.textContent || "").trim();
    if (title && url.startsWith("http")) {
      results.push({ title, url, snippet });
    }
  }
  dom.window.close(); return results;
}

async function searchWithEngine(engine: "bing" | "duckduckgo", query: string, timeoutMs: number, signal?: AbortSignal): Promise<SearchResultItem[]> {
  const searchUrl = engine === "bing"
    ? `https://www.bing.com/search?setlang=en&q=${encodeURIComponent(query)}`
    : `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;

  const page = await readHttp(searchUrl, { timeoutMs, signal });
  return engine === "bing" ? parseBingHtml(page.text) : parseDuckDuckGoHtml(page.text);
}

export async function webSearch(options: WebSearchOptions): Promise<WebSearchResult> {
  const query = options.site ? `site:${options.site} ${options.query}` : options.query;
  const maxResults = Math.min(20, Math.max(1, options.maxResults || 8));
  const timeoutMs = options.timeoutMs || 30_000;
  const warnings: string[] = [];

  const candidateEngines: Array<"bing" | "duckduckgo"> = options.engine && options.engine !== "auto"
    ? [options.engine]
    : ["bing", "duckduckgo"];

  for (const engine of candidateEngines) {
    try {
      const items = await searchWithEngine(engine, query, timeoutMs, options.signal);
      if (items.length > 0) {
        return {
          query: options.query,
          engine,
          results: items.slice(0, maxResults),
          warnings,
        };
      }
      warnings.push(`Engine ${engine} returned 0 results`);
    } catch (err) {
      warnings.push(`Engine ${engine} failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return { query: options.query, engine: null, results: [], warnings };
}
