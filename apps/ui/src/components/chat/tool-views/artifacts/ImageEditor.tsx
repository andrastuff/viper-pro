"use client";

/**
 * ImageEditor — inline rotate + crop for image previews.
 * Pure canvas-based, zero external deps.
 */

import * as React from "react";
import {
  RotateCcw,
  RotateCw,
  Crop,
  Download,
  RefreshCcw,
  Check,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { saveBlob } from "@/lib/viper/download";

// ─── Types ────────────────────────────────────────────────────────────────────

interface CropRect {
  x: number; // 0-1 relative to displayed image
  y: number;
  w: number;
  h: number;
}

interface DragState {
  startX: number;
  startY: number;
  imgLeft: number;
  imgTop: number;
  imgW: number;
  imgH: number;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function clamp(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v));
}

/** Render image rotated by `deg` onto a canvas and return a Blob. */
async function renderToBlob(
  src: string,
  rotateDeg: number,
  cropRect: CropRect | null,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      const rad = (rotateDeg * Math.PI) / 180;
      const sin = Math.abs(Math.sin(rad));
      const cos = Math.abs(Math.cos(rad));

      // Canvas for full rotated image
      const rotW = Math.round(img.width * cos + img.height * sin);
      const rotH = Math.round(img.width * sin + img.height * cos);
      const rotCanvas = document.createElement("canvas");
      rotCanvas.width = rotW;
      rotCanvas.height = rotH;
      const rotCtx = rotCanvas.getContext("2d")!;
      rotCtx.translate(rotW / 2, rotH / 2);
      rotCtx.rotate(rad);
      rotCtx.drawImage(img, -img.width / 2, -img.height / 2);

      if (!cropRect || (cropRect.x === 0 && cropRect.y === 0 && cropRect.w === 1 && cropRect.h === 1)) {
        rotCanvas.toBlob((b) => (b ? resolve(b) : reject(new Error("toBlob failed"))), "image/jpeg", 0.95);
        return;
      }

      // Apply crop
      const sx = Math.round(cropRect.x * rotW);
      const sy = Math.round(cropRect.y * rotH);
      const sw = Math.round(cropRect.w * rotW);
      const sh = Math.round(cropRect.h * rotH);
      const cropCanvas = document.createElement("canvas");
      cropCanvas.width = Math.max(1, sw);
      cropCanvas.height = Math.max(1, sh);
      const cropCtx = cropCanvas.getContext("2d")!;
      cropCtx.drawImage(rotCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
      cropCanvas.toBlob((b) => (b ? resolve(b) : reject(new Error("toBlob failed"))), "image/jpeg", 0.95);
    };
    img.onerror = () => reject(new Error("Image load failed"));
    img.src = src;
  });
}

// ─── Crop overlay ─────────────────────────────────────────────────────────────

function CropOverlay({
  cropRect,
  onChange,
  imgRef,
}: {
  readonly cropRect: CropRect | null;
  readonly onChange: (rect: CropRect) => void;
  readonly imgRef: React.RefObject<HTMLImageElement | null>;
}) {
  const overlayRef = React.useRef<HTMLDivElement>(null);
  const dragRef = React.useRef<DragState | null>(null);
  const [drawing, setDrawing] = React.useState<CropRect | null>(cropRect);

  // Sync external cropRect → local drawing
  React.useEffect(() => {
    setDrawing(cropRect);
  }, [cropRect]);

  function getImgBounds() {
    const img = imgRef.current;
    if (!img) return null;
    const r = img.getBoundingClientRect();
    return { left: r.left, top: r.top, w: r.width, h: r.height };
  }

  function onPointerDown(e: React.PointerEvent) {
    const bounds = getImgBounds();
    if (!bounds) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      imgLeft: bounds.left,
      imgTop: bounds.top,
      imgW: bounds.w,
      imgH: bounds.h,
    };
    const relX = clamp((e.clientX - bounds.left) / bounds.w, 0, 1);
    const relY = clamp((e.clientY - bounds.top) / bounds.h, 0, 1);
    setDrawing({ x: relX, y: relY, w: 0, h: 0 });
  }

  function onPointerMove(e: React.PointerEvent) {
    const d = dragRef.current;
    if (!d) return;
    const relStartX = clamp((d.startX - d.imgLeft) / d.imgW, 0, 1);
    const relStartY = clamp((d.startY - d.imgTop) / d.imgH, 0, 1);
    const relEndX = clamp((e.clientX - d.imgLeft) / d.imgW, 0, 1);
    const relEndY = clamp((e.clientY - d.imgTop) / d.imgH, 0, 1);
    setDrawing({
      x: Math.min(relStartX, relEndX),
      y: Math.min(relStartY, relEndY),
      w: Math.abs(relEndX - relStartX),
      h: Math.abs(relEndY - relStartY),
    });
  }

  function onPointerUp() {
    if (!dragRef.current) return;
    dragRef.current = null;
    if (drawing && drawing.w > 0.02 && drawing.h > 0.02) {
      onChange(drawing);
    }
  }

  // Position the selection box relative to the image
  const img = imgRef.current;
  const imgBounds = img ? img.getBoundingClientRect() : null;
  const overlayBounds = overlayRef.current ? overlayRef.current.getBoundingClientRect() : null;

  let selStyle: React.CSSProperties = { display: "none" };
  if (drawing && imgBounds && overlayBounds) {
    const offLeft = imgBounds.left - overlayBounds.left;
    const offTop = imgBounds.top - overlayBounds.top;
    selStyle = {
      left: offLeft + drawing.x * imgBounds.width,
      top: offTop + drawing.y * imgBounds.height,
      width: drawing.w * imgBounds.width,
      height: drawing.h * imgBounds.height,
    };
  }

  return (
    <div
      ref={overlayRef}
      className="absolute inset-0 cursor-crosshair"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
    >
      {/* Dark mask */}
      <div className="absolute inset-0 bg-black/40" />
      {/* Selection cutout */}
      {drawing && drawing.w > 0 && drawing.h > 0 ? (
        <div
          className="absolute box-border border-2 border-white shadow-lg"
          style={selStyle}
        >
          {/* Grid lines */}
          <div className="absolute inset-0 grid grid-cols-3 grid-rows-3">
            {Array.from({ length: 9 }).map((_, i) => (
              <div key={i} className="border border-white/30" />
            ))}
          </div>
          {/* Corner handles */}
          {["top-0 left-0", "top-0 right-0", "bottom-0 left-0", "bottom-0 right-0"].map((pos) => (
            <div
              key={pos}
              className={cn("absolute size-3 rounded-sm bg-white shadow-md", pos, "-translate-x-0.5 -translate-y-0.5")}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

// ─── Main Component ───────────────────────────────────────────────────────────

interface ImageEditorProps {
  readonly src: string;
  readonly fileName: string;
  readonly onClose?: () => void;
}

export function ImageEditor({ src, fileName, onClose }: ImageEditorProps) {
  const imgRef = React.useRef<HTMLImageElement>(null);
  const [rotation, setRotation] = React.useState(0);
  const [cropMode, setCropMode] = React.useState(false);
  const [cropRect, setCropRect] = React.useState<CropRect | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [saved, setSaved] = React.useState(false);

  const rotate = (deg: number) => {
    setRotation((r) => (r + deg + 360) % 360);
    // Clear crop when rotating (crop coords are based on rotated space)
    setCropRect(null);
  };

  const handleReset = () => {
    setRotation(0);
    setCropRect(null);
    setCropMode(false);
  };

  const handleApplyCrop = (rect: CropRect) => {
    setCropRect(rect);
    setCropMode(false);
  };

  const handleCancelCrop = () => {
    setCropMode(false);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const blob = await renderToBlob(src, rotation, cropRect);
      const baseName = fileName.replace(/\.[^.]+$/, "");
      saveBlob(blob, `${baseName}_edited.jpg`);
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch {
      // silent
    } finally {
      setSaving(false);
    }
  };

  const hasEdits = rotation !== 0 || cropRect !== null;

  return (
    <div className="flex size-full min-h-0 flex-col overflow-hidden rounded-xl border border-border/80 bg-card shadow-xl">
      {/* Toolbar */}
      <div className="flex shrink-0 items-center gap-1.5 border-b border-border/60 bg-muted/40 px-3 py-2">
        <span className="mr-1 text-xs font-semibold text-foreground/80">Edit Gambar</span>

        {/* Rotate left */}
        <button
          type="button"
          onClick={() => rotate(-90)}
          title="Putar kiri 90°"
          className="flex h-8 items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-accent"
        >
          <RotateCcw className="size-3.5" />
          <span className="hidden sm:inline">-90°</span>
        </button>

        {/* Rotate right */}
        <button
          type="button"
          onClick={() => rotate(90)}
          title="Putar kanan 90°"
          className="flex h-8 items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-accent"
        >
          <RotateCw className="size-3.5" />
          <span className="hidden sm:inline">+90°</span>
        </button>

        {/* Rotation slider */}
        <div className="flex items-center gap-1.5 rounded-lg border border-border bg-background px-2 py-1">
          <span className="font-mono text-[11px] text-muted-foreground w-8 text-right">{rotation}°</span>
          <input
            type="range"
            min={0}
            max={359}
            value={rotation}
            onChange={(e) => { setRotation(Number(e.target.value)); setCropRect(null); }}
            className="h-1.5 w-24 cursor-pointer accent-[var(--brand-viper)]"
            title="Rotasi bebas"
          />
        </div>

        {/* Crop toggle */}
        <button
          type="button"
          onClick={() => { setCropMode((v) => !v); }}
          title={cropMode ? "Batal crop" : "Aktifkan crop"}
          className={cn(
            "flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors",
            cropMode
              ? "border-[var(--brand-viper)] bg-[var(--brand-viper)]/10 text-[var(--brand-viper)]"
              : "border-border bg-background text-foreground hover:bg-accent",
          )}
        >
          <Crop className="size-3.5" />
          <span className="hidden sm:inline">{cropMode ? "Sedang crop..." : "Crop"}</span>
        </button>

        {/* Cancel crop */}
        {cropMode ? (
          <button
            type="button"
            onClick={handleCancelCrop}
            className="flex h-8 items-center gap-1.5 rounded-lg border border-border bg-background px-2 text-xs font-medium text-foreground hover:bg-accent"
          >
            <X className="size-3.5 text-muted-foreground" />
          </button>
        ) : null}

        {/* Clear crop indicator */}
        {cropRect && !cropMode ? (
          <button
            type="button"
            onClick={() => setCropRect(null)}
            title="Hapus crop"
            className="flex h-8 items-center gap-1 rounded-lg border border-amber-400/50 bg-amber-500/10 px-2 text-xs font-medium text-amber-700 dark:text-amber-400 hover:bg-amber-500/20"
          >
            <Crop className="size-3.5" />
            <X className="size-3" />
          </button>
        ) : null}

        <div className="flex-1" />

        {/* Reset */}
        <button
          type="button"
          onClick={handleReset}
          disabled={!hasEdits}
          title="Reset semua"
          className="flex h-8 items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-accent disabled:opacity-40"
        >
          <RefreshCcw className="size-3.5 text-muted-foreground" />
          <span className="hidden sm:inline">Reset</span>
        </button>

        {/* Save/Download */}
        <button
          type="button"
          onClick={() => void handleSave()}
          disabled={saving || !hasEdits}
          title="Unduh hasil edit"
          className="flex h-8 items-center gap-1.5 rounded-lg bg-[var(--brand-viper)] px-3 text-xs font-medium text-white shadow-xs transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          {saved ? <Check className="size-3.5" /> : saving ? (
            <span className="size-3.5 animate-spin rounded-full border-2 border-white border-t-transparent" />
          ) : <Download className="size-3.5" />}
          <span>{saved ? "Tersimpan!" : "Unduh"}</span>
        </button>

        {onClose ? (
          <button type="button" onClick={onClose} title="Tutup editor" className="flex size-7 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground">
            <X className="size-4" />
          </button>
        ) : null}
      </div>

      {/* Canvas area */}
      <div className="relative flex flex-1 items-center justify-center overflow-auto bg-[repeating-conic-gradient(#80808020_0%_25%,transparent_0%_50%)] bg-[length:20px_20px]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          ref={imgRef}
          src={src}
          alt="preview"
          className="max-h-full max-w-full rounded object-contain select-none transition-transform duration-200"
          style={{
            transform: `rotate(${rotation}deg)`,
            // Show crop rect tint on image
            outline: cropRect ? "2px dashed rgba(var(--brand-viper-rgb, 99 102 241) / 0.8)" : undefined,
          }}
          draggable={false}
        />

        {/* Crop overlay */}
        {cropMode ? (
          <CropOverlay cropRect={cropRect} onChange={handleApplyCrop} imgRef={imgRef} />
        ) : null}

        {/* Crop active badge */}
        {cropRect && !cropMode ? (
          <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full border border-amber-400/50 bg-amber-500/90 px-3 py-1 text-[11px] font-medium text-white shadow">
            Crop aktif — tekan Unduh untuk simpan
          </div>
        ) : null}

        {/* Crop instruction */}
        {cropMode ? (
          <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-black/70 px-3 py-1 text-[11px] font-medium text-white shadow">
            Seret untuk memilih area crop
          </div>
        ) : null}
      </div>
    </div>
  );
}
