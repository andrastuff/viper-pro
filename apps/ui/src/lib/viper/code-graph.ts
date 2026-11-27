import { readBrowserToken } from "@/lib/auth/session";

export interface CodeGraphNode {
  readonly id: string;
  readonly label: string;
  readonly path: string;
  readonly group: string;
  readonly rank: number;
  readonly exports: readonly string[];
  readonly status: "clean" | "dirty" | "error";
  readonly diagnosticCount: number;
  readonly inDegree: number;
  readonly outDegree: number;
}

export interface CodeGraphEdge {
  readonly from: string;
  readonly to: string;
}

export interface CodeGraph {
  readonly projectRoot: string;
  readonly projectName: string;
  readonly generatedAt: number;
  readonly totalFiles: number;
  readonly focusFile?: string;
  readonly nodes: readonly CodeGraphNode[];
  readonly edges: readonly CodeGraphEdge[];
}

export interface CodeGraphResponse {
  readonly graph: CodeGraph | null;
  readonly touchedFiles: readonly string[];
}

export async function fetchCodeGraph(
  options: { readonly focusFile?: string; readonly refresh?: boolean; readonly signal?: AbortSignal } = {},
): Promise<CodeGraphResponse> {
  const token = readBrowserToken();
  if (!token) return { graph: null, touchedFiles: [] };
  const base = (process.env.NEXT_PUBLIC_VIPER_API_URL ?? "/viper-api").replace(/\/$/, "");
  const params = new URLSearchParams();
  if (options.focusFile) params.set("focus", options.focusFile);
  if (options.refresh) params.set("refresh", "1");
  const qs = params.toString();
  const response = await fetch(`${base}/api/pro/code-graph${qs ? `?${qs}` : ""}`, {
    method: "GET",
    cache: "no-store",
    signal: options.signal ?? null,
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw new Error(`HTTP_${response.status}`);
  return (await response.json()) as CodeGraphResponse;
}
