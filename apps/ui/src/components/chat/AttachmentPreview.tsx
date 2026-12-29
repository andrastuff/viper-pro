"use client";

import * as React from "react";
import { FileText, Video, X } from "lucide-react";
import { isMarkdownFile, isTextPreviewFile } from "@/lib/chat/downloads";
import { saveBlob } from "@/lib/viper/download";
import { ArtifactLightbox } from "./tool-views/artifacts/ArtifactLightbox";
import type { AttachedImage } from "./use-image-attachment";

function formatAttachmentSize(size: number): string {
  if (size >= 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(size / 1024))} KB`;
}

function AttachmentThumbnail({ attachment, onOpen }: { readonly attachment: AttachedImage; readonly onOpen?: () => void }) {
  const isVideo = attachment.isVideo || attachment.mimeType.startsWith("video/");
  if (attachment.isDocument) {
    const icon = (
      <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-background text-primary ring-1 ring-border/50">
        <FileText className="size-4" />
      </div>
    );
    if (!onOpen) return icon;
    return (
      <button type="button" onClick={onOpen} aria-label={`Lihat pratinjau ${attachment.name}`} title="Klik untuk melihat Markdown"
        className="shrink-0 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {icon}
      </button>
    );
  }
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
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Lihat pratinjau ${attachment.name}`}
      title="Klik untuk perbesar gambar"
      className="size-10 shrink-0 overflow-hidden rounded-lg ring-1 ring-border/50 cursor-zoom-in focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={attachment.previewUrl} alt={attachment.name} className="size-full object-cover" />
    </button>
  );
}

/** Compact preview chip for an attached image, video, or document above the composer textarea. */
export function AttachmentPreview({ attachment, onRemove }: { readonly attachment: AttachedImage; readonly onRemove: () => void }) {
  const [lightboxOpen, setLightboxOpen] = React.useState(false);
  const isVideo = Boolean(attachment.isVideo || attachment.mimeType.startsWith("video/"));
  const isMd = isMarkdownFile(attachment.mimeType, attachment.name);
  const canLightbox = !isVideo && (!attachment.isDocument || isMd || isTextPreviewFile(attachment.mimeType, attachment.name));

  return (
    <>
      <div className="flex min-w-0 max-w-[min(100%,240px)] items-center gap-2 rounded-xl border border-border/80 bg-muted/45 p-1.5">
        <AttachmentThumbnail attachment={attachment} onOpen={canLightbox ? () => setLightboxOpen(true) : undefined} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-medium text-foreground" title={attachment.name}>{attachment.name}</p>
          <p className="text-[11px] text-muted-foreground">{formatAttachmentSize(attachment.size)}</p>
        </div>
        <button type="button" onClick={onRemove} aria-label={`Hapus lampiran ${attachment.name}`} title="Hapus lampiran"
          className="flex size-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-background hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
          <X className="size-3.5" />
        </button>
      </div>
      {lightboxOpen && canLightbox ? (
        <ArtifactLightbox
          item={{ toolId: "composer-attachment", name: attachment.name, path: attachment.name, mime: isMd ? "text/markdown" : attachment.mimeType, bytes: attachment.size, downloadUrl: attachment.previewUrl }}
          blobUrl={attachment.previewUrl}
          onClose={() => setLightboxOpen(false)}
          onDownload={() => saveBlob(attachment.file, attachment.name)}
        />
      ) : null}
    </>
  );
}

export function AttachmentPreviewList({ attachments, onRemove }: {
  readonly attachments: readonly AttachedImage[];
  readonly onRemove: (id: string) => void;
}) {
  if (attachments.length === 0) return null;
  return (
    <div className="mb-2 flex max-h-[min(22dvh,9rem)] flex-wrap gap-2 overflow-y-auto p-0.5">
      {attachments.map((attachment) => (
        <AttachmentPreview key={attachment.id} attachment={attachment} onRemove={() => onRemove(attachment.id)} />
      ))}
    </div>
  );
}
