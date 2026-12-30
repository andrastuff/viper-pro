export interface AgentTeamLabels {
  readonly title: string;
  readonly description: string;
  readonly enabled: string;
  readonly disabled: string;
  readonly builtin: string;
  readonly custom: string;
  readonly noCustom: string;
  readonly fromSkills: string;
  readonly skillSource: (skill: string) => string;
  readonly add: string;
  readonly save: string;
  readonly remove: string;
  readonly name: string;
  readonly profileDescription: string;
  readonly instructions: string;
  readonly tier: string;
  readonly tiers: Readonly<Record<string, string>>;
  readonly tools: string;
  readonly writes: string;
  readonly writesHint: string;
  readonly writer: string;
  readonly metrics: (runs: number, success: number, tokens: string | null) => string;
  /** Partial runs of a profile by reason, e.g. "2 answered with failed steps". */
  readonly partialRuns: Readonly<Record<"answered" | "unconfirmed" | "limit", (count: number) => string>>;
  readonly noRuns: string;
  readonly saved: string;
}

export interface AgentsLabels {
  readonly started: string;
  readonly reports: string;
  readonly overview: string;
  readonly cancelled: string;
  readonly task: string;
  readonly noReport: string;
  readonly from: (profile: string) => string;
  readonly tokens: (formatted: string) => string;
  readonly total: (formatted: string) => string;
  readonly stillRunning: (count: number) => string;
  readonly status: Readonly<Record<string, string>>;
}

export interface RichToolsLabels {
  readonly linesCount: (count: number) => string;
  readonly matchesCount: (count: number) => string;
  readonly noMatches: string;
  readonly memoryUsage: string;
  readonly cpuLoad: string;
  readonly cores: (count: number) => string;
  readonly diskUsage: string;
  readonly pythonCode: string;
  readonly pythonOutput: string;
  readonly copyCode: string;
  readonly copiedCode: string;
  readonly screenshotSaved: string;
}

export interface ArtifactsLabels {
  readonly title: (count: number) => string;
  readonly empty: string;
  readonly all: string;
  readonly files: string;
  readonly charts: string;
  readonly jobs: string;
  readonly toggle: string;
  readonly close: string;
}
