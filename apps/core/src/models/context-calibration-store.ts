import fs from "node:fs";
import path from "node:path";

/** Persisted estimator ratios (actual/estimate) per provider+model, so a restart does not forget what the provider bills. */
export interface CalibrationStore {
  load(): Record<string, readonly number[]>;
  save(samples: Record<string, readonly number[]>): Promise<void>;
}

const MAX_KEYS = 64;
const MAX_SAMPLES = 5;
// A ratio outside this band is a measurement accident (truncated usage, media-heavy request), not a property of the model.
const MIN_RATIO = 0.2;
const MAX_RATIO = 20;

/** Accepts only well-formed data: a corrupt or hand-edited file must never change a compaction target to nonsense. */
export function sanitizeSamples(raw: unknown): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  const samples = (raw as { samples?: unknown } | null)?.samples;
  if (typeof samples !== "object" || samples === null || Array.isArray(samples)) return out;
  for (const [key, value] of Object.entries(samples).slice(0, MAX_KEYS)) {
    if (!Array.isArray(value)) continue;
    const ratios = value.filter((ratio): ratio is number => typeof ratio === "number" && Number.isFinite(ratio) && ratio >= MIN_RATIO && ratio <= MAX_RATIO).slice(-MAX_SAMPLES);
    if (ratios.length > 0) out[key] = ratios;
  }
  return out;
}

export class FileCalibrationStore implements CalibrationStore {
  constructor(private readonly file: string) {}

  static forWorkspace(workspaceRoot: string): FileCalibrationStore {
    return new FileCalibrationStore(path.join(workspaceRoot, ".viper", "state", "context-calibration.json"));
  }

  /** Synchronous on purpose: read once at start-up, before the first run resolves its budget. */
  load(): Record<string, readonly number[]> {
    try { return sanitizeSamples(JSON.parse(fs.readFileSync(this.file, "utf8"))); } catch { return {}; /* missing or corrupt: start fresh */ }
  }

  /** Async and atomic (temp file + rename): saving must not block the event loop or leave a half-written file. */
  async save(samples: Record<string, readonly number[]>): Promise<void> {
    const temp = `${this.file}.${process.pid}.tmp`;
    try {
      await fs.promises.mkdir(path.dirname(this.file), { recursive: true });
      await fs.promises.writeFile(temp, JSON.stringify({ version: 1, samples }), "utf8");
      await fs.promises.rename(temp, this.file);
    } catch { await fs.promises.rm(temp, { force: true }).catch(() => undefined); /* persistence is best-effort */ }
  }
}
