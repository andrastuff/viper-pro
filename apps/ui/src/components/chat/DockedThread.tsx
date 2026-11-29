"use client";

import * as React from "react";
import { Thread } from "./Thread";

/** Height of the element in px, kept up to date as banners and the composer grow or shrink. */
function useElementHeight(ref: React.RefObject<HTMLElement | null>): number {
  const [height, setHeight] = React.useState(0);
  React.useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setHeight(Math.round(entry?.contentRect.height ?? el.offsetHeight)));
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return height;
}

/**
 * The conversation fills the whole area and the composer floats over its bottom edge, so messages keep scrolling
 * behind the (translucent) composer instead of being cut off above it. The thread reserves the composer's height
 * as bottom padding (`--dock-h`), so the last message is never hidden when scrolled to the end.
 */
export function DockedThread({ compact = false, onSuggestion, dock }: {
  readonly compact?: boolean; readonly onSuggestion: (prompt: string) => void; readonly dock: React.ReactNode;
}) {
  const dockRef = React.useRef<HTMLDivElement>(null);
  const dockHeight = useElementHeight(dockRef);
  return (
    <div className="relative flex min-h-0 flex-1 flex-col" style={{ "--dock-h": `${dockHeight}px` } as React.CSSProperties}>
      <Thread compact={compact} onSuggestion={onSuggestion} />
      {/* The wrapper lets clicks through to the messages; only the dock's own content takes them. */}
      <div ref={dockRef} className="pointer-events-none absolute inset-x-0 bottom-0 z-10">{dock}</div>
    </div>
  );
}
