"use client";

import * as React from "react";

export interface AttachedImage {
  readonly file: File;
  readonly previewUrl: string;
  readonly base64: string;
  readonly mimeType: string;
  readonly name: string;
  readonly size: number;
}

function extractPastedImage(event: React.ClipboardEvent): File | null {
  const items = event.clipboardData?.items;
  if (!items) return null;
  for (let i = 0; i < items.length; i++) {
    if (items[i].type.startsWith("image/")) {
      return items[i].getAsFile();
    }
  }
  return null;
}

export function useImageAttachment() {
  const [attachment, setAttachment] = React.useState<AttachedImage | null>(null);
  const [isDragging, setIsDragging] = React.useState(false);
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  const processFile = React.useCallback((file: File) => {
    if (!file.type.startsWith("image/")) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      const previewUrl = URL.createObjectURL(file);
      setAttachment({
        file,
        previewUrl,
        base64: dataUrl,
        mimeType: file.type || "image/png",
        name: file.name,
        size: file.size,
      });
    };
    reader.readAsDataURL(file);
  }, []);

  const handlePaste = React.useCallback((event: React.ClipboardEvent) => {
    const file = extractPastedImage(event);
    if (file) processFile(file);
  }, [processFile]);

  const handleDrop = React.useCallback((event: React.DragEvent) => {
    event.preventDefault();
    setIsDragging(false);
    const files = event.dataTransfer?.files;
    if (files && files.length > 0 && files[0].type.startsWith("image/")) {
      processFile(files[0]);
    }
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
