export interface OsFingerprint {
  readonly platform: "win32" | "linux" | "darwin" | "unknown";
  readonly release: string;
  readonly arch: string;
  readonly isWindows11: boolean;
  readonly isLinux: boolean;
  readonly isDarwin?: boolean;
  readonly distro?: string | undefined;
  readonly distroVersion?: string | undefined;
  readonly user: string;
  readonly isRootOrAdmin: boolean;
  readonly defaultShell: string;
  readonly availableShells: readonly string[];
  readonly hostname: string;
  readonly uptimeSeconds: number;
}

export interface ShellExecOptions {
  readonly signal?: AbortSignal | undefined;
  readonly cwd?: string | undefined;
  readonly timeoutMs?: number | undefined;
  readonly maxBufferBytes?: number | undefined;
  readonly env?: Record<string, string> | undefined;
}

export interface ShellExecResult {
  readonly shell?: string | undefined;
  readonly suggestion?: string | undefined;
  readonly cancelled?: boolean;
  readonly truncated?: boolean;
  readonly command: string;
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
  readonly durationMs: number;
  readonly timedOut: boolean;
}

export interface FileReadOptions {
  readonly path: string;
  readonly startLine?: number | undefined;
  readonly startColumn?: number | undefined;
  readonly endLine?: number | undefined;
  readonly maxBytes?: number | undefined;
  readonly lineNumbers?: boolean | undefined;
  readonly symbol?: string | undefined;
  readonly expectedSha256?: string | undefined;
}

export interface FileReadWindow {
  readonly startLine: number;
  readonly endLine: number;
  readonly startColumn?: number;
  readonly lineNumbers?: false;
  readonly expectedSha256?: string;
}

export interface FileReadResult {
  readonly path: string;
  readonly content: string;
  readonly totalLines: number | null;
  readonly sha256?: string;
  readonly startLine: number;
  readonly endLine: number;
  readonly startColumn?: number;
  readonly lineNumbers?: false;
  readonly nextStartLine?: number;
  readonly nextRead?: FileReadWindow;
  readonly warning?: string;
  readonly truncated: boolean;
  readonly sizeBytes: number;
}

export interface FileWriteOptions {
  readonly expectedSha256?: string | undefined;
  readonly path: string;
  readonly content: string;
  readonly overwrite?: boolean | undefined;
}

export interface FileWriteResult {
  readonly path: string;
  readonly bytesWritten: number;
  readonly created: boolean;
  readonly overwritten: boolean;
  /** Digest of the bytes now on disk; usable directly as expectedSha256 for the next edit or python_execute. */
  readonly sha256: string;
  readonly totalLines: number;
}

export interface FileEditOperation {
  readonly target: string;
  readonly replacement: string;
  readonly replaceAll?: boolean | undefined;
}

/** Exactly one mode: single target, atomic batch `edits`, or line range `startLine`..`endLine`. */
export interface FileEditOptions {
  readonly expectedSha256?: string | undefined;
  readonly replaceAll?: boolean | undefined;
  readonly path: string;
  readonly target?: string | undefined;
  readonly replacement?: string | undefined;
  readonly edits?: readonly FileEditOperation[] | undefined;
  /** 1-based inclusive range. endLine = startLine - 1 inserts before startLine without removing lines. */
  readonly startLine?: number | undefined;
  readonly endLine?: number | undefined;
}

export interface FileEditSnippet { readonly startLine: number; readonly endLine: number; readonly text: string }

export interface FileEditResult {
  readonly path: string;
  readonly replacementsCount: number;
  readonly diffSummary: string;
  readonly sha256: string;
  readonly totalLines: number;
  readonly unchanged: boolean;
  /** Post-edit excerpts with line numbers so the edit can be verified without re-reading the file. */
  readonly snippets: readonly FileEditSnippet[];
}

export interface DirectoryItem {
  readonly name: string;
  readonly path: string;
  readonly isDirectory: boolean;
  readonly isFile: boolean;
  readonly sizeBytes: number;
  readonly modifiedAt: string;
}

export interface DirectoryListOptions {
  readonly path: string;
  readonly recursive?: boolean | undefined;
  readonly maxDepth?: number | undefined;
  readonly limit?: number | undefined;
}

export interface DirectoryListResult {
  readonly path: string;
  readonly items: readonly DirectoryItem[];
  readonly totalCount: number;
  readonly truncated: boolean;
}

export interface GrepOptions {
  readonly path: string;
  readonly pattern: string;
  readonly isRegex?: boolean | undefined;
  readonly caseSensitive?: boolean | undefined;
  readonly recursive?: boolean | undefined;
  readonly filePattern?: string | undefined;
  readonly limit?: number | undefined;
}

export interface GrepMatch {
  readonly file: string;
  readonly line: number;
  readonly text: string;
}

export interface GrepResult {
  readonly pattern: string;
  readonly matches: readonly GrepMatch[];
  readonly totalMatches: number;
  readonly truncated: boolean;
  /** Set when an empty literal search was probably meant as a regex. */
  readonly hint?: string;
}

export interface SystemStatsResult {
  readonly platform: string;
  readonly cpuCores: number;
  readonly cpuLoadAvg: readonly number[];
  readonly totalMemoryBytes: number;
  readonly freeMemoryBytes: number;
  readonly memoryUsagePercent: number;
  readonly diskStats?: readonly {
    readonly filesystem: string;
    readonly size: string;
    readonly used: string;
    readonly available: string;
    readonly usePercent: string;
    readonly mountedOn: string;
  }[] | undefined;
}

export interface NetStatSocket {
  readonly protocol: string;
  readonly localAddress: string;
  readonly localPort: number;
  readonly state?: string | undefined;
  readonly processName?: string | undefined;
  readonly pid?: number | undefined;
}

export interface NetStatResult {
  readonly truncated?: boolean;
  readonly sockets: readonly NetStatSocket[];
  readonly totalCount: number;
}

export interface ServiceStatusResult {
  readonly serviceName: string;
  readonly status: "active" | "inactive" | "failed" | "not_found" | "unknown";
  readonly details: string;
}
