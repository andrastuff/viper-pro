"use client";

import * as React from "react";
import { Puzzle, X } from "lucide-react";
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
        className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Puzzle className="size-4 text-[var(--brand-viper)]" />
        <span>{l.title}</span>
      </button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={l.title}
        closeLabel={l.cancel}
        bare
        className="max-h-[calc(100dvh-2rem)] max-w-3xl overflow-y-auto p-5"
      >
        <div className="flex flex-col gap-4">
          <div className="flex items-center justify-between border-b border-border/60 pb-3">
            <div className="flex items-center gap-2.5">
              <span className="flex size-7 items-center justify-center rounded-lg bg-[var(--brand-viper)]/10 text-[var(--brand-viper)]">
                <Puzzle className="size-4" />
              </span>
              <div>
                <h2 className="text-base font-bold tracking-tight text-foreground">{l.title}</h2>
                <p className="text-xs text-muted-foreground">{l.subtitle}</p>
              </div>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => setOpen(false)}
              aria-label={l.cancel}
              className="size-8 text-muted-foreground hover:text-foreground"
            >
              <X className="size-4" />
            </Button>
          </div>
          <div>
            <PluginsSection hideCardWrapper />
          </div>
        </div>
      </Modal>
    </>
  );
}
