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
    ? `https://www.bing.com/search?q=${encodeURIComponent(query)}&form=QBLH&cc=US`
    : `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;

  const page = await readHttp(searchUrl, { timeoutMs, signal, browserLike: true });
  return engine === "bing" ? parseBingHtml(page.text) : parseDuckDuckGoHtml(page.text);
}

const STOPWORDS = new Set(["the", "a", "an", "of", "and", "or", "to", "in", "for", "on", "is", "what", "how", "yang", "dan", "di", "ke", "dari", "apa", "itu", "cara"]);

export function queryTerms(query: string): string[] {
  return [...new Set(query.toLowerCase().replace(/site:\S+/g, " ").split(/[^\p{L}\p{N}]+/u)
    .filter(term => term.length > 1 && !STOPWORDS.has(term)))];
}

/** Share of results whose title, snippet or URL contains at least half of the query terms (0..1). */
export function relevanceScore(query: string, items: readonly SearchResultItem[]): number {
  const terms = queryTerms(query);
  if (!terms.length || !items.length) return items.length ? 1 : 0;
  const need = Math.max(1, Math.ceil(terms.length / 2));
  const hits = items.filter(item => {
    const text = `${item.title} ${item.snippet} ${item.url}`.toLowerCase();
    return terms.filter(term => text.includes(term)).length >= need;
  }).length;
  return hits / items.length;
}

const MIN_RELEVANCE = 0.3;

interface ScoredResult { engine: "bing" | "duckduckgo"; items: SearchResultItem[]; score: number }

function resolveEngines(engine?: "auto" | "bing" | "duckduckgo"): Array<"bing" | "duckduckgo"> {
  if (engine && engine !== "auto") return [engine];
  return ["bing", "duckduckgo"];
}

async function tryEngine(engine: "bing" | "duckduckgo", query: string, userQuery: string, maxResults: number, timeoutMs: number, signal?: AbortSignal): Promise<{ ok: true; scored: ScoredResult } | { ok: false; warning: string }> {
  try {
    const raw = await searchWithEngine(engine, query, timeoutMs, signal);
    const items = raw.slice(0, maxResults);
    if (!items.length) return { ok: false, warning: `Engine ${engine} returned 0 results` };
    return { ok: true, scored: { engine, items, score: relevanceScore(userQuery, items) } };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const blocked = /altnames|certificate/i.test(message) ? " (the network appears to block or redirect this engine)" : "";
    return { ok: false, warning: `Engine ${engine} failed${blocked}: ${message}` };
  }
}

export async function webSearch(options: WebSearchOptions): Promise<WebSearchResult> {
  const query = options.site ? `site:${options.site} ${options.query}` : options.query;
  const maxResults = Math.min(20, Math.max(1, options.maxResults || 8));
  const timeoutMs = options.timeoutMs || 30_000;
  const warnings: string[] = [];

  let best: ScoredResult | null = null;
  for (const engine of resolveEngines(options.engine)) {
    const res = await tryEngine(engine, query, options.query, maxResults, timeoutMs, options.signal);
    if (!res.ok) { warnings.push(res.warning); continue; }
    if (res.scored.score >= MIN_RELEVANCE) return { query: options.query, engine: res.scored.engine, results: res.scored.items, warnings };
    warnings.push(`Engine ${engine} results look unrelated to the query (relevance ${res.scored.score.toFixed(2)})`);
    if (!best || res.scored.score > best.score) best = res.scored;
  }

  return fallback(options.query, best, warnings);
}

/** Low relevance is returned with a warning; results sharing no query term at all are junk and are dropped. */
function fallback(query: string, best: ScoredResult | null, warnings: string[]): WebSearchResult {
  if (best && sharesAnyTerm(query, best.items)) {
    warnings.push("low relevance: results may not match the query; refine it, add site:, or fetch a known URL directly");
    return { query, engine: best.engine, results: best.items, warnings };
  }
  if (best) warnings.push("no relevant results: rephrase with more specific terms, add site:<domain>, or browser_fetch a known URL");
  return { query, engine: null, results: [], warnings };
}

export function sharesAnyTerm(query: string, items: readonly SearchResultItem[]): boolean {
  const terms = queryTerms(query);
  return items.some(item => { const text = `${item.title} ${item.snippet} ${item.url}`.toLowerCase(); return terms.some(term => text.includes(term)); });
}
