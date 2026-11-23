"use client";

import * as React from "react";
import { useI18n } from "@/lib/i18n";
import type { ChatMessage } from "@/lib/chat/types";
import { extractMessageFileChanges } from "@/lib/chat/line-diff";

export function FileChangesSummary({ message }: { readonly message: ChatMessage }) {
  const { t } = useI18n();
  const fileChanges = React.useMemo(() => extractMessageFileChanges(message.tools), [message.tools]);
  if (fileChanges.length === 0) return null;

  const handleClick = (toolId: string) => {
    window.dispatchEvent(new CustomEvent("viper:open-timeline", { detail: { messageId: message.id, toolId } }));
    setTimeout(() => {
      window.dispatchEvent(new CustomEvent("viper:open-tool", { detail: { messageId: message.id, toolId } }));
    }, 50);
  };

  return (
    <div className="flex flex-wrap items-center gap-1.5 pt-1 text-xs" aria-label={t.diff.filesChanged(fileChanges.length)}>
      <span className="font-medium text-muted-foreground">{t.diff.filesChanged(fileChanges.length)}:</span>
      {fileChanges.map((item) => (
        <button
          key={item.toolId}
          type="button"
          onClick={() => handleClick(item.toolId)}
          className="flex items-center gap-1.5 rounded-md border border-border bg-muted/50 px-2 py-0.5 font-mono text-[11.5px] text-foreground/90 transition hover:bg-accent hover:text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="max-w-[200px] truncate" title={item.path}>{item.path}</span>
          <span className="flex items-center gap-0.5 text-[10.5px] tabular-nums">
            {item.additions > 0 ? <span className="font-semibold text-emerald-600 dark:text-emerald-400">+{item.additions}</span> : null}
            {item.deletions > 0 ? <span className="font-semibold text-rose-600 dark:text-rose-400">−{item.deletions}</span> : null}
          </span>
        </button>
      ))}
    </div>
  );
}
