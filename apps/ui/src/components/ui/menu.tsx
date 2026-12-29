"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

// Keep dropdowns inside the scrollable chat pane, including when artifacts are open.
function panelBounds(anchor: HTMLElement) {
  for (let parent = anchor.parentElement; parent; parent = parent.parentElement) {
    if (getComputedStyle(parent).overflowY !== "visible") return parent.getBoundingClientRect();
  }
  return new DOMRect(0, 0, window.innerWidth, window.innerHeight);
}

function fitPanel(anchor: HTMLElement, panel: HTMLElement, side: "top" | "bottom") {
  const bounds = panelBounds(anchor);
  const rect = anchor.getBoundingClientRect();
  const above = rect.top - bounds.top - 16;
  const below = bounds.bottom - rect.bottom - 16;
  const top = side === "top" ? above >= Math.min(280, below) : below < Math.min(280, above);
  const width = bounds.width - 20;
  const style = panel.style;
  style.maxWidth = `${width}px`;
  style.minWidth = width < 192 ? "0" : "";
  style.maxHeight = `min(24rem, ${top ? above : below}px)`;
  style.overflowY = "auto";
  style.top = top ? "auto" : "100%";
  style.bottom = top ? "100%" : "auto";
  style.marginBlock = "6px";
  const left = rect.left + panel.offsetLeft;
  const shift = Math.max(bounds.left + 10 - left, Math.min(0, bounds.right - 10 - left - panel.offsetWidth));
  style.translate = `${shift}px 0`;
}

export function usePanelFit(wrapper: React.RefObject<HTMLElement | null>, open: boolean, side: "top" | "bottom") {
  React.useLayoutEffect(() => {
    const anchor = wrapper.current;
    const panel = anchor?.querySelector<HTMLElement>(":scope > [data-menu-panel]");
    if (!open || !anchor || !panel) return;
    const update = () => fitPanel(anchor, panel, side);
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [wrapper, open, side]);
}

/**
 * Small accessible dropdown: one trigger, a popover list of items (role=menu). Closes on outside click,
 * Escape (focus returns to the trigger) and item choice; Arrow keys move between items. Positioned
 * relative to the wrapper, so it works inside the narrow embed panel too.
 */
interface MenuContextValue {
  readonly close: () => void;
}
const MenuContext = React.createContext<MenuContextValue>({ close: () => undefined });

export interface MenuProps {
  readonly trigger: (props: {
    readonly open: boolean;
    readonly toggle: () => void;
    readonly ref: React.Ref<HTMLButtonElement>;
    readonly "aria-haspopup": "menu";
    readonly "aria-expanded": boolean;
  }) => React.ReactNode;
  readonly children: React.ReactNode;
  readonly side?: "top" | "bottom";
  readonly align?: "start" | "end";
  readonly className?: string;
  readonly wrapperClassName?: string;
}

export function Menu({ trigger, children, side = "bottom", align = "start", className, wrapperClassName }: MenuProps) {
  const [open, setOpen] = React.useState(false);
  const wrapperRef = React.useRef<HTMLDivElement>(null);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const listRef = React.useRef<HTMLDivElement>(null);
  usePanelFit(wrapperRef, open, side);
  const close = React.useCallback(() => setOpen(false), []);

  React.useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!wrapperRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    const first = listRef.current?.querySelector<HTMLElement>('[role^="menuitem"]:not([disabled])');
    first?.focus();
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [open]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault(); // inner dialogs/panels must not also close on this Escape
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const items = [...(listRef.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([disabled])') ?? [])];
    const index = items.indexOf(document.activeElement as HTMLElement);
    const next = event.key === "ArrowDown" ? (index + 1) % items.length : (index - 1 + items.length) % items.length;
    items[next]?.focus();
  };

  return (
    <div ref={wrapperRef} className={cn("relative", wrapperClassName)} onKeyDown={open ? onKeyDown : undefined}>
      {trigger({ open, toggle: () => setOpen((value) => !value), ref: triggerRef, "aria-haspopup": "menu", "aria-expanded": open })}
      {open ? (
        <MenuContext.Provider value={{ close }}>
          <div
            ref={listRef}
            data-menu-panel
            role="menu"
            className={cn(
              "absolute z-50 min-w-48 rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-lg",
              "animate-in fade-in-0 zoom-in-95 duration-100",
              side === "top" ? "bottom-full mb-1.5" : "top-full mt-1.5",
              align === "end" ? "right-0" : "left-0",
              className,
            )}
          >
            {children}
          </div>
        </MenuContext.Provider>
      ) : null}
    </div>
  );
}

export interface MenuItemProps {
  readonly onSelect: () => void;
  readonly icon?: React.ReactNode;
  readonly children: React.ReactNode;
  readonly description?: string;
  readonly destructive?: boolean;
  readonly checked?: boolean;
}

export function MenuItem({ onSelect, icon, children, description, destructive, checked }: MenuItemProps) {
  const { close } = React.useContext(MenuContext);
  return (
    <button
      type="button"
      role={checked === undefined ? "menuitem" : "menuitemradio"}
      aria-checked={checked}
      onClick={() => { close(); onSelect(); }}
      className={cn(
        "flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm outline-none transition-colors",
        "hover:bg-accent focus-visible:bg-accent",
        destructive ? "text-destructive" : "text-foreground",
      )}
    >
      {icon ? <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center [&_svg]:size-4">{icon}</span> : null}
      <span className="min-w-0 flex-1">
        <span className="block leading-5">{children}</span>
        {description ? <span className="block text-xs leading-4 text-muted-foreground">{description}</span> : null}
      </span>
      {checked ? <span aria-hidden className="mt-0.5 text-sm text-foreground">✓</span> : null}
    </button>
  );
}

export function MenuSeparator() {
  return <div role="separator" className="my-1 h-px bg-border" />;
}

export function MenuLabel({ children }: { readonly children: React.ReactNode }) {
  return <div className="px-2.5 pb-1 pt-1.5 text-xs font-medium text-muted-foreground">{children}</div>;
}
