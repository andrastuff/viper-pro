import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { normalizeOsPath } from "../paths.js";
import { workspacePath } from "../workspace.js";
import { beforeEdit } from "./code-client.js";

export const CODE = /\.(?:[cm]?ts|tsx|[cm]?js|jsx)$/i;
export const canonical = (file: string) => process.platform === "win32" ? path.resolve(file).toLowerCase() : path.resolve(file);
export const digest = (text: string) => createHash("sha256").update(text).digest("hex");
export interface EditSnapshot { projectRoot: string; file: string; declaration: string; beforeSha256: string }
const editLocks = new Map<string, Promise<void>>();

/** Keep a file's snapshot, write and diagnostics together for concurrent MCP edits. */
export async function withEditSnapshot<T>(
  name: string, args: Record<string, unknown>, root: string | undefined, unrestricted: boolean,
  work: (snapshot?: EditSnapshot) => Promise<T>,
): Promise<T> {
  if (!root || (name !== "os_file_write" && name !== "os_file_edit") || typeof args.path !== "string" || !CODE.test(args.path)) return work();
  const file = unrestricted ? normalizeOsPath(args.path, root) : await workspacePath(root, args.path);
  const key = canonical(file), previous = editLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>(resolve => { release = resolve; });
  editLocks.set(key, next);
  await previous;
  try { return await work(await beforeEdit(root, file, unrestricted).catch(() => undefined)); }
  finally { release(); if (editLocks.get(key) === next) editLocks.delete(key); }
}

export async function matchesRevision(file: string, expected: string): Promise<boolean> {
  const current = await fs.readFile(file, "utf8").catch(() => undefined);
  return current !== undefined && digest(current) === expected;
}
