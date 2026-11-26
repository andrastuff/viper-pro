"use client";

import * as React from "react";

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

async function processSelectedFile(file: File, setAttachment: (a: AttachedImage) => void) {
  const isImage = file.type.startsWith("image/");
  const isVideo = file.type.startsWith("video/") || /\.(mp4|webm|mov|mkv|avi)$/i.test(file.name);
  if (!isImage && !isVideo) return;

  const previewUrl = URL.createObjectURL(file);
  if (isVideo) {
    const thumb = await extractVideoThumbnail(file);
    setAttachment({ file, previewUrl, base64: thumb, mimeType: file.type || "video/mp4", name: file.name, size: file.size, isVideo: true });
    return;
  }

  const reader = new FileReader();
  reader.onload = () => {
    setAttachment({ file, previewUrl, base64: reader.result as string, mimeType: file.type || "image/png", name: file.name, size: file.size, isVideo: false });
  };
  reader.readAsDataURL(file);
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

export function useImageAttachment() {
  const [attachment, setAttachment] = React.useState<AttachedImage | null>(null);
  const [isDragging, setIsDragging] = React.useState(false);
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  const processFile = React.useCallback((file: File) => {
    void processSelectedFile(file, setAttachment);
  }, []);

  const handlePaste = React.useCallback((event: React.ClipboardEvent) => {
    const file = extractPastedMedia(event);
    if (file) processFile(file);
  }, [processFile]);

  const handleDrop = React.useCallback((event: React.DragEvent) => {
    event.preventDefault();
    setIsDragging(false);
    const files = event.dataTransfer?.files;
    if (files && files.length > 0) processFile(files[0]);
  }, [processFile]);

  const removeAttachment = React.useCallback(() => {
    if (attachment?.previewUrl) URL.revokeObjectURL(attachment.previewUrl);
    setAttachment(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }, [attachment]);

  return {
    attachment,
    isDragging,
    fileInputRef,
    handlePaste,
    handleDrop,
    handleDragOver: (e: React.DragEvent) => { e.preventDefault(); setIsDragging(true); },
    handleDragLeave: (e: React.DragEvent) => { e.preventDefault(); setIsDragging(false); },
    removeAttachment,
    openFilePicker: () => fileInputRef.current?.click(),
    onFileInputChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = e.target.files;
      if (files && files.length > 0) processFile(files[0]);
    },
  };
}
