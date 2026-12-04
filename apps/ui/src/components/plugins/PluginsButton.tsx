"use client";

import * as React from "react";
import { ChevronRight, Puzzle, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { standaloneAuth } from "@/lib/auth/session";
import { useI18n } from "@/lib/i18n";
import { pluginLabels } from "./plugin-labels";
import { PluginsSection } from "./PluginsSection";

/**
 * Sidebar entry "Plugin" (like ChatGPT's): opens the plugins window directly from the chat. Self-contained so the
 * sidebar only needs to render it; Viper Pro accounts only (the connections belong to the signed-in owner).
 */
export function PluginsButton() {
  const { locale } = useI18n();
  const l = pluginLabels(locale);
  const [open, setOpen] = React.useState(false);

  React.useEffect(() => {
    const handler = () => setOpen(true);
    window.addEventListener("viper:open-plugins", handler);
    return () => window.removeEventListener("viper:open-plugins", handler);
  }, []);

  if (!standaloneAuth()) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="group flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-[13px] font-medium text-foreground/85 outline-none transition-all hover:bg-accent/80 hover:text-foreground active:scale-[0.99] focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="flex min-w-0 items-center gap-2.5">
          <span aria-hidden className="flex size-6.5 shrink-0 items-center justify-center rounded-lg bg-[var(--brand-viper)]/10 text-[var(--brand-viper)] ring-1 ring-[var(--brand-viper)]/15 transition-transform group-hover:scale-105">
            <Puzzle className="size-3.5" />
          </span>
          <span className="truncate">{l.title}</span>
        </span>
        <ChevronRight aria-hidden className="size-3.5 shrink-0 -translate-x-1 text-muted-foreground opacity-0 transition-all group-hover:translate-x-0 group-hover:opacity-60" />
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={l.title} closeLabel={l.cancel} bare
        className="max-h-[calc(100dvh-2rem)] max-w-4xl gap-0 overflow-hidden rounded-3xl p-0">
        <div className="flex items-start justify-between gap-4 border-b border-border/60 bg-muted/20 px-5 py-5 sm:px-7 sm:py-6">
          <div className="flex min-w-0 items-center gap-3">
            <span aria-hidden className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-[var(--brand-viper)]/10 text-[var(--brand-viper)] ring-1 ring-[var(--brand-viper)]/10">
              <Puzzle className="size-5" />
            </span>
            <div className="min-w-0">
              <h2 className="text-lg font-semibold leading-6 tracking-tight text-foreground">{l.title}</h2>
              <p className="mt-1 text-sm leading-5 text-muted-foreground">{l.subtitle}</p>
            </div>
          </div>
          <Button type="button" variant="ghost" size="icon" onClick={() => setOpen(false)} aria-label={l.cancel} className="-mr-1.5 size-8 shrink-0 text-muted-foreground">
            <X className="size-4" />
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-6 sm:px-7">
          <PluginsSection hideCardWrapper />
        </div>
      </Modal>
    </>
  );
}
