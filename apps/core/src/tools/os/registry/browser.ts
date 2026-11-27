import { z } from "zod";
import { define } from "./definition.js";
import { browserFetch } from "../../../browser/fetch.js";
import { browserExtract, webReadDocument } from "../../../browser/structured.js";
import { webSearch } from "../../../browser/search.js";
import { takeScreenshot } from "../../../browser/screenshot.js";

export const browserTools = [
  define(
    "web_search",
    "Search public web pages through bounded DNS-pinned HTTP. Links are search candidates, not verified page facts.",
    {
      query: z.string().min(1).max(500),
      maxResults: z.number().int().min(1).max(20).optional(),
      site: z.string().max(200).optional(),
      engine: z.enum(["auto", "bing", "duckduckgo", "wikipedia", "brave", "tavily", "searxng"]).optional(),
      timeoutMs: z.number().int().min(1000).max(120000).optional(),
    },
    true,
    (args, signal) => webSearch({ ...args, signal }),
  ),

  define(
    "browser_fetch",
    "Fetch and extract clean readable content from a URL with JSDOM Readability, token chunking, optional query-focused section extraction, and SSRF protection.",
    {
      url: z.string().min(1).max(2048),
      format: z.enum(["markdown", "text", "html-outline"]).optional(),
      offset: z.number().int().min(0).optional(),
      maxChars: z.number().int().min(500).max(32000).optional(),
      query: z.string().min(1).max(300).optional(),
      renderJs: z.boolean().optional(),
      timeoutMs: z.number().int().min(1000).max(120000).optional(),
    },
    true,
    (args, signal) => browserFetch({ ...args, signal }),
  ),

  define(
    "browser_extract",
    "Extract structured page elements (links, tables, code blocks, headings, or metadata) from a URL.",
    {
      url: z.string().min(1).max(2048),
      what: z.enum(["links", "tables", "code", "headings", "metadata"]),
      renderJs: z.boolean().optional(),
      timeoutMs: z.number().int().min(1000).max(120000).optional(),
    },
    true,
    (args, signal) => browserExtract({ ...args, signal }),
  ),

  define(
    "web_read_document",
    "Read web documents (plain text, JSON, RSS, XML, or Markdown) by URL with size and SSRF bounds.",
    {
      url: z.string().min(1).max(2048),
      maxChars: z.number().int().min(100).max(32000).optional(),
      timeoutMs: z.number().int().min(1000).max(120000).optional(),
    },
    true,
    (args, signal) => webReadDocument({ ...args, signal }),
  ),

  define(
    "browser_screenshot",
    "Capture a PNG screenshot of a web page or specific CSS selector to output/browser/.",
    {
      url: z.string().min(1).max(2048),
      name: z.string().max(100).optional(),
      fullPage: z.boolean().optional(),
      selector: z.string().max(200).optional(),
      timeoutMs: z.number().int().min(1000).max(120000).optional(),
    },
    true,
    (args, signal) => takeScreenshot({ ...args, signal }),
  ),
];
