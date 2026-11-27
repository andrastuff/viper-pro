"use client";

import * as React from "react";

export const MAX_ATTACHMENT_BYTES = Number.POSITIVE_INFINITY;
export const ACCEPTED_MEDIA_TYPES = "*/*";
const MAX_INLINE_VISION_DIM = 1568;
const MAX_INLINE_IMAGE_B64 = 180_000;

export interface AttachedImage {
  readonly file: File;
  readonly previewUrl: string;
  readonly base64: string;
  readonly mimeType: string;
  readonly inlineMimeType?: string;
  readonly name: string;
  readonly size: number;
  readonly isVideo?: boolean;
  readonly isDocument?: boolean;
}

function extractPastedMedia(event: React.ClipboardEvent): File | null {
  const items = event.clipboardData?.items;
  if (!items) return null;
  for (let i = 0; i < items.length; i++) {
    if (items[i].kind === "file") {
      const file = items[i].getAsFile();
      if (file) return file;
    }
  }
  return null;
}

function extractVideoThumbnail(file: File): Promise<string> {
  return new Promise((resolve) => {
    try {
      const video = document.createElement("video");
      video.preload = "metadata";
      video.src = URL.createObjectURL(file);
      video.muted = true;
      video.playsInline = true;
      video.currentTime = 0.5;
      video.onseeked = () => {
        try {
          const canvas = document.createElement("canvas");
          const width = Math.min(video.videoWidth || 640, 640);
          const height = Math.round((width / (video.videoWidth || 1)) * (video.videoHeight || 1)) || 360;
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext("2d");
          ctx?.drawImage(video, 0, 0, width, height);
          const thumb = canvas.toDataURL("image/jpeg", 0.8);
          URL.revokeObjectURL(video.src);
          resolve(thumb);
        } catch {
          URL.revokeObjectURL(video.src);
          resolve("");
        }
      };
      video.onerror = () => {
        URL.revokeObjectURL(video.src);
        resolve("");
      };
    } catch {
      resolve("");
    }
  });
}

function validateMediaFile(file: File): { isVideo: boolean; isDocument: boolean } | { error: string } {
  if (file.size === 0) return { error: "File lampiran kosong." };
  const isImage = file.type.startsWith("image/") || /\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name);
  const isVideo = file.type.startsWith("video/") || /\.(mp4|webm|mov|mkv|avi)$/i.test(file.name);
  return { isVideo, isDocument: !isImage && !isVideo };
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(new Error("Failed to read file"));
    reader.readAsDataURL(file);
  });
}

async function optimizeImageForModel(file: File): Promise<{ dataUrl: string; mimeType: string }> {
  const fallbackMime = file.type || "image/png";
  const raw = await readAsDataUrl(file);
  if (raw.length <= MAX_INLINE_IMAGE_B64 || typeof document === "undefined") {
    return { dataUrl: raw, mimeType: fallbackMime };
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(1, MAX_INLINE_VISION_DIM / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
        const width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
        const height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) { resolve({ dataUrl: raw, mimeType: fallbackMime }); return; }
        ctx.drawImage(img, 0, 0, width, height);
        const hi = canvas.toDataURL("image/jpeg", 0.85);
        const chosen = hi.length <= MAX_INLINE_IMAGE_B64 ? hi : canvas.toDataURL("image/jpeg", 0.7);
        resolve({ dataUrl: chosen, mimeType: "image/jpeg" });
      } catch {
        resolve({ dataUrl: raw, mimeType: fallbackMime });
      }
    };
    img.onerror = () => resolve({ dataUrl: raw, mimeType: fallbackMime });
    img.src = raw;
  });
}

async function buildAttachment(file: File, kind: { isVideo: boolean; isDocument: boolean }): Promise<AttachedImage> {
  const previewUrl = URL.createObjectURL(file);
  try {
    if (kind.isDocument) {
      return {
        file, previewUrl, base64: "", mimeType: file.type || "application/octet-stream",
        name: file.name, size: file.size, isDocument: true,
      };
    }
    if (kind.isVideo) {
      const base64 = await extractVideoThumbnail(file);
      return {
        file, previewUrl, base64, mimeType: file.type || "video/mp4",
        inlineMimeType: "image/jpeg", name: file.name, size: file.size, isVideo: true,
      };
    }
    const { dataUrl, mimeType } = await optimizeImageForModel(file);
    return {
      file, previewUrl, base64: dataUrl, mimeType: file.type || "image/png",
      inlineMimeType: mimeType, name: file.name, size: file.size,
    };
  } catch (err) {
    URL.revokeObjectURL(previewUrl);
    throw err;
  }
}

async function persistAttachment(attachment: AttachedImage): Promise<{ relativePath: string; isVideo?: boolean } | undefined> {
  try {
    const formData = new FormData();
    formData.append("file", attachment.file);
    const res = await fetch("/api/attachment", { method: "POST", body: formData });
    if (!res.ok) return undefined;
    const json = (await res.json()) as { relativePath?: string; isVideo?: boolean };
    return json.relativePath ? { relativePath: json.relativePath, isVideo: json.isVideo } : undefined;
  } catch {
    return undefined;
  }
}

function formatSizeLabel(sizeBytes: number): string {
  if (sizeBytes >= 1024 * 1024) return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(sizeBytes / 1024))} KB`;
}

function formatAttachmentNote(savedPath: string, isVideo: boolean, isDocument: boolean, sizeBytes: number): string {
  const sizeLabel = formatSizeLabel(sizeBytes);
  if (isDocument) {
    return `\n\n[Dokumen terlampir dan tersimpan di workspace: ${savedPath} (${sizeLabel}). Gunakan tools seperti os_file_read, python_execute, atau skill_execute untuk membaca atau menganalisis isinya.]`;
  }
  if (isVideo) {
    return `\n\n[Video terlampir dan tersimpan di workspace: ${savedPath} (${sizeLabel}). Thumbnail adegan video disertakan dalam konteks visual. Gunakan ffmpeg untuk mengekstrak keyframes atau audio untuk mendeskripsikan isi video secara lengkap.]`;
  }
  return `\n\n[File lampiran tersimpan di workspace: ${savedPath}]`;
}

export async function prepareAttachment(attachment: AttachedImage) {
  const isVideo = Boolean(attachment.isVideo || attachment.mimeType.startsWith("video/"));
  const isDocument = Boolean(attachment.isDocument);
  const payload = !isDocument && attachment.base64
    ? { data: attachment.base64, mimeType: attachment.inlineMimeType ?? (isVideo ? "image/jpeg" : attachment.mimeType), name: attachment.name }
    : undefined;

  const saved = await persistAttachment(attachment);
  const note = saved?.relativePath ? formatAttachmentNote(saved.relativePath, isVideo, isDocument, attachment.size) : undefined;
  return { payload, note };
}

function useAttachmentState() {
  const [attachment, setAttachment] = React.useState<AttachedImage | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const previewUrlRef = React.useRef<string | null>(null);
  const selectionSeqRef = React.useRef(0);

  const replaceAttachment = React.useCallback((next: AttachedImage | null) => {
    const prev = previewUrlRef.current;
    if (prev && prev !== next?.previewUrl) URL.revokeObjectURL(prev);
    previewUrlRef.current = next?.previewUrl ?? null;
    setAttachment(next);
  }, []);

  React.useEffect(() => () => {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
  }, []);

  const loadFile = React.useCallback((file: File) => {
    const check = validateMediaFile(file);
    if ("error" in check) { setError(check.error); return; }
    setError(null);
    const seq = ++selectionSeqRef.current;
    void buildAttachment(file, check).then((next) => {
      if (seq !== selectionSeqRef.current) { URL.revokeObjectURL(next.previewUrl); return; }
      replaceAttachment(next);
    }).catch(() => {
      if (seq === selectionSeqRef.current) setError("Gagal memproses file lampiran.");
    });
  }, [replaceAttachment]);

  const clearAttachment = React.useCallback(() => {
    selectionSeqRef.current += 1;
    setError(null);
    replaceAttachment(null);
  }, [replaceAttachment]);

  return { attachment, error, loadFile, clearAttachment };
}

export function useImageAttachment(disabled = false) {
  const { attachment, error, loadFile, clearAttachment } = useAttachmentState();
  const [isDragging, setIsDragging] = React.useState(false);
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  const handlePaste = React.useCallback((event: React.ClipboardEvent) => {
    if (disabled) return;
    const file = extractPastedMedia(event);
    if (file) loadFile(file);
  }, [disabled, loadFile]);

  const handleDrop = React.useCallback((event: React.DragEvent) => {
    event.preventDefault();
    setIsDragging(false);
    const file = disabled ? undefined : event.dataTransfer?.files?.[0];
    if (file) loadFile(file);
  }, [disabled, loadFile]);

  const handleDragOver = React.useCallback((e: React.DragEvent) => {
    e.preventDefault();
    if (!disabled) setIsDragging(true);
  }, [disabled]);

  const handleDragLeave = React.useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  }, []);

  const removeAttachment = React.useCallback(() => {
    clearAttachment();
    if (fileInputRef.current) fileInputRef.current.value = "";
  }, [clearAttachment]);

  const openFilePicker = React.useCallback(() => {
    if (!disabled) fileInputRef.current?.click();
  }, [disabled]);

  const onFileInputChange = React.useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) loadFile(file);
  }, [loadFile]);

  return {
    attachment, error, isDragging, fileInputRef,
    handlePaste, handleDrop, handleDragOver, handleDragLeave,
    removeAttachment, openFilePicker, onFileInputChange,
  };
}
