import type { CompactToolsOptions } from "viper-engine";
import { CORE_EAGER_TOOLS } from "../config/core-tools.js";

/**
 * Every model gets the same tools in full (CORE_EAGER_TOOLS); the rest travel as one-line signatures behind `viper__call_tool`, or
 * through the provider's own deferred tools where Claude supports them. The tool list stays byte-identical while tools are discovered,
 * so the prompt cache survives. A new provider needs no list of its own. VIPER_COMPACT_TOOLS=0/false/off/no sends every schema in full.
 */
export function compactTools(env: NodeJS.ProcessEnv = process.env): CompactToolsOptions | undefined {
  return /^(0|false|off|no)$/i.test(env.VIPER_COMPACT_TOOLS?.trim() ?? "") ? undefined : { eagerNames: CORE_EAGER_TOOLS };
}
