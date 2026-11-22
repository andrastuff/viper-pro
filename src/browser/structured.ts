import { JSDOM } from "jsdom";
import { checkUrl } from "./guard.js";
import { fetchPage } from "./fetch.js";
import { readHttp } from "./http.js";
import { utf8Prefix } from "../tools/os/files/read.js";

export type ExtractTarget = "links" | "tables" | "code" | "headings" | "metadata";

export interface BrowserExtractOptions {
  url: string;
  what: ExtractTarget;
  renderJs?: boolean | undefined;
  timeoutMs?: number | undefined;
  allowPrivateForTesting?: boolean | undefined;
  signal?: AbortSignal | undefined;
}

export interface WebReadDocumentOptions {
  url: string;
  maxChars?: number | undefined;
  timeoutMs?: number | undefined;
  allowPrivateForTesting?: boolean | undefined;
  signal?: AbortSignal | undefined;
}

function extractMetadata(doc: Document): Record<string, unknown> {
  const meta: Record<string, string> = {};
  const tags = doc.querySelectorAll("meta[property], meta[name]");
  for (const tag of tags) {
    const key = tag.getAttribute("property") || tag.getAttribute("name");
    const val = tag.getAttribute("content");
    if (key && val) meta[key] = val;
  }
  const jsonLdScripts = doc.querySelectorAll('script[type="application/ld+json"]');
  const jsonLd: unknown[] = [];
  for (const script of jsonLdScripts) {
    try {
      if (script.textContent) jsonLd.push(JSON.parse(script.textContent));
    } catch {}
  }
  return { ...meta, ...(jsonLd.length ? { jsonLd } : {}) };
}

function extractElements(doc: Document, what: ExtractTarget): unknown {
  if (what === "links") {
    const aEls = doc.querySelectorAll("a[href]");
    return Array.from(aEls).map(a => ({ text: (a.textContent || "").trim(), url: a.getAttribute("href") || "" })).filter(item => item.url);
  }
  if (what === "headings") {
    const hEls = doc.querySelectorAll("h1, h2, h3, h4, h5, h6");
    return Array.from(hEls).map(h => ({ level: Number(h.tagName.slice(1)), text: (h.textContent || "").trim() }));
  }
  if (what === "code") {
    const codeEls = doc.querySelectorAll("pre, code");
    return Array.from(codeEls).map(c => (c.textContent || "").trim()).filter(Boolean);
  }
  if (what === "tables") {
    const tables = doc.querySelectorAll("table");
    return Array.from(tables).map(t => (t.textContent || "").trim()).filter(Boolean);
  }
  return extractMetadata(doc);
}

export async function browserExtract(options: BrowserExtractOptions): Promise<{ url: string; what: ExtractTarget; data: unknown }> {
  const result = await fetchPage({
    url: options.url,
    renderJs: options.renderJs,
    timeoutMs: options.timeoutMs,
    allowPrivateForTesting: options.allowPrivateForTesting,
    ...(options.signal ? { signal: options.signal } : {}),
  });

  const dom = new JSDOM(result.html, { url: result.finalUrl });
  try { return { url: result.finalUrl, what: options.what, data: bounded(extractElements(dom.window.document, options.what)) }; }
  finally { dom.window.close(); }
}
function bounded(data: unknown) {
  const text = JSON.stringify(data);
  return Buffer.byteLength(text) <= 32000 ? data : { truncated: true, preview: utf8Prefix(text, 28000), warning: "Partial untrusted web data; narrow the extraction or use chunked browser_fetch." };
}

export async function webReadDocument(options: WebReadDocumentOptions): Promise<{ url: string; contentType: string; content: string; truncated: boolean }> {
  const safeUrl = await checkUrl(options.url, { allowPrivateForTesting: options.allowPrivateForTesting });
  const maxChars = options.maxChars || 16_000;
  const res = await readHttp(safeUrl, options);

  const contentType = res.contentType;
  let text = res.text;
  if (contentType.includes("json")) {
    try {
      text = JSON.stringify(JSON.parse(text), null, 2);
    } catch {}
  }
  const truncated = text.length > maxChars;
  return {
    url: res.url || safeUrl,
    contentType,
    content: text.slice(0, maxChars),
    truncated,
  };
}
