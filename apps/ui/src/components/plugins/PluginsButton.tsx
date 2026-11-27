"use client";

import * as React from "react";
import { Plug } from "lucide-react";
import { NAV_ITEM_CLASS } from "@/components/chat/nav-item";
import { PanelDialog } from "@/components/ui/panel-dialog";
import { standaloneAuth } from "@/lib/auth/session";
import { useI18n } from "@/lib/i18n";
import { pluginLabels } from "./plugin-labels";
import { PluginsSection } from "./PluginsSection";

/**
 * Sidebar entry "Plugin" (like ChatGPT's): opens the plugins window directly from the chat. Self-contained so the
 * sidebar only needs to render it; Viper Pro accounts only (the connections belong to the signed-in owner).
 */
export function PluginsButton({ iconOnly = false }: { readonly iconOnly?: boolean } = {}) {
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
        aria-label={l.title}
        title={l.title}
        className={iconOnly
          ? "flex size-8 items-center justify-center rounded-[10px] text-muted-foreground outline-none transition-all hover:bg-accent hover:text-foreground active:scale-95 focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-[17px]"
          : NAV_ITEM_CLASS}
      >
        <Plug />
        {iconOnly ? null : <span>{l.title}</span>}
      </button>
      <PanelDialog open={open} onClose={() => setOpen(false)} title={l.title} subtitle={l.subtitle} closeLabel={l.cancel}>
        <PluginsSection hideCardWrapper />
      </PanelDialog>
    </>
  );
}
