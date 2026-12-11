import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { SCAN_BYTES } from "../tools/os/files/read-source.js";
import { workspacePath } from "../tools/os/workspace.js";
import { MCP_PREVIEW_PILOT_DIR } from "./mcp-output-pilot.js";

const MAX_ARTIFACTS = 128;
const RETENTION_MS = 24 * 60 * 60 * 1_000;
const ARTIFACT_NAME = /^[a-f0-9]{64}\.txt$/;
const TEMP_NAME = /^\.[a-f0-9-]{36}\.tmp$/;
const pending = new Map<string, Promise<unknown>>();

async function makeRoom(dir: string) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const expiresBefore = Date.now() - RETENTION_MS;
  let count = 0;
  for (const entry of entries) {
    if (!entry.isFile() || (!ARTIFACT_NAME.test(entry.name) && !TEMP_NAME.test(entry.name))) continue;
    const file = path.join(dir, entry.name);
    if ((await fs.lstat(file)).mtimeMs < expiresBefore) await fs.unlink(file);
    else if (ARTIFACT_NAME.test(entry.name)) count++;
  }
  return count < MAX_ARTIFACTS;
}

async function publish(dir: string, name: string, text: string) {
  const file = path.join(dir, name);
  const existing = await fs.lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
  if (existing) {
    if (!existing.isFile() || existing.size !== Buffer.byteLength(text) || await fs.readFile(file, "utf8") !== text) return false;
    const now = new Date();
    await fs.utimes(file, now, now);
    return true;
  }
  if (!await makeRoom(dir)) return false;
  const temp = path.join(dir, `.${randomUUID()}.tmp`);
  try {
    await fs.writeFile(temp, text, { encoding: "utf8", flag: "wx", mode: 0o600 });
    await fs.link(temp, file);
    return true;
  } finally {
    await fs.unlink(temp).catch(() => undefined);
  }
}

export async function saveMcpPreviewArtifact(workspaceRoot: string, result: Record<string, unknown>) {
  try {
    const text = JSON.stringify(result, null, 2);
    if (Buffer.byteLength(text) > SCAN_BYTES) return undefined;
    const name = createHash("sha256").update(text).digest("hex") + ".txt";
    await fs.mkdir(await workspacePath(workspaceRoot, MCP_PREVIEW_PILOT_DIR), { recursive: true });
    const dir = await workspacePath(workspaceRoot, MCP_PREVIEW_PILOT_DIR);
    const key = process.platform === "win32" ? dir.toLowerCase() : dir;
    const next = (pending.get(key) ?? Promise.resolve()).catch(() => undefined).then(() => publish(dir, name, text));
    pending.set(key, next);
    try {
      return await next ? `${MCP_PREVIEW_PILOT_DIR}/${name}` : undefined;
    } finally {
      if (pending.get(key) === next) pending.delete(key);
    }
  } catch {
    return undefined;
  }
}
