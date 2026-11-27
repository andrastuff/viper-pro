import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { GOOGLE_SERVICES } from "../google/oauth.js";

const tool = z.string().min(1).max(256);
const server = z.object({
  id: z.string().regex(/^[a-z][a-z0-9]{0,11}$/),
  url: z.string().url().max(2048),
  enabled: z.boolean().default(true),
  roles: z.array(z.enum(["owner", "user"])).min(1).max(2).default(["owner"]),
  allow: z.array(tool).min(1).max(1000),
  deny: z.array(tool).max(1000).default([]),
  readOnly: z.array(tool).max(1000).default([]),
  auth: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("none") }).strict(),
    z.object({ kind: z.literal("google"), services: z.array(z.enum(GOOGLE_SERVICES)).min(1).max(GOOGLE_SERVICES.length) }).strict(),
  ]).default({ kind: "none" }),
}).strict();
export type ExternalMcpServer = z.output<typeof server>;

export function parseMcpHubConfig(value: unknown): ExternalMcpServer[] {
  const { servers } = z.object({ servers: z.array(server).max(8) }).strict().parse(value);
  const ids = new Set<string>();
  for (const item of servers) {
    validateEndpoint(item);
    if (ids.has(item.id)) throw new Error("Duplicate MCP hub id");
    ids.add(item.id);
    if (!item.readOnly.every(name => item.allow.includes(name))) throw new Error("MCP readOnly must be a subset of allow");
  }
  return servers;
}

function validateEndpoint(item: ExternalMcpServer) {
  const url = new URL(item.url);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  const local = url.protocol === "http:" && loopback && item.auth.kind === "none";
  if (url.username || url.password || url.hash || url.search || (url.protocol !== "https:" && !local)) {
    throw new Error("MCP hub endpoints need HTTPS or unauthenticated HTTP on loopback, without credentials, query or fragment");
  }
}

export async function loadMcpHub(root: string) {
  const raw = await readFile(path.join(root, "config", "mcp-servers.json"), "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
  if (raw === undefined) return [];
  if (Buffer.byteLength(raw) > 256 * 1024) throw new Error("MCP hub configuration is too large");
  return parseMcpHubConfig(JSON.parse(raw) as unknown);
}

export function allowsMcpTool(server: ExternalMcpServer, name: string) {
  return server.allow.includes(name) && !server.deny.includes(name);
}
