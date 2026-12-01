"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";

const COPY = {
  id: { label: "Edit pesan", note: "Dikirim sebagai cabang baru; percakapan ini tetap utuh.", cancel: "Batal", send: "Kirim" },
  en: { label: "Edit message", note: "Sent as a new branch; this conversation stays as it is.", cancel: "Cancel", send: "Send" },
} as const;

/** In-place editor for a user bubble. Enter sends (Shift+Enter: new line), Escape cancels. */
export function EditMessageInline({ initial, busy, onCancel, onSubmit }: {
  readonly initial: string; readonly busy: boolean; readonly onCancel: () => void; readonly onSubmit: (text: string) => Promise<void> | void;
}) {
  const { locale } = useI18n();
  const copy = COPY[locale === "en" ? "en" : "id"];
  const [text, setText] = React.useState(initial);
  const ref = React.useRef<HTMLTextAreaElement>(null);
  React.useEffect(() => { const node = ref.current; if (node) { node.focus(); node.setSelectionRange(node.value.length, node.value.length); } }, []);
  const ready = text.trim() !== "" && text.trim() !== initial.trim() && !busy;
  const submit = () => { if (ready) void onSubmit(text.trim()); };
  return (
    <div className="ml-auto w-full max-w-[85%] rounded-3xl bg-muted p-3">
      <textarea ref={ref} aria-label={copy.label} value={text} onChange={(event) => setText(event.target.value)} rows={Math.min(8, Math.max(2, text.split("\n").length))}
        onKeyDown={(event) => {
          if (event.key === "Escape") onCancel();
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); submit(); }
        }}
        className="w-full resize-none bg-transparent px-1 text-[15px] leading-6 text-foreground outline-none" />
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <span className="px-1 text-xs text-muted-foreground">{copy.note}</span>
        <div className="flex gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={onCancel} disabled={busy}>{copy.cancel}</Button>
          <Button type="button" size="sm" onClick={submit} disabled={!ready}>{copy.send}</Button>
        </div>
      </div>
    </div>
  );
}
