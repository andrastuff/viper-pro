"use client";

import * as React from "react";
import { GitBranch, RefreshCw } from "lucide-react";
import { MenuItem, MenuLabel } from "@/components/ui/menu";
import { useI18n } from "@/lib/i18n";
import type { ChatMessage } from "@/lib/chat/types";
import { useBranching } from "@/lib/chat/use-branching";
import { BranchProblem, MessageMetaMenu } from "./MessageMetaMenu";

const COPY = {
  id: { menu: "Opsi jawaban", heading: "Jawaban Viper", retry: "Coba lagi", retryHint: "Jawab ulang di cabang baru",
    branch: "Buat cabang", branchHint: "Lanjutkan dari sini di percakapan baru", working: "Membuat cabang…" },
  en: { menu: "Answer options", heading: "Viper's answer", retry: "Try again", retryHint: "Answer again in a new branch",
    branch: "Branch off", branchHint: "Continue from here in a new conversation", working: "Creating branch…" },
} as const;

/**
 * Meta of an ASSISTANT bubble: try again (same question, new branch) and branch off here. Shown for a finished answer
 * while nothing runs; hidden with the mock driver. Plug in or remove as one element.
 */
export function AssistantMessageMeta({ message }: { readonly message: ChatMessage }) {
  const { locale } = useI18n();
  const copy = COPY[locale === "en" ? "en" : "id"];
  const branching = useBranching();
  if (!branching.available || !branching.idle || message.streaming || !message.text) return null;
  return (
    <>
      <MessageMetaMenu label={copy.menu}>
        <MenuLabel>{branching.pending ? copy.working : copy.heading}</MenuLabel>
        <MenuItem icon={<RefreshCw />} description={copy.retryHint} onSelect={() => void branching.run({ messageId: message.id, mode: "retry" })}>{copy.retry}</MenuItem>
        <MenuItem icon={<GitBranch />} description={copy.branchHint} onSelect={() => void branching.run({ messageId: message.id, mode: "branch" })}>{copy.branch}</MenuItem>
      </MessageMetaMenu>
      <BranchProblem text={branching.problem} onDismiss={branching.clearProblem} />
    </>
  );
}
