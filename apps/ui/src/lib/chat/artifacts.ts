import { extractFileDiff } from "./line-diff";
import { extractTerminalData } from "./terminal";
import { toolKind } from "./tool-views";
import { extractMessageDownloads, fileTypeLabel, formatBytes } from "./downloads";
import { extractScreenshotData } from "@/components/chat/tool-views/browser/types";
import type { ChatMessage, ToolActivity } from "./types";

export type ArtifactKind = "file" | "chart" | "job" | "image";

export interface ArtifactFileDetails {
  readonly path: string;
  readonly mode: "create" | "overwrite" | "edit";
  readonly additions: number;
  readonly deletions: number;
  readonly toolId: string;
  readonly messageId: string;
}

export interface ArtifactJobDetails {
  readonly name: string;
  readonly command: string;
  readonly status: string;
  readonly progress?: { readonly percentage: number; readonly label?: string } | null;
  readonly toolId: string;
  readonly messageId: string;
}

export interface ArtifactDownloadDetails {
  readonly downloadUrl: string;
  readonly mime: string;
  readonly bytes: number;
  readonly path: string;
}

export interface ArtifactItem {
  readonly id: string;
  readonly kind: ArtifactKind;
  readonly title: string;
  readonly subtitle?: string;
  readonly metadata?: string;
  readonly toolId?: string;
  readonly messageId: string;
  readonly fileDetails?: ArtifactFileDetails;
  readonly jobDetails?: ArtifactJobDetails;
  readonly downloadDetails?: ArtifactDownloadDetails;
}

function extractCharts(message: ChatMessage): ArtifactItem[] {
  if (!message.charts || message.charts.length === 0) return [];
  return message.charts.map((chart, i) => ({
    id: `chart-${message.id}-${i}`,
    kind: "chart",
    title: chart.spec.title || `Grafik ${chart.spec.chartType}`,
    subtitle: chart.spec.chartType,
    messageId: message.id,
  }));
}

function extractFileArtifact(tool: ToolActivity, messageId: string): ArtifactItem | null {
  const diff = extractFileDiff(tool.name, tool.arguments);
  if (!diff) return null;
  return {
    id: `file-${diff.path}`,
    kind: "file",
    title: diff.path,
    subtitle: diff.label,
    metadata: `+${diff.totalAdditions} −${diff.totalDeletions}`,
    toolId: tool.id,
    messageId,
    fileDetails: {
      path: diff.path,
      mode: diff.mode,
      additions: diff.totalAdditions,
      deletions: diff.totalDeletions,
      toolId: tool.id,
      messageId,
    },
  };
}

function extractJobArtifact(tool: ToolActivity, messageId: string): ArtifactItem {
  const term = extractTerminalData(tool);
  return {
    id: `job-${tool.id}`,
    kind: "job",
    title: tool.title,
    subtitle: term?.command || tool.name,
    metadata: term?.progress ? `${term.progress.percentage}%` : tool.status,
    toolId: tool.id,
    messageId,
    jobDetails: {
      name: tool.title,
      command: term?.command || tool.name,
      status: tool.status,
      progress: term?.progress,
      toolId: tool.id,
      messageId,
    },
  };
}

function extractDownloadArtifacts(message: ChatMessage): ArtifactItem[] {
  const downloads = extractMessageDownloads(message.tools);
  const items: ArtifactItem[] = downloads.map((dl) => ({
    id: `download-${dl.downloadUrl}`,
    kind: dl.mime.startsWith("image/") ? "image" : "file",
    title: dl.name,
    subtitle: formatBytes(dl.bytes),
    metadata: fileTypeLabel(dl.name),
    toolId: dl.toolId,
    messageId: message.id,
    downloadDetails: {
      downloadUrl: dl.downloadUrl,
      mime: dl.mime,
      bytes: dl.bytes,
      path: dl.path,
    },
  }));

  for (const tool of message.tools) {
    const sc = extractScreenshotData(tool);
    if (sc?.downloadUrl && !items.some((i) => i.downloadDetails?.downloadUrl === sc.downloadUrl)) {
      const name = sc.path ? sc.path.split("/").pop() ?? "screenshot.png" : "screenshot.png";
      items.push({
        id: `screenshot-${sc.downloadUrl}`,
        kind: "image",
        title: name,
        subtitle: sc.url.replace(/^https?:\/\//, "").slice(0, 32),
        metadata: "PNG",
        toolId: tool.id,
        messageId: message.id,
        downloadDetails: {
          downloadUrl: sc.downloadUrl,
          mime: "image/png",
          bytes: 0,
          path: sc.path,
        },
      });
    }
  }

  return items;
}

/** Extracts all unique artifacts (files, downloads, charts, jobs) generated across conversation messages. */
export function extractConversationArtifacts(messages: readonly ChatMessage[]): readonly ArtifactItem[] {
  const otherArtifacts: ArtifactItem[] = [];
  const filesByPath = new Map<string, ArtifactItem>();
  const downloadsByUrl = new Map<string, ArtifactItem>();

  for (const message of messages) {
    if (message.role !== "assistant") continue;
    otherArtifacts.push(...extractCharts(message));

    for (const dl of extractDownloadArtifacts(message)) {
      if (dl.downloadDetails) downloadsByUrl.set(dl.downloadDetails.downloadUrl, dl);
    }

    for (const tool of message.tools) {
      const kind = toolKind(tool.name);
      if (kind === "file-write" || kind === "file-edit") {
        const fileItem = extractFileArtifact(tool, message.id);
        if (fileItem) filesByPath.set(fileItem.title, fileItem);
      } else if (kind === "job") {
        otherArtifacts.push(extractJobArtifact(tool, message.id));
      }
    }
  }

  return [...downloadsByUrl.values(), ...filesByPath.values(), ...otherArtifacts];
}
