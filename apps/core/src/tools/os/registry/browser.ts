import { z } from "zod";
import { define } from "./definition.js";
import { browserFetch } from "../../../browser/fetch.js";
import { browserExtract, webReadDocument } from "../../../browser/structured.js";
import { webSearch } from "../../../browser/search.js";
import { takeScreenshot } from "../../../browser/screenshot.js";
import { readImage } from "../../../browser/image-view.js";
import { recordPage } from "../../../browser/record.js";

const recordAction = z.discriminatedUnion("type", [
  z.object({ type: z.literal("wait"), ms: z.number().int().min(0).max(60000) }).strict(),
  z.object({ type: z.literal("scroll"), to: z.union([z.enum(["top", "bottom"]), z.number().int().min(0), z.string().min(1).max(200)]),
    durationMs: z.number().int().min(100).max(60000).optional() }).strict(),
  z.object({ type: z.literal("hover"), selector: z.string().min(1).max(200) }).strict(),
  z.object({ type: z.literal("click"), selector: z.string().min(1).max(200) }).strict(),
]);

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

  define(
    "browser_record",
    "Record a web page as an MP4 video (no audio) to output/browser/: a public URL, or htmlPath = a self-contained HTML mockup in the workspace (inline CSS/JS, data: or https assets). Plays actions in order: wait {ms}, scroll {to: top|bottom|pixels|CSS selector, durationMs} (smooth, eased), hover/click {selector}; CSS/JS animations are captured live. Size e.g. 1080x1920 (vertical/Reels) or 1920x1080; max 120 s of actions. Add narration/music afterwards with ffmpeg.",
    {
      url: z.string().min(1).max(2048).optional(),
      htmlPath: z.string().min(1).max(4096).optional(),
      name: z.string().max(100).optional(),
      width: z.number().int().min(240).max(2160).optional(),
      height: z.number().int().min(240).max(3840).optional(),
      fps: z.number().int().min(10).max(60).optional(),
      actions: z.array(recordAction).max(50).optional(),
      timeoutMs: z.number().int().min(1000).max(120000).optional(),
    },
    true,
    (args, signal) => recordPage({ ...args, signal }),
  ),

  define(
    "os_image_read",
    "View one workspace image (path) or a labeled 2..9 image montage grid (paths) in one image block (png/jpg/webp/gif/svg/bmp/avif). Use paths for multi-page checks (e.g. rendered PDF pages) without dropping earlier pages. Large images are downscaled (maxEdge, default 1024 single / 1400 montage, max 1600); pass path + crop {x,y,width,height} for full-resolution detail.",
    {
      path: z.string().min(1).max(4096).optional(),
      paths: z.array(z.string().min(1).max(4096)).min(2).max(9).optional(),
      columns: z.number().int().min(1).max(3).optional(),
      maxEdge: z.number().int().min(256).max(1600).optional(),
      crop: z.object({
        x: z.number().int().min(0), y: z.number().int().min(0),
        width: z.number().int().min(1), height: z.number().int().min(1),
      }).strict().optional(),
    },
    true,
    (args, signal) => readImage({ ...args, signal }),
  ),
];
