export interface SkillScriptInfo {
  readonly name: string;
  readonly relativePath: string;
  readonly runtime: string;
}

export interface SkillSummary {
  readonly revision: string;
  readonly name: string;
  readonly description: string;
  readonly parameters: Record<string, unknown>;
  readonly scriptCount: number;
  readonly runtimes: readonly string[];
  readonly version?: string;
  readonly tags?: readonly string[];
  readonly isBuiltin?: boolean;
  readonly isDraft?: boolean;
}

export interface SkillDetail {
  readonly name: string;
  readonly revision: string;
  readonly metadata: {
    readonly name: string;
    readonly description: string;
    readonly parameters?: Record<string, unknown>;
    readonly version?: string;
    readonly tags?: readonly string[];
  };
  readonly instructions: string;
  readonly scripts: readonly SkillScriptInfo[];
  readonly isBuiltin?: boolean;
}

export interface SkillUploadPayload {
  readonly name?: string;
  readonly content: string;
  readonly scripts?: Record<string, string>;
}

export interface SkillVersionMeta {
  readonly versionId: string;
  readonly createdAt: string;
  readonly reason: string;
  readonly sha256: string;
}
