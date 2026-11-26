"use client";

import * as React from "react";
import { Video, X } from "lucide-react";
import type { AttachedImage } from "./use-image-attachment";

function formatAttachmentSize(size: number): string {
  if (size >= 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(size / 1024))} KB`;
}

function AttachmentThumbnail({ attachment }: { readonly attachment: AttachedImage }) {
  const isVideo = attachment.isVideo || attachment.mimeType.startsWith("video/");
  if (isVideo) {
    return (
      <div className="relative flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-black text-white ring-1 ring-border/50">
        {attachment.base64 ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img src={attachment.base64} alt={attachment.name} className="size-full object-cover opacity-80" />
        ) : null}
        <span className="absolute inset-0 flex items-center justify-center bg-black/30">
          <Video className="size-4 text-white" />
        </span>
      </div>
    );
  }
  return (
    /* eslint-disable-next-line @next/next/no-img-element */
    <img src={attachment.previewUrl} alt={attachment.name} className="size-10 shrink-0 rounded-lg object-cover ring-1 ring-border/50" />
  );
}

/** Compact preview chip for an attached image or video above the composer textarea. */
export function AttachmentPreview({ attachment, onRemove }: { readonly attachment: AttachedImage; readonly onRemove: () => void }) {
  return (
    <div className="mb-2 flex max-w-xs items-center gap-2 rounded-xl border border-border/80 bg-muted/60 p-1.5 pr-2.5">
      <AttachmentThumbnail attachment={attachment} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-xs font-medium text-foreground">{attachment.name}</p>
        <p className="text-[11px] text-muted-foreground">{formatAttachmentSize(attachment.size)}</p>
      </div>
      <button type="button" onClick={onRemove} aria-label="Hapus lampiran" title="Hapus lampiran"
        className="flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-background hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
        <X className="size-3.5" />
      </button>
    </div>
  );
}
