"use client";

import * as React from "react";
import { FileText, Video, X } from "lucide-react";
import { saveBlob } from "@/lib/viper/download";
import { ArtifactLightbox } from "./tool-views/artifacts/ArtifactLightbox";
import { openRightPreview } from "@/lib/chat/preview-event";
import type { AttachedImage } from "./use-image-attachment";

function formatAttachmentSize(size: number): string {
  if (size >= 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(size / 1024))} KB`;
}

function AttachmentThumbnail({ attachment, onOpen }: { readonly attachment: AttachedImage; readonly onOpen?: () => void }) {
  const isVideo = attachment.isVideo || attachment.mimeType.startsWith("video/");
  if (attachment.isDocument) {
    return (
      <button
        type="button"
        onClick={onOpen}
        aria-label={`Lihat pratinjau ${attachment.name}`}
        title="Klik untuk melihat pratinjau dokumen"
        className="flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-background text-primary ring-1 ring-border/50 transition-colors hover:bg-accent hover:text-[var(--brand-viper)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <FileText className="size-4" />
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

function AttachmentChip({ attachment, onRemove }: { readonly attachment: AttachedImage; readonly onRemove: () => void }) {
  const [lightboxOpen, setLightboxOpen] = React.useState(false);
  const isVideo = Boolean(attachment.isVideo || attachment.mimeType.startsWith("video/"));
  const canLightbox = !isVideo;

  const handleOpen = () => {
    if (attachment.isDocument) {
      openRightPreview({ name: attachment.name, url: attachment.previewUrl, mime: attachment.mimeType, bytes: attachment.size });
      return;
    }
    setLightboxOpen(true);
  };

  return (
    <>
      <div className="flex max-w-xs items-center gap-2 rounded-xl border border-border/80 bg-muted/60 p-1.5 pr-2.5">
        <AttachmentThumbnail attachment={attachment} onOpen={canLightbox ? handleOpen : undefined} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-medium text-foreground">{attachment.name}</p>
          <p className="text-[11px] text-muted-foreground">{formatAttachmentSize(attachment.size)}</p>
        </div>
        <button type="button" onClick={onRemove} aria-label="Hapus lampiran" title="Hapus lampiran"
          className="flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-background hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
          <X className="size-3.5" />
        </button>
      </div>
      {lightboxOpen && canLightbox ? (
        <ArtifactLightbox
          item={{ toolId: "composer-attachment", name: attachment.name, path: attachment.name, mime: attachment.mimeType, bytes: attachment.size, downloadUrl: attachment.previewUrl }}
          blobUrl={attachment.previewUrl}
          onClose={() => setLightboxOpen(false)}
          onDownload={() => saveBlob(attachment.file, attachment.name)}
        />
      ) : null}
    </>
  );
}

/** Preview chips for the attached images, videos and documents above the composer textarea (several allowed). */
export function AttachmentPreview({ attachments, onRemove }: {
  readonly attachments: readonly AttachedImage[]; readonly onRemove: (index: number) => void;
}) {
  return (
    <div className="mb-2 flex flex-wrap gap-2">
      {attachments.map((attachment, index) => (
        <AttachmentChip key={`${index}-${attachment.previewUrl}`} attachment={attachment} onRemove={() => onRemove(index)} />
      ))}
    </div>
  );
}