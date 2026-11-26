"use client";

import * as React from "react";

export const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024;
export const ACCEPTED_MEDIA_TYPES = "image/*,video/mp4,video/webm,video/quicktime,.mkv,.avi";

export interface AttachedImage {
  readonly file: File;
  readonly previewUrl: string;
  readonly base64: string;
  readonly mimeType: string;
  readonly name: string;
  readonly size: number;
  readonly isVideo?: boolean;
}

function extractPastedMedia(event: React.ClipboardEvent): File | null {
  const items = event.clipboardData?.items;
  if (!items) return null;
  for (let i = 0; i < items.length; i++) {
    const type = items[i].type;
    if (type.startsWith("image/") || type.startsWith("video/")) {
      return items[i].getAsFile();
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

function validateMediaFile(file: File): { isVideo: boolean } | { error: string } {
  const isImage = file.type.startsWith("image/");
  const isVideo = file.type.startsWith("video/") || /\.(mp4|webm|mov|mkv|avi)$/i.test(file.name);
  if (!isImage && !isVideo) {
    return { error: "Format file tidak didukung. Pilih gambar atau video." };
  }
  if (file.size === 0) {
    return { error: "File lampiran kosong." };
  }
  if (file.size > MAX_ATTACHMENT_BYTES) {
    return { error: "Ukuran file melebihi batas maksimal 50 MB." };
  }
  return { isVideo };
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(new Error("Failed to read file"));
    reader.readAsDataURL(file);
  });
}

async function buildAttachment(file: File, isVideo: boolean): Promise<AttachedImage> {
  const previewUrl = URL.createObjectURL(file);
  try {
    const base64 = isVideo ? await extractVideoThumbnail(file) : await readAsDataUrl(file);
    const fallbackMime = isVideo ? "video/mp4" : "image/png";
    return { file, previewUrl, base64, mimeType: file.type || fallbackMime, name: file.name, size: file.size, isVideo };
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

function formatAttachmentNote(savedPath: string, isVideo: boolean, sizeBytes: number): string {
  if (isVideo) {
    const sizeMb = (sizeBytes / (1024 * 1024)).toFixed(1);
    return `\n\n[Video terlampir dan tersimpan di workspace: ${savedPath} (${sizeMb} MB). Thumbnail adegan video disertakan dalam konteks visual. Gunakan ffmpeg untuk mengekstrak keyframes atau audio untuk mendeskripsikan isi video secara lengkap.]`;
  }
  return `\n\n[File lampiran tersimpan di workspace: ${savedPath}]`;
}

export async function prepareAttachment(attachment: AttachedImage) {
  const isVideo = Boolean(attachment.isVideo || attachment.mimeType.startsWith("video/"));
  const payload = attachment.base64
    ? { data: attachment.base64, mimeType: isVideo ? "image/jpeg" : attachment.mimeType, name: attachment.name }
    : undefined;

  const saved = await persistAttachment(attachment);
  const note = saved?.relativePath ? formatAttachmentNote(saved.relativePath, isVideo, attachment.size) : undefined;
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
    void buildAttachment(file, check.isVideo).then((next) => {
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
