// Work claims for agents outside Viper (Claude Code, Gemini, GPT) sharing this machine (PLAN 12.9). Same file Viper's
// work_claim / work_claims tools use: <VIPER_PRO_WORKSPACE_ROOT>/.viper/state/work-claims.json.
//   node --import tsx scripts/claims.mjs list
//   node --import tsx scripts/claims.mjs claim <agent> <area> [--files a,b] [--note text] [--ttl minutes]
//   node --import tsx scripts/claims.mjs release <agent> [area]
// Claim "pro-restart" before restarting Pro, "engine-repack" before repacking the engine, "env" before editing .env.
import path from "node:path";
import { execFileSync } from "node:child_process";
import { WorkClaims, claimsFile } from "../src/coordination/claims.ts";

const [command = "list", ...rest] = process.argv.slice(2);
const flags = Object.fromEntries(rest.flatMap((value, index) => value.startsWith("--") ? [[value.slice(2), rest[index + 1]]] : []));
const positional = rest.filter((value, index) => !value.startsWith("--") && !rest[index - 1]?.startsWith("--"));
// One board for every agent: VIPER_PRO_WORKSPACE_ROOT when set, else the git root (also correct from apps/core in the
// monorepo, where a cwd-relative path would create a second, invisible board).
const gitRoot = () => { try { return execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim(); } catch { return "."; } };
const claims = new WorkClaims(claimsFile(path.resolve(process.env.VIPER_PRO_WORKSPACE_ROOT?.trim() || gitRoot())));

if (command === "list") console.log(JSON.stringify(await claims.list(), null, 2));
else if (command === "claim" && positional.length >= 2) {
  const result = await claims.claim({ agent: positional[0], area: positional[1], files: flags.files?.split(",").filter(Boolean),
    note: flags.note, ttlMinutes: flags.ttl ? Number(flags.ttl) : undefined });
  console.log(JSON.stringify(result, null, 2));
  if (result.conflicts.length) process.exitCode = 2; // claimed, but someone else is in the same area
} else if (command === "release" && positional.length >= 1) {
  console.log(JSON.stringify(await claims.release({ agent: positional[0], area: positional[1] })));
} else { console.error("usage: claims.mjs list | claim <agent> <area> [--files a,b] [--note t] [--ttl m] | release <agent> [area]"); process.exitCode = 1; }
