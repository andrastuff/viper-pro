export interface WorkspaceAttachment {
  readonly path: string;
  readonly name: string;
  readonly mimeType: string;
  readonly isVideo: boolean;
  readonly isDocument?: boolean;
  readonly previewUrl: string;
}

const IMAGE_NOTE_RE = /\[File lampiran tersimpan di workspace:\s*([^\]]+)\]/gi;
const VIDEO_NOTE_RE = /\[Video terlampir dan tersimpan di workspace:\s*([^\s(\]]+)[^\]]*\]/gi;
const DOC_NOTE_RE = /\[Dokumen terlampir dan tersimpan di workspace:\s*([^\s(\]]+)[^\]]*\]/gi;

const MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif",
  ".mp4": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm", ".mkv": "video/x-matroska", ".avi": "video/x-msvideo",
  ".pdf": "application/pdf", ".txt": "text/plain", ".md": "text/markdown", ".csv": "text/csv", ".json": "application/json",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".zip": "application/zip",
};

export function guessAttachmentMime(name: string, isVideo = false, isDocument = false): string {
  const dot = name.lastIndexOf(".");
  const ext = dot >= 0 ? name.slice(dot).toLowerCase() : "";
  return MIME_BY_EXT[ext] ?? (isVideo ? "video/mp4" : (isDocument ? "application/octet-stream" : "image/png"));
}

function buildWorkspaceAttachment(rawPath: string, isVideoHint: boolean, isDocHint: boolean): WorkspaceAttachment | null {
  const normalized = rawPath.trim().replace(/\\/g, "/");
  if (!/^input\/[a-zA-Z0-9._-]+$/.test(normalized)) return null;
  const name = normalized.slice("input/".length);
  const isVideo = isVideoHint || /\.(mp4|mov|webm|mkv|avi)$/i.test(name);
  const isDocument = isDocHint && !isVideo;
  return {
    path: normalized,
    name,
    mimeType: guessAttachmentMime(name, isVideo, isDocument),
    isVideo,
    isDocument,
    previewUrl: `/api/attachment?path=${encodeURIComponent(normalized)}`,
  };
}

/**
 * Separates auto-injected attachment notes from visible user bubble text while preserving metadata.
 */
export function extractUserAttachments(rawText: string): {
  readonly cleanText: string;
  readonly attachments: readonly WorkspaceAttachment[];
} {
  const found = new Map<string, WorkspaceAttachment>();

  const collect = (pattern: RegExp, isVideoHint: boolean, isDocHint: boolean, text: string) =>
    text.replace(pattern, (_full, rawPath: string) => {
      const item = buildWorkspaceAttachment(rawPath, isVideoHint, isDocHint);
      if (item && !found.has(item.path)) found.set(item.path, item);
      return "";
    });

  let stripped = collect(IMAGE_NOTE_RE, false, false, rawText);
  stripped = collect(VIDEO_NOTE_RE, true, false, stripped);
  stripped = collect(DOC_NOTE_RE, false, true, stripped);
  const cleanText = stripped.replace(/\n{3,}/g, "\n\n").trim();

  return { cleanText, attachments: [...found.values()] };
}
