"use client";

import * as React from "react";

const WIDTH_KEY = "viper:artifact-panel-width";
const MIN_W = 360;
export const DEFAULT_PANEL_WIDTH = 600;

function clampWidth(w: number): number {
  const max = typeof window === "undefined" ? 1100 : Math.floor(window.innerWidth * 0.8);
  return Math.min(max, Math.max(MIN_W, w));
}

function readSaved(): number {
  try {
    const saved = Number(localStorage.getItem(WIDTH_KEY));
    return saved ? clampWidth(saved) : DEFAULT_PANEL_WIDTH;
  } catch {
    return DEFAULT_PANEL_WIDTH;
  }
}

/** Drag-to-resize width of the right panel (remembered in localStorage). */
export function useResizableWidth() {
  const [width, setWidth] = React.useState(readSaved);

  const setWidthPersist = React.useCallback((w: number) => {
    const clamped = clampWidth(w);
    setWidth(clamped);
    try { localStorage.setItem(WIDTH_KEY, String(clamped)); } catch { /* ignore */ }
  }, []);

  const startDrag = (event: React.PointerEvent) => {
    event.preventDefault();
    const startX = event.clientX;
    const startW = width;
    let latest = startW;
    const move = (e: PointerEvent) => { latest = clampWidth(startW + (startX - e.clientX)); setWidth(latest); };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      document.body.style.userSelect = "";
      try { localStorage.setItem(WIDTH_KEY, String(latest)); } catch { /* ignore */ }
    };
    document.body.style.userSelect = "none";
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const reset = () => {
    setWidth(DEFAULT_PANEL_WIDTH);
    try { localStorage.removeItem(WIDTH_KEY); } catch { /* ignore */ }
  };

  return { width, setWidthPersist, startDrag, reset };
}

export function ResizeHandle({ onPointerDown, onReset }: { readonly onPointerDown: (e: React.PointerEvent) => void; readonly onReset: () => void }) {
  return (
    <div role="separator" aria-orientation="vertical" aria-label="Ubah lebar panel" title="Seret untuk mengubah lebar, klik ganda untuk reset"
      onPointerDown={onPointerDown} onDoubleClick={onReset}
      className="group absolute inset-y-0 -left-1 z-20 hidden w-2 cursor-col-resize md:block">
      <span className="absolute inset-y-0 left-1 w-px bg-transparent transition-colors group-hover:bg-[var(--brand-viper)] group-active:bg-[var(--brand-viper)]" />
    </div>
  );
}
