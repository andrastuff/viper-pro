"use client";

import * as React from "react";
import { UploadCloud } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { DROP_FILES_EVENT } from "./use-image-attachment";

function hasFilesTransfer(event: DragEvent): boolean {
  const types = event.dataTransfer?.types;
  if (!types) return false;
  return Array.from(types).includes("Files");
}

function usePageDropState(disabled: boolean) {
  const [active, setActive] = React.useState(false);
  const depthRef = React.useRef(0);

  React.useEffect(() => {
    const reset = () => { depthRef.current = 0; setActive(false); };
    const onDragEnter = (e: DragEvent) => {
      if (disabled || !hasFilesTransfer(e)) return;
      e.preventDefault();
      depthRef.current += 1;
      setActive(true);
    };
    const onDragOver = (e: DragEvent) => {
      if (!hasFilesTransfer(e)) return;
      e.preventDefault();
      if (!disabled && e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    };
    const onDragLeave = (e: DragEvent) => {
      if (!hasFilesTransfer(e)) return;
      e.preventDefault();
      depthRef.current = Math.max(0, depthRef.current - 1);
      if (depthRef.current === 0) setActive(false);
    };
    const onDrop = (e: DragEvent) => {
      if (!hasFilesTransfer(e)) return;
      e.preventDefault();
      reset();
      if (disabled) return;
      const files = e.dataTransfer?.files ? Array.from(e.dataTransfer.files) : [];
      if (files.length > 0) window.dispatchEvent(new CustomEvent(DROP_FILES_EVENT, { detail: files }));
    };
    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    window.addEventListener("blur", reset);
    return () => {
      window.removeEventListener("dragenter", onDragEnter);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
      window.removeEventListener("blur", reset);
    };
  }, [disabled]);

  return active;
}

/** Global file drag-and-drop veil so images/files dropped anywhere on the Viper page attach to Composer. */
export function PageFileDropOverlay({ disabled = false }: { readonly disabled?: boolean }) {
  const active = usePageDropState(disabled);
  const { locale } = useI18n();
  if (!active || disabled) return null;
  const en = locale === "en";
  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-6 backdrop-blur-xs">
      <div className="flex max-w-sm flex-col items-center gap-2.5 rounded-3xl border-2 border-dashed border-[var(--brand-viper)]/70 bg-card px-8 py-7 text-center shadow-2xl">
        <div className="flex size-12 items-center justify-center rounded-2xl bg-[var(--brand-viper)]/12 text-[var(--brand-viper)]">
          <UploadCloud className="size-6" aria-hidden="true" />
        </div>
        <p className="text-sm font-semibold text-foreground">
          {en ? "Drop files or images anywhere" : "Lepaskan file atau gambar di sini"}
        </p>
        <p className="text-xs text-muted-foreground">
          {en ? "Multiple images, Markdown (.md), video, and documents are supported." : "Mendukung banyak gambar sekaligus, file .md, video, dan dokumen."}
        </p>
      </div>
    </div>
  );
}
