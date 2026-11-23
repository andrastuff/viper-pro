/** Drag-to-resize handle on the panel's left edge (desktop only). Part of embed.js (bundled by esbuild). */
export interface ResizeHooks {
  readonly enabled: () => boolean;
  readonly width: () => number;
  /** Proposed width in px; returns the width actually applied (clamped by the loader). */
  readonly resize: (width: number) => number;
  readonly frame: () => HTMLIFrameElement | null;
  readonly done: (width: number) => void;
}

export function attachResizer(panelEl: HTMLElement, hooks: ResizeHooks): HTMLElement {
  const handle = document.createElement("div");
  handle.setAttribute("aria-hidden", "true");
  handle.style.cssText = "position:absolute;left:-4px;top:0;width:8px;height:100%;cursor:ew-resize;"
    + "z-index:10;user-select:none;touch-action:none;";

  handle.addEventListener("pointerdown", (start: PointerEvent) => {
    if (!hooks.enabled()) return;
    start.preventDefault();
    const startWidth = hooks.width();
    let width = startWidth;
    panelEl.style.transition = "none";
    const frame = hooks.frame();
    if (frame) frame.style.pointerEvents = "none"; // the iframe would swallow pointer events mid-drag
    document.body.style.userSelect = "none";
    document.body.style.cursor = "ew-resize";
    const move = (e: PointerEvent) => { width = hooks.resize(startWidth + start.clientX - e.clientX); };
    const stop = () => {
      panelEl.style.transition = "transform .25s cubic-bezier(0.16, 1, 0.3, 1), width .15s ease";
      if (frame) frame.style.pointerEvents = "auto";
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop); // a cancelled drag must not leave the iframe dead
      hooks.done(width);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  });

  panelEl.appendChild(handle);
  return handle;
}
