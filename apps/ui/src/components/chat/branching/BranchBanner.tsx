"use client";

import * as React from "react";
import { GitBranch } from "lucide-react";
import { branchOriginOf } from "@/lib/chat/branch-origins";
import { useChat } from "@/lib/chat/use-chat";
import { useI18n } from "@/lib/i18n";

/** Top of a branched conversation: where it came from, with a link back (this browser only; see branch-origins). */
export function BranchBanner({ hidden = false }: { readonly hidden?: boolean }) {
  const { state, driver } = useChat();
  const { locale } = useI18n();
  const origin = React.useMemo(() => branchOriginOf(state.conversationId), [state.conversationId]);
  if (hidden || !origin) return null;
  const title = origin.title.trim() || (locale === "en" ? "the original conversation" : "percakapan asal");
  return (
    <div className="flex items-center justify-center gap-2 py-2 text-xs text-muted-foreground">
      <GitBranch className="size-3.5 shrink-0" />
      <span>{locale === "en" ? "Branched from" : "Dicabangkan dari"}</span>
      <button type="button" onClick={() => void driver.open(origin.from)}
        className="max-w-[16rem] truncate font-medium text-foreground underline-offset-2 hover:underline focus-visible:underline outline-none">
        {title}
      </button>
    </div>
  );
}
