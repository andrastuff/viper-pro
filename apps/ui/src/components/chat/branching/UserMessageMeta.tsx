"use client";

import * as React from "react";
import { Copy, Pencil } from "lucide-react";
import { MenuItem, MenuLabel } from "@/components/ui/menu";
import { useI18n } from "@/lib/i18n";
import type { ChatMessage } from "@/lib/chat/types";
import { useBranching } from "@/lib/chat/use-branching";
import { rebuildEditedText, visibleUserText } from "@/lib/chat/branch-text";
import { BranchProblem, MessageMetaMenu } from "./MessageMetaMenu";
import { EditMessageInline } from "./EditMessageInline";

const COPY = {
  id: { menu: "Opsi pesan", heading: "Pesan Anda", edit: "Edit pesan", editHint: "Kirim versi baru di cabang baru", copy: "Salin teks" },
  en: { menu: "Message options", heading: "Your message", edit: "Edit message", editHint: "Send a new version in a new branch", copy: "Copy text" },
} as const;

/**
 * A USER bubble with its meta: edit (sent as a new branch; the original stays) and copy. Wraps the bubble so the
 * editor can replace it in place; without this wrapper the bubble renders as before.
 */
export function UserMessageShell({ message, children }: { readonly message: ChatMessage; readonly children: React.ReactNode }) {
  const { locale } = useI18n();
  const copy = COPY[locale === "en" ? "en" : "id"];
  const branching = useBranching();
  const [editing, setEditing] = React.useState(false);
  const typed = React.useMemo(() => visibleUserText(message.text), [message.text]);
  // The editor shows what the user typed; the handoff brief and attachment notes are put back on send. It closes only
  // when the branch was created: on a problem the edited text stays for another try.
  const submit = async (text: string) => {
    if (await branching.run({ messageId: message.id, mode: "edit", text: rebuildEditedText(message.text, text) })) setEditing(false);
  };
  if (editing) {
    return (
      <div className="flex flex-col items-end gap-1">
        <EditMessageInline initial={typed} busy={branching.pending} onCancel={() => { branching.clearProblem(); setEditing(false); }} onSubmit={submit} />
        <BranchProblem text={branching.problem} onDismiss={branching.clearProblem} />
      </div>
    );
  }
  const canEdit = branching.available && branching.idle && typed.trim() !== "";
  return (
    <div className="flex flex-col items-end gap-1">
      {children}
      <div className="-mr-1.5 flex items-center gap-0.5">
        <MessageMetaMenu label={copy.menu} align="end">
          <MenuLabel>{copy.heading}</MenuLabel>
          {canEdit ? <MenuItem icon={<Pencil />} description={copy.editHint} onSelect={() => setEditing(true)}>{copy.edit}</MenuItem> : null}
          <MenuItem icon={<Copy />} onSelect={() => void navigator.clipboard?.writeText(typed).catch(() => undefined)}>{copy.copy}</MenuItem>
        </MessageMetaMenu>
      </div>
      <BranchProblem text={branching.problem} onDismiss={branching.clearProblem} />
    </div>
  );
}
