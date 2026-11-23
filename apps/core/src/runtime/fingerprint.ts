import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import type { AppConfig } from "../config/env.js";

/**
 * Startup configuration fingerprint (PLAN 12.3). It is recorded once per process start and compared with the previous
 * start, so viper_status can tell the agent *what* changed (sandbox mode, workspace root, engine build...) instead of
 * leaving it to guess why a tool that worked yesterday now behaves differently.
 */
export interface FingerprintSnapshot { readonly hash: string; readonly at: string; readonly parts: Readonly<Record<string, unknown>> }
export interface FingerprintRecord {
  readonly current: FingerprintSnapshot;
  readonly changedSince: { readonly previous: FingerprintSnapshot; readonly changed: readonly string[] } | null;
}

export function fingerprintParts(config: AppConfig, engineBuild: string | null): Record<string, unknown> {
  return { sandboxMode: config.sandboxMode, containerTier: config.container.tier, workspaceRoot: config.workspaceRoot, accessMode: config.access.mode,
    pythonBackend: config.workspacePython.enabled ? config.workspacePython.backend : "disabled", databaseDriver: config.database.driver, engineBuild,
    toolDiscovery: config.toolDiscovery.mode, limits: config.limits };
}

export function snapshot(parts: Record<string, unknown>, at = new Date()): FingerprintSnapshot {
  const hash = createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 16);
  return { hash, at: at.toISOString(), parts };
}

/** Keeps the last *different* fingerprint, so a plain restart with the same config does not erase the change notice. */
export async function recordFingerprint(file: string, next: FingerprintSnapshot): Promise<FingerprintRecord> {
  const stored = await fs.readFile(file, "utf8").then(text => JSON.parse(text) as FingerprintRecord).catch(() => undefined);
  const record: FingerprintRecord = !stored?.current ? { current: next, changedSince: null }
    : stored.current.hash === next.hash ? { current: { ...stored.current, parts: next.parts }, changedSince: stored.changedSince ?? null }
      : { current: next, changedSince: { previous: stored.current, changed: changedKeys(stored.current.parts, next.parts) } };
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(record, null, 2));
  return record;
}

function changedKeys(before: Readonly<Record<string, unknown>>, after: Readonly<Record<string, unknown>>) {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].filter(key => JSON.stringify(before[key]) !== JSON.stringify(after[key])).sort();
}

/** Vendored engine identity (vendor/engine.json sha256), the only reliable "which engine build is running" signal. */
export async function engineBuild(root = process.cwd()): Promise<string | null> {
  const manifest = await fs.readFile(path.join(root, "vendor", "engine.json"), "utf8").then(text => JSON.parse(text) as { version?: string; sha256?: string }).catch(() => undefined);
  return manifest?.sha256 ? `${manifest.version ?? "?"}+${manifest.sha256.slice(0, 16)}` : null;
}

export async function startupFingerprint(config: AppConfig): Promise<FingerprintRecord | undefined> {
  const file = path.join(config.workspaceRoot, ".viper", "state", "config-fingerprint.json");
  return recordFingerprint(file, snapshot(fingerprintParts(config, await engineBuild()))).catch(() => undefined); // never blocks startup
}
