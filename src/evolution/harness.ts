import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import type { AppConfig } from "../config/env.js";
/** Mount an immutable copy of exactly the operator-pinned bytes, never a changing source path. */
export async function snapshotHarness(config: AppConfig, root: string) {
  if (!config.evolution.harness || !config.evolution.digest) throw new Error("Evolution evaluation is disabled until an operator configures a pinned external harness");
  const source = await fs.realpath(config.evolution.harness), relative = path.relative(await fs.realpath(root), source);
  if (!relative.startsWith(".." + path.sep) && !path.isAbsolute(relative)) throw new Error("Evaluation harness must be outside the candidate workspace");
  if (!(await fs.stat(source)).isFile() || (await fs.stat(source)).size > 131072) throw new Error("Invalid evaluation harness");
  const bytes = await fs.readFile(source), digest = createHash("sha256").update(bytes).digest("hex");
  if (digest !== config.evolution.digest) throw new Error("Evaluation harness revision changed; operator review required");
  const parent = await fs.realpath(os.tmpdir()), directory = await fs.mkdtemp(path.join(parent, "viper-evaluator-")), file = path.join(directory, "evaluate.mjs");
  const close = async () => {
    if (path.dirname(directory) !== parent || await fs.realpath(directory) !== directory) throw new Error("Refusing linked evaluator cleanup");
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 3 });
  };
  try { await fs.writeFile(file, bytes, { flag: "wx", mode: 0o400 }); return { file, digest, close }; }
  catch (error) { await close(); throw error; }
}
