import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
import type { EnvironmentManifest } from "./types.js";
export async function readManifest(directory: string): Promise<EnvironmentManifest | undefined> {
  try {
    const file = path.join(directory, "current.json"); const stat = await fs.stat(file);
    if (stat.size > 65536) throw new Error("Environment manifest exceeds size limit");
    const value = JSON.parse(await fs.readFile(file, "utf8")) as EnvironmentManifest;
    validateManifest(value);
    return value;
  } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined; throw error; }
}
function validateManifest(value: EnvironmentManifest) {
  if (value.version !== 1 || !Array.isArray(value.resolved) || !Array.isArray(value.requested)) throw new Error("Invalid environment manifest");
  if (value.resolved.length > 300 || value.resolved.some(row => typeof row !== "string" || !/^[a-zA-Z0-9._-]+==[a-zA-Z0-9.+!-]+$/.test(row))) throw new Error("Invalid resolved package lock");
  const { revision, ...record } = value;
  if (createHash("sha256").update(JSON.stringify(record)).digest("hex") !== revision) throw new Error("Environment manifest changed; prepare a reviewed environment");
}
export async function publishManifest(directory: string, value: Omit<EnvironmentManifest, "revision">) {
  const manifest = { ...value, revision: createHash("sha256").update(JSON.stringify(value)).digest("hex") };
  if (Buffer.byteLength(JSON.stringify(manifest)) > 65536) throw new Error("Environment manifest exceeds size limit; use a separate project");
  const temporary = path.join(directory, ".manifest-" + randomUUID());
  try { await fs.writeFile(temporary, JSON.stringify(manifest), { flag: "wx", mode: 0o600 }); await fs.rename(temporary, path.join(directory, "current.json")); }
  finally { await fs.unlink(temporary).catch(() => undefined); }
  return manifest;
}
