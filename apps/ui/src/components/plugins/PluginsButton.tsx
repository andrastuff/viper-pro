"use client";

import * as React from "react";
import { Puzzle } from "lucide-react";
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
  if (!standaloneAuth()) return null;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}
        className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
        <Puzzle className="size-4 text-[var(--brand-viper)]" />
        {l.title}
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={l.title} closeLabel={l.cancel} bare
        className="max-h-[calc(100dvh-2rem)] max-w-3xl overflow-y-auto border-0 bg-transparent p-0 shadow-2xl">
        <button type="button" onClick={() => setOpen(false)} aria-label={l.cancel}
          className="absolute right-5 top-5 z-10 flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground">✕</button>
        <PluginsSection />
      </Modal>
    </>
  );
}
