"use client";

import * as React from "react";
import type { AttachmentImagePayload } from "@/lib/chat/types";

export const MAX_ATTACHMENT_BYTES = Number.POSITIVE_INFINITY;
export const MAX_ATTACHMENTS = 10;
export const ACCEPTED_MEDIA_TYPES = "*/*";
export const DROP_FILES_EVENT = "viper:drop-files";
const MAX_INLINE_VISION_DIM = 1568;
const MAX_INLINE_IMAGE_B64 = 180_000;

export interface AttachedImage {
  readonly id: string;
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

function nextAttachmentId(): string {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID() : `att-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function extractPastedFiles(event: React.ClipboardEvent): File[] {
  const items = event.clipboardData?.items;
  if (!items) return [];
  const files: File[] = [];
  for (let i = 0; i < items.length; i++) {
    const file = items[i]?.kind === "file" ? items[i]?.getAsFile() : null;
    if (file) files.push(file);
  }
  return files;
}

function extractVideoThumbnail(file: File): Promise<string> {
  return new Promise((resolve) => {
    try {
      const video = Object.assign(document.createElement("video"), { preload: "metadata", src: URL.createObjectURL(file), muted: true, playsInline: true, currentTime: 0.5 });
      video.onseeked = () => {
        try {
          const width = Math.min(video.videoWidth || 640, 640);
          const height = Math.round((width / (video.videoWidth || 1)) * (video.videoHeight || 1)) || 360;
          const canvas = Object.assign(document.createElement("canvas"), { width, height });
          canvas.getContext("2d")?.drawImage(video, 0, 0, width, height);
          const thumb = canvas.toDataURL("image/jpeg", 0.8);
          URL.revokeObjectURL(video.src); resolve(thumb);
        } catch { URL.revokeObjectURL(video.src); resolve(""); }
      };
      video.onerror = () => { URL.revokeObjectURL(video.src); resolve(""); };
    } catch { resolve(""); }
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
  if (raw.length <= MAX_INLINE_IMAGE_B64 || typeof document === "undefined") return { dataUrl: raw, mimeType: fallbackMime };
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
      } catch { resolve({ dataUrl: raw, mimeType: fallbackMime }); }
    };
    img.onerror = () => resolve({ dataUrl: raw, mimeType: fallbackMime });
    img.src = raw;
  });
}

async function buildAttachment(file: File, kind: { isVideo: boolean; isDocument: boolean }): Promise<AttachedImage> {
  const previewUrl = URL.createObjectURL(file);
  const id = nextAttachmentId();
  try {
    if (kind.isDocument) {
      return { id, file, previewUrl, base64: "", mimeType: file.type || "application/octet-stream", name: file.name, size: file.size, isDocument: true };
    }
    if (kind.isVideo) {
      const base64 = await extractVideoThumbnail(file);
      return { id, file, previewUrl, base64, mimeType: file.type || "video/mp4", inlineMimeType: "image/jpeg", name: file.name, size: file.size, isVideo: true };
    }
    const { dataUrl, mimeType } = await optimizeImageForModel(file);
    return { id, file, previewUrl, base64: dataUrl, mimeType: file.type || "image/png", inlineMimeType: mimeType, name: file.name, size: file.size };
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
  } catch { return undefined; }
}

function formatSizeLabel(sizeBytes: number): string {
  if (sizeBytes >= 1024 * 1024) return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(sizeBytes / 1024))} KB`;
}

function formatAttachmentNote(savedPath: string, isVideo: boolean, isDocument: boolean, sizeBytes: number): string {
  const sizeLabel = formatSizeLabel(sizeBytes);
  if (isDocument) return `\n\n[Dokumen terlampir dan tersimpan di workspace: ${savedPath} (${sizeLabel}). Gunakan tools seperti os_file_read, python_execute, atau skill_execute untuk membaca atau menganalisis isinya.]`;
  if (isVideo) return `\n\n[Video terlampir dan tersimpan di workspace: ${savedPath} (${sizeLabel}). Thumbnail adegan video disertakan dalam konteks visual. Gunakan ffmpeg untuk mengekstrak keyframes atau audio untuk mendeskripsikan isi video secara lengkap.]`;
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

export async function prepareAttachments(attachments: readonly AttachedImage[]): Promise<{
  readonly images: readonly AttachmentImagePayload[];
  readonly note: string;
}> {
  const settled = await Promise.all(attachments.map(prepareAttachment));
  const images = settled.flatMap((item) => (item.payload ? [item.payload] : []));
  const note = settled.map((item) => item.note ?? "").join("");
  return { images, note };
}

async function processQueuedFiles(files: readonly File[], slotsLeft: number): Promise<{ readonly built: AttachedImage[]; readonly error: string | null }> {
  let error: string | null = files.length > slotsLeft ? `Maksimal ${MAX_ATTACHMENTS} lampiran per pesan.` : null;
  const accepted: { file: File; kind: { isVideo: boolean; isDocument: boolean } }[] = [];
  for (const file of files.slice(0, Math.max(0, slotsLeft))) {
    const check = validateMediaFile(file);
    if ("error" in check) error = check.error;
    else accepted.push({ file, kind: check });
  }
  const built: AttachedImage[] = [];
  const results = await Promise.allSettled(accepted.map((item) => buildAttachment(item.file, item.kind)));
  for (const res of results) {
    if (res.status === "fulfilled") built.push(res.value);
    else error = "Gagal memproses file lampiran.";
  }
  return { built, error };
}

function useAttachmentList() {
  const [attachments, setAttachments] = React.useState<AttachedImage[]>([]);
  const [error, setError] = React.useState<string | null>(null);
  const itemsRef = React.useRef<AttachedImage[]>([]);
  const epochRef = React.useRef(0);

  React.useEffect(() => () => {
    epochRef.current += 1;
    for (const item of itemsRef.current) URL.revokeObjectURL(item.previewUrl);
    itemsRef.current = [];
  }, []);

  const addFiles = React.useCallback((fileList: readonly File[]) => {
    if (fileList.length === 0) return;
    const slots = MAX_ATTACHMENTS - itemsRef.current.length;
    if (slots <= 0) { setError(`Maksimal ${MAX_ATTACHMENTS} lampiran per pesan.`); return; }
    const epoch = epochRef.current;
    void processQueuedFiles(fileList, slots).then(({ built, error: nextError }) => {
      if (epoch !== epochRef.current) {
        for (const item of built) URL.revokeObjectURL(item.previewUrl);
        return;
      }
      setError(nextError);
      if (built.length === 0) return;
      const room = Math.max(0, MAX_ATTACHMENTS - itemsRef.current.length);
      const keep = built.slice(0, room);
      for (const dropped of built.slice(room)) URL.revokeObjectURL(dropped.previewUrl);
      if (keep.length > 0) {
        itemsRef.current = [...itemsRef.current, ...keep];
        setAttachments(itemsRef.current);
      }
    });
  }, []);

  const removeOne = React.useCallback((id: string) => {
    const target = itemsRef.current.find((item) => item.id === id);
    if (target) URL.revokeObjectURL(target.previewUrl);
    itemsRef.current = itemsRef.current.filter((item) => item.id !== id);
    setAttachments(itemsRef.current);
    setError(null);
  }, []);

  const clearAll = React.useCallback(() => {
    epochRef.current += 1;
    for (const item of itemsRef.current) URL.revokeObjectURL(item.previewUrl);
    itemsRef.current = [];
    setAttachments([]);
    setError(null);
  }, []);

  return { attachments, error, addFiles, removeOne, clearAll };
}

export function useImageAttachment(disabled = false) {
  const { attachments, error, addFiles, removeOne, clearAll } = useAttachmentList();
  const [isDragging, setIsDragging] = React.useState(false);
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    const onGlobalDrop = (event: Event) => {
      if (disabled) return;
      const files = (event as CustomEvent<readonly File[]>).detail;
      if (Array.isArray(files) && files.length > 0) addFiles(files);
    };
    window.addEventListener(DROP_FILES_EVENT, onGlobalDrop);
    return () => window.removeEventListener(DROP_FILES_EVENT, onGlobalDrop);
  }, [disabled, addFiles]);

  const handlePaste = React.useCallback((event: React.ClipboardEvent) => {
    if (disabled) return;
    const files = extractPastedFiles(event);
    if (files.length > 0) addFiles(files);
  }, [disabled, addFiles]);

  const handleDrop = React.useCallback((event: React.DragEvent) => {
    event.preventDefault();
    setIsDragging(false);
    const files = disabled ? [] : Array.from(event.dataTransfer?.files ?? []);
    if (files.length > 0) addFiles(files);
  }, [disabled, addFiles]);

  const handleDragOver = React.useCallback((e: React.DragEvent) => {
    e.preventDefault();
    if (!disabled) setIsDragging(true);
  }, [disabled]);

  const handleDragLeave = React.useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  }, []);

  const clearAttachments = React.useCallback(() => {
    clearAll();
    if (fileInputRef.current) fileInputRef.current.value = "";
  }, [clearAll]);

  const openFilePicker = React.useCallback(() => {
    if (!disabled) fileInputRef.current?.click();
  }, [disabled]);

  const onFileInputChange = React.useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    if (files.length > 0) addFiles(files);
    e.target.value = "";
  }, [addFiles]);

  return {
    attachments, error, isDragging, fileInputRef,
    handlePaste, handleDrop, handleDragOver, handleDragLeave,
    removeAttachment: removeOne, clearAttachments, openFilePicker, onFileInputChange,
  };
}
