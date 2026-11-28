import type { ArtifactLabels, NavLabels, ProjectLabels } from "./project-labels";
export type Locale = "id" | "en";

export interface Suggestion {
  readonly title: string;
  readonly prompt: string;
}

export interface Dictionary {
  readonly memory: import("@/lib/memory/labels").MemoryLabels;
  readonly auth: import("@/lib/auth/labels").AuthLabels;
  readonly account: import("@/lib/auth/account-labels").AccountLabels;
  readonly nav: {
    readonly newChat: string;
    readonly toggleSidebar: string;
    readonly history: string;
    readonly settings: string;
    readonly close: string;
    readonly closePanel: string;
    readonly skills?: string;
    readonly login?: string;
  } & NavLabels;
  readonly brand: {
    readonly title: string;
  };
  readonly empty: {
    readonly greeting: (name: string) => string;
    readonly greetingAnon: string;
    readonly subtitle: string;
    readonly embedSubtitle: string;
    readonly suggestions: readonly Suggestion[];
    readonly proSubtitle: string;
    readonly proSuggestions: readonly Suggestion[];
  };
  readonly composer: {
    readonly placeholder: string;
    readonly answering: string;
    readonly send: string;
    readonly stop: string;
    readonly disclaimer: string;
    /** While a run is busy: the message steers the run (host supports it) or waits in the queue. */
    readonly steerPlaceholder: string;
    readonly queuePlaceholder: string;
    /** Rotating example prompts shown as the placeholder of an empty, idle message box. */
    readonly suggestions: readonly string[];
    readonly steerSend: string;
    readonly queueSend: string;
    readonly queuedTitle: string;
    readonly queuedHint: string;
    readonly queuedHeldHint: string;
    readonly sendQueued: string;
    readonly removeQueued: string;
    readonly steeringTitle: string;
    readonly steeringHint: string;
    readonly workingStatus: string;
    readonly steerKeyHint: string;
    readonly queueKeyHint: string;
  };
  readonly effort: {
    readonly label: string;
    readonly low: { readonly title: string; readonly desc: string };
    readonly medium: { readonly title: string; readonly desc: string };
    readonly high: { readonly title: string; readonly desc: string };
  };
  readonly delegation: {
    readonly label: string;
    readonly auto: { readonly title: string; readonly desc: string };
    readonly off: { readonly title: string; readonly desc: string };
  };
  readonly history: {
    readonly title: string;
    readonly empty: string;
    readonly pinned: string;
    readonly today: string;
    readonly week: string;
    readonly older: string;
    readonly options: string;
    readonly search: string;
    readonly noResults: string;
    readonly rename: string;
    readonly pin: string;
    readonly unpin: string;
    readonly delete: string;
    readonly deleteTitle: string;
    readonly deleteDesc: (title: string) => string;
  } & ProjectLabels;
  readonly profile: {
    readonly menu: string;
    readonly settings: string;
    readonly logout: string;
  };
  readonly settings: {
    readonly title: string;
    readonly general: string;
    readonly data: string;
    readonly theme: string;
    readonly themeSystem: string;
    readonly themeLight: string;
    readonly themeDark: string;
    readonly language: string;
    readonly autoContinue: string;
    readonly autoContinueOff: string;
    readonly autoContinueTimes: (count: number) => string;
    readonly clearHistory: string;
    readonly clearHistoryDesc: string;
    readonly clearAll: string;
    readonly clearTitle: string;
    readonly clearDesc: string;
    readonly cleared: string;
    readonly compactShellOutput: string;
    readonly compactShellOutputDesc: string;
    readonly observationMasking: string;
    readonly observationMaskingDesc: string;
    readonly dreamingTitle: string;
    readonly dreamingDesc: string;
    readonly dreamingPreviewNote: string;
  };
  readonly approval: {
    readonly title: string;
    readonly accept: string;
    readonly reject: string;
    readonly alwaysAllow: string;
    readonly modeAsk: string; readonly modeAlwaysAllow: string;
    readonly modeAskDesc: string; readonly modeAlwaysAllowDesc: string;
    readonly expired: string;
    readonly showJson: string;
    readonly hideJson: string;
  };
  readonly clarification: {
    readonly title: string;
  };
  readonly activity: {
    readonly working: string;
    readonly running: (tool: string) => string;
    readonly failed: string;
    readonly unknown: string;
    readonly thinking: string;
    readonly analyzing: string;
    readonly reviewing: string;
    readonly evaluating: string;
    readonly workingFor: (time: string) => string;
    readonly doneIn: (time: string) => string;
    readonly waitingApproval: string;
    readonly waitingInput: string;
    readonly steps: (count: number) => string;
    readonly tools: (count: number) => string;
    readonly toggle: string;
    readonly details: (tool: string) => string;
    readonly arguments: string;
    readonly result: string;
    readonly noResult: string;
  };
  readonly error: {
    readonly title: string;
    readonly network: string;
    readonly provider: string;
    readonly notFound: string;
    readonly reconnecting: string;
    readonly reconnectingHint: string;
    readonly retry: string;
    readonly dismiss: string;
  };
  readonly message: {
    readonly copy: string;
    readonly copied: string;
    readonly sendToAgent: string;
  };
  readonly sendToAgent: {
    readonly title: string;
    readonly desc: string;
    readonly select: string;
    readonly noAgents: string;
    readonly createAgent: string;
    readonly role: string;
    readonly clearSchedule: string;
    readonly invalidSchedule: string;
    readonly error: string;
    readonly tooLong: (limit: number) => string;
    readonly openSettings: string;
    readonly prompt: string;
    readonly schedule: string;
    readonly scheduleHint: string;
    readonly send: string;
    readonly sending: string;
    readonly success: (name: string) => string;
    readonly viewInbox: string;
    readonly cancel: string;
  };
  readonly signin: {
    readonly title: string;
    readonly desc: string;
    readonly button: string;
  };
  readonly common: {
    readonly cancel: string;
    readonly delete: string;
  };
  readonly thread: {
    readonly loadPrevious: (count: number) => string;
    readonly allLoaded: string;
    readonly newMessages: string;
  };
  readonly downloads: {
    readonly title: (count: number) => string;
    readonly download: (name: string) => string;
    readonly preview: (name: string) => string;
    readonly downloading: string;
    readonly expired: string;
    readonly errorLogin: string;
    readonly errorExpired: string;
    readonly errorMissing: string;
    readonly errorNetwork: string;
  };
  readonly diff: {
    readonly filesChanged: (count: number) => string;
    readonly rawInput: string;
    readonly formattedDiff: string;
    readonly tooLarge: string;
    readonly showAll: (count: number) => string;
    readonly collapse: string;
    readonly copyDiff: string;
    readonly copiedDiff: string;
  };
  readonly terminal: {
    readonly exitSuccess: (code: number, time?: string) => string;
    readonly exitFailed: (code: number) => string;
    readonly truncated: string;
    readonly cancelled: string;
    readonly timedOut: string;
    readonly copyOutput: string;
    readonly copiedOutput: string;
    readonly copyCommand: string;
    readonly copiedCommand: string;
    readonly progress: string;
  };
  readonly plan: {
    readonly title: string;
    readonly stepProgress: (current: number, total: number) => string;
    readonly status: {
      readonly planned: string;
      readonly working: string;
      readonly blocked: string;
      readonly done: string;
    };
    readonly blockers: string;
  };
  readonly agentTeam: {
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
    readonly noRuns: string;
    readonly saved: string;
  };
  readonly agents: {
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
  };
  readonly richTools: {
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
  };
  readonly artifacts: {
    readonly title: (count: number) => string;
    readonly empty: string; readonly all: string; readonly files: string; readonly charts: string;
    readonly jobs: string; readonly toggle: string; readonly close: string;
  } & ArtifactLabels;
}
