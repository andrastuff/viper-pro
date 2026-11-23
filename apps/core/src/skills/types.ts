/**
 * Viper Pro Universal Skill Engine Types
 * Compatible with open-source agent skills (Claude/Antigravity/GitHub)
 */

export type SkillRuntime = "python" | "node" | "powershell" | "bash" | "sql" | "unknown";

export interface SkillScript {
  readonly name: string;
  readonly relativePath: string;
  readonly absolutePath: string;
  readonly runtime: SkillRuntime;
}

export interface SkillMetadata {
  readonly name: string;
  readonly description: string;
  readonly parameters?: Record<string, unknown> | undefined;
  readonly version?: string | undefined;
  readonly author?: string | undefined;
  readonly tags?: readonly string[] | undefined;
}

export interface SkillDefinition {
  readonly revision: string;
  readonly metadata: SkillMetadata;
  readonly skillDir: string;
  readonly instructions: string;
  readonly scripts: readonly SkillScript[];
  readonly entryScript?: SkillScript | undefined;
}

export interface SkillSummary {
  readonly revision: string;
  readonly name: string;
  readonly description: string;
  readonly parameters: Record<string, unknown>;
  readonly scriptCount: number;
  readonly runtimes: readonly SkillRuntime[];
  readonly version?: string | undefined;
  readonly tags?: readonly string[] | undefined;
}

export interface SkillExecutionOptions {
  readonly revision?: string | undefined;
  readonly skill: string;
  readonly script?: string | undefined;
  readonly params?: Record<string, unknown> | undefined;
  readonly args?: readonly string[] | undefined;
  readonly timeoutMs?: number | undefined;
  readonly cwd?: string | undefined;
  readonly env?: Record<string, string> | undefined;
  readonly signal?: AbortSignal | undefined;
}

export interface SkillExecutionResult {
  readonly truncated?: boolean;
  readonly skill: string;
  readonly script: string;
  readonly runtime: SkillRuntime;
  readonly command: string;
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
  readonly durationMs: number;
  readonly timedOut: boolean;
  readonly cancelled: boolean;
  readonly parsedOutput?: unknown;
}
