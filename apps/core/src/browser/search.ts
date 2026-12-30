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
  engine?: "auto" | "bing" | "duckduckgo" | "wikipedia" | "brave" | "tavily" | "searxng" | undefined;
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

export function parseWikipediaJson(jsonText: string): SearchResultItem[] {
  const parsed = JSON.parse(jsonText) as { query?: { search?: Array<{ title?: string; snippet?: string; pageid?: number }> } };
  const rows = parsed?.query?.search;
  if (!Array.isArray(rows)) return [];
  const results: SearchResultItem[] = [];
  for (const row of rows) {
    const title = typeof row.title === "string" ? row.title.trim() : "";
    if (!title) continue;
    const rawSnippet = typeof row.snippet === "string" ? row.snippet : "";
    const snippet = rawSnippet
      .replace(/<[^>]+>/g, "")
      .replace(/&quot;/g, "\"")
      .replace(/&#039;/g, "'")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .trim();
    const url = `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`;
    results.push({ title, url, snippet });
  }
  return results;
}

export function parseBraveJson(jsonText: string): SearchResultItem[] {
  const parsed = JSON.parse(jsonText) as { web?: { results?: Array<{ title?: string; url?: string; description?: string }> } };
  const rows = parsed?.web?.results;
  if (!Array.isArray(rows)) return [];
  return rows
    .filter((r) => typeof r.title === "string" && typeof r.url === "string" && r.url.startsWith("http"))
    .map((r) => ({ title: r.title!.trim(), url: r.url!.trim(), snippet: typeof r.description === "string" ? r.description.trim() : "" }));
}

export function parseTavilyJson(jsonText: string): SearchResultItem[] {
  const parsed = JSON.parse(jsonText) as { results?: Array<{ title?: string; url?: string; content?: string }> };
  const rows = parsed?.results;
  if (!Array.isArray(rows)) return [];
  return rows
    .filter((r) => typeof r.title === "string" && typeof r.url === "string" && r.url.startsWith("http"))
    .map((r) => ({ title: r.title!.trim(), url: r.url!.trim(), snippet: typeof r.content === "string" ? r.content.trim() : "" }));
}

export function parseSearxngJson(jsonText: string): SearchResultItem[] {
  const parsed = JSON.parse(jsonText) as { results?: Array<{ title?: string; url?: string; content?: string }> };
  const rows = parsed?.results;
  if (!Array.isArray(rows)) return [];
  return rows
    .filter((r) => typeof r.title === "string" && typeof r.url === "string" && r.url.startsWith("http"))
    .map((r) => ({ title: r.title!.trim(), url: r.url!.trim(), snippet: typeof r.content === "string" ? r.content.trim() : "" }));
}

type SearchEngine = "bing" | "duckduckgo" | "wikipedia" | "brave" | "tavily" | "searxng";

async function braveSearch(query: string, maxResults: number, deadline: AbortSignal): Promise<SearchResultItem[]> {
  const key = process.env.VIPER_BRAVE_SEARCH_API_KEY?.trim();
  if (!key) throw new Error("VIPER_BRAVE_SEARCH_API_KEY is not configured");
  const res = await fetch(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${maxResults}`, {
    headers: { Accept: "application/json", "X-Subscription-Token": key },
    signal: deadline,
  });
  if (!res.ok) throw new Error(`Brave API HTTP ${res.status}`);
  return parseBraveJson(await res.text());
}

async function tavilySearch(query: string, maxResults: number, deadline: AbortSignal): Promise<SearchResultItem[]> {
  const key = process.env.VIPER_TAVILY_API_KEY?.trim();
  if (!key) throw new Error("VIPER_TAVILY_API_KEY is not configured");
  const res = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ api_key: key, query, max_results: maxResults }),
    signal: deadline,
  });
  if (!res.ok) throw new Error(`Tavily API HTTP ${res.status}`);
  return parseTavilyJson(await res.text());
}

async function searxngSearch(query: string, maxResults: number, deadline: AbortSignal): Promise<SearchResultItem[]> {
  const base = process.env.VIPER_SEARXNG_URL?.trim().replace(/\/+$/, "");
  if (!base) throw new Error("VIPER_SEARXNG_URL is not configured");
  const res = await fetch(`${base}/search?q=${encodeURIComponent(query)}&format=json`, {
    headers: { Accept: "application/json" },
    signal: deadline,
  });
  if (!res.ok) throw new Error(`SearXNG HTTP ${res.status}`);
  return parseSearxngJson(await res.text());
}

async function wikipediaSearch(query: string, maxResults: number, timeoutMs: number, signal?: AbortSignal): Promise<SearchResultItem[]> {
  const cleanQuery = query.replace(/site:\S+/g, " ").trim() || query;
  const searchUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(cleanQuery)}&format=json&srlimit=${maxResults}`;
  const page = await readHttp(searchUrl, { timeoutMs, signal });
  return parseWikipediaJson(page.text);
}

/** Strict safe search: results go into the chat history, and adult pages there make some providers reject every later turn.
 * No market is forced: `cc=US` returned unrelated pages for non-English queries. */
export function htmlSearchUrl(engine: string, query: string): string {
  return engine === "bing"
    ? `https://www.bing.com/search?q=${encodeURIComponent(query)}&form=QBLH&adlt=strict`
    : `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}&kp=1`;
}

async function htmlSearch(engine: SearchEngine, query: string, timeoutMs: number, signal?: AbortSignal): Promise<SearchResultItem[]> {
  const page = await readHttp(htmlSearchUrl(engine, query), { timeoutMs, signal, browserLike: true });
  return engine === "bing" ? parseBingHtml(page.text) : parseDuckDuckGoHtml(page.text);
}

async function searchWithEngine(engine: SearchEngine, query: string, maxResults: number, timeoutMs: number, signal?: AbortSignal): Promise<SearchResultItem[]> {
  const deadline = signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs);
  if (engine === "brave") return braveSearch(query, maxResults, deadline);
  if (engine === "tavily") return tavilySearch(query, maxResults, deadline);
  if (engine === "searxng") return searxngSearch(query, maxResults, deadline);
  if (engine === "wikipedia") return wikipediaSearch(query, maxResults, timeoutMs, signal);
  return htmlSearch(engine, query, timeoutMs, signal);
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

interface ScoredResult { engine: SearchEngine; items: SearchResultItem[]; score: number }

function resolveEngines(engine?: "auto" | SearchEngine, site?: string): SearchEngine[] {
  if (engine && engine !== "auto") return [engine];
  const apiEngines: SearchEngine[] = [];
  if (process.env.VIPER_BRAVE_SEARCH_API_KEY?.trim()) apiEngines.push("brave");
  if (process.env.VIPER_TAVILY_API_KEY?.trim()) apiEngines.push("tavily");
  if (process.env.VIPER_SEARXNG_URL?.trim()) apiEngines.push("searxng");
  return site ? [...apiEngines, "bing", "duckduckgo"] : [...apiEngines, "bing", "duckduckgo", "wikipedia"];
}

async function tryEngine(engine: SearchEngine, query: string, userQuery: string, maxResults: number, timeoutMs: number, signal?: AbortSignal): Promise<{ ok: true; scored: ScoredResult } | { ok: false; warning: string }> {
  try {
    const raw = await searchWithEngine(engine, query, maxResults, timeoutMs, signal);
    const items = raw.slice(0, maxResults);
    if (!items.length) return { ok: false, warning: `Engine ${engine} returned 0 results` };
    return { ok: true, scored: { engine, items, score: relevanceScore(userQuery, items) } };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const blocked = /altnames|certificate/i.test(message) ? " (the network appears to block or redirect this engine)" : "";
    return { ok: false, warning: `Engine ${engine} failed${blocked}: ${message}` };
  }
}

function isAutoEngine(engine: WebSearchOptions["engine"]): boolean {
  return !engine || engine === "auto";
}

/** Returns an accepted result, or null when the engine's output is not relevant enough. */
function acceptEngineResult(engine: SearchEngine, scored: ScoredResult, options: WebSearchOptions, warnings: string[]): WebSearchResult | null {
  if (scored.score >= MIN_RELEVANCE) {
    if (engine === "wikipedia" && isAutoEngine(options.engine)) {
      warnings.push("Fallback to Wikipedia search because primary web engines failed or returned unrelated results.");
    }
    return { query: options.query, engine: scored.engine, results: scored.items, warnings };
  }
  warnings.push(`Engine ${engine} results look unrelated to the query (relevance ${scored.score.toFixed(2)})`);
  return null;
}

function betterResult(current: ScoredResult | null, candidate: ScoredResult): ScoredResult {
  return !current || candidate.score > current.score ? candidate : current;
}

export async function webSearch(options: WebSearchOptions): Promise<WebSearchResult> {
  const query = options.site ? `site:${options.site} ${options.query}` : options.query;
  const maxResults = Math.min(20, Math.max(1, options.maxResults || 8));
  const timeoutMs = options.timeoutMs || 30_000;
  const warnings: string[] = [];
  let best: ScoredResult | null = null;

  for (const engine of resolveEngines(options.engine, options.site)) {
    const res = await tryEngine(engine, query, options.query, maxResults, timeoutMs, options.signal);
    if (!res.ok) { warnings.push(res.warning); continue; }
    const accepted = acceptEngineResult(engine, res.scored, options, warnings);
    if (accepted) return accepted;
    best = betterResult(best, res.scored);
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
