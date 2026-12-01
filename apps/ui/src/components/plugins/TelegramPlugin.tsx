"use client";

import * as React from "react";
import { Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { telegramApi, type TelegramStatus } from "@/lib/plugins/telegram-api";
import { useI18n } from "@/lib/i18n";
import { telegramLabels, type TelegramLabels } from "./telegram-labels";
import { TelegramLogo } from "./BrandIcons";
import { StatusBadge, telegramBadge, TelegramWizard } from "./TelegramSteps";
import { PluginCard, PluginSkeleton } from "./plugin-ui";

/** Plugins → "Saluran chat" → Telegram: one card; the dialog is the connect wizard or the manage view. */
export function TelegramPlugin() {
  const { locale } = useI18n();
  const l = telegramLabels(locale);
  const [status, setStatus] = React.useState<TelegramStatus | null | "failed">(null);
  const [open, setOpen] = React.useState(false);
  React.useEffect(() => {
    let live = true;
    void telegramApi.status().then((result) => { if (live) setStatus(result.ok ? result.data : "failed"); });
    return () => { live = false; };
  }, []);
  if (status === null) return <PluginSkeleton />;
  if (status === "failed") return <PluginCard icon={<TelegramLogo />} name={l.name} detail={l.failed} />;
  return (
    <>
      <TelegramCard status={status} l={l} onOpen={() => setOpen(true)} />
      <Modal open={open} onClose={() => setOpen(false)} title={status.connected ? l.manageTitle : l.title}
        description={status.connected ? l.manageSubtitle : l.subtitle} closeLabel={l.close}
        className="max-h-[calc(100dvh-2rem)] max-w-md overflow-y-auto">
        <TelegramWizard status={status} l={l} onChange={setStatus} />
      </Modal>
    </>
  );
}

function cardLine(status: TelegramStatus, l: TelegramLabels) {
  if (!status.connected) return status.enabled ? l.desc : l.disabled;
  if (status.state === "token_revoked" || status.state === "conflict") return l.states[status.state];
  if (status.paused) return `${l.paused} · @${status.bot.username}`;
  return status.chat ? l.connectedTo(status.bot.username) : l.notPaired;
}

function TelegramCard({ status, l, onOpen }: { readonly status: TelegramStatus; readonly l: TelegramLabels; readonly onOpen: () => void }) {
  const badge = telegramBadge(status, l);
  return (
    <PluginCard icon={<TelegramLogo />} name={l.name} badge={<StatusBadge tone={badge.tone}>{badge.text}</StatusBadge>} detail={cardLine(status, l)}
      action={<Button type="button" size="sm" variant="outline" onClick={onOpen} disabled={!status.connected && !status.enabled}>
        <Settings2 className="size-3.5" />{status.connected ? l.manage : l.connect}
      </Button>} />
  );
}
