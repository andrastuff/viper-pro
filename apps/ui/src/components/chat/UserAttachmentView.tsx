"use client";

import * as React from "react";
import { Eye, FileImage, FileText, Maximize2 } from "lucide-react";
import { isMarkdownFile, isTextPreviewFile } from "@/lib/chat/downloads";
import type { ChatMessage } from "@/lib/chat/types";
import { saveBlob } from "@/lib/viper/download";
import { ArtifactLightbox } from "./tool-views/artifacts/ArtifactLightbox";

type MediaItem = NonNullable<ChatMessage["image"]>;

function triggerAttachmentDownload(src: string, name: string) {
  void fetch(src)
    .then((res) => (res.ok ? res.blob() : Promise.reject(new Error("Download failed"))))
    .then((blob) => saveBlob(blob, name))
    .catch(() => {
      const link = document.createElement("a");
      link.href = src;
      link.download = name;
      link.rel = "noopener";
      link.click();
    });
}

function attachmentDetails(image: MediaItem) {
  const raw = image.data;
  const src = /^(?:data:|blob:|https?:|\/)/.test(raw) ? raw : `data:${image.mimeType};base64,${raw}`;
  const isVideo = image.mimeType.startsWith("video/") || /\.(mp4|webm|mov|mkv|avi)$/i.test(image.name || "");
  const name = image.name || (isVideo ? "video.mp4" : "lampiran.png");
  return { isVideo, name, src };
}

function LightboxButton({ src, name, mime, label, className, children }: {
  readonly src: string; readonly name: string; readonly mime: string; readonly label: string;
  readonly className: string; readonly children: React.ReactNode;
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label={label} title={label} className={className}>
        {children}
      </button>
      {open ? (
        <ArtifactLightbox
          item={{ toolId: "user-attachment", name, path: name, mime, bytes: 0, downloadUrl: src }}
          blobUrl={src}
          onClose={() => setOpen(false)}
          onDownload={() => triggerAttachmentDownload(src, name)}
        />
      ) : null}
    </>
  );
}

function UserAttachment({ image }: { readonly image: MediaItem }) {
  const [failed, setFailed] = React.useState(false);
  const { isVideo, name, src } = attachmentDetails(image);

  if (failed) {
    return (
      <div className="inline-flex max-w-xs items-center gap-1.5 rounded-xl border border-border/70 bg-muted/60 px-2.5 py-1.5 text-xs text-muted-foreground">
        <FileImage className="size-3.5 shrink-0" />
        <span className="truncate">{name}</span>
      </div>
    );
  }
  if (isVideo) {
    return (
      <div className="overflow-hidden rounded-2xl border border-border/70 bg-black shadow-xs max-w-sm max-h-80">
        <video controls src={src} onError={() => setFailed(true)} className="h-auto w-full max-h-80 object-contain" />
      </div>
    );
  }
  if (isMarkdownFile(image.mimeType, name) || isTextPreviewFile(image.mimeType, name)) {
    return (
      <LightboxButton src={src} name={name} mime={image.mimeType} label={`Lihat file ${isMarkdownFile(image.mimeType, name) ? "Markdown " : ""}${name}`}
        className="inline-flex max-w-xs items-center gap-2 rounded-2xl border border-border/70 bg-muted/60 px-3 py-2 text-xs font-medium text-foreground hover:border-[var(--brand-viper)] hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <FileText className="size-4 shrink-0 text-[var(--brand-viper)]" />
        <span className="truncate">{name}</span>
        <Eye className="size-3.5 shrink-0 text-muted-foreground" />
      </LightboxButton>
    );
  }
  if (!image.mimeType.startsWith("image/")) {
    return (
      <a href={src} download={name} target="_blank" rel="noopener noreferrer"
        className="inline-flex max-w-xs items-center gap-2 rounded-2xl border border-border/70 bg-muted/60 px-3 py-2 text-xs font-medium text-foreground hover:border-[var(--brand-viper)] hover:bg-muted">
        <FileText className="size-4 shrink-0 text-[var(--brand-viper)]" />
        <span className="truncate">{name}</span>
      </a>
    );
  }
  return (
    <LightboxButton src={src} name={name} mime={image.mimeType || "image/png"} label={`Lihat gambar ${name}`}
      className="group/thumb relative overflow-hidden rounded-2xl border border-border/70 bg-muted shadow-xs max-w-xs max-h-72 cursor-zoom-in focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={name} onError={() => setFailed(true)} className="h-auto w-auto max-h-72 object-contain transition-transform duration-150 group-hover/thumb:scale-[1.02]" />
      <span aria-hidden className="pointer-events-none absolute right-2 bottom-2 flex items-center gap-1 rounded-full bg-black/65 px-2 py-1 text-[11px] font-medium text-white opacity-0 shadow-sm backdrop-blur-xs transition-opacity group-hover/thumb:opacity-100 group-focus-visible/thumb:opacity-100">
        <Maximize2 className="size-3" /><span>Lihat</span>
      </span>
    </LightboxButton>
  );
}

export function UserAttachmentList({ items }: { readonly items: readonly MediaItem[] }) {
  if (items.length === 0) return null;
  return (
    <div className="flex max-w-[85%] flex-wrap justify-end gap-2">
      {items.map((item, idx) => (
        <UserAttachment key={`${item.name ?? "att"}-${idx}`} image={item} />
      ))}
    </div>
  );
}
