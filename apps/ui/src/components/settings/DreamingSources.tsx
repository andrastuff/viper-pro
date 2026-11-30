"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { InfoPopover } from "@/components/ui/info-popover";
import { useChat } from "@/lib/chat/use-chat";
import { useConversations } from "@/components/chat/use-conversations";
import { dreaming } from "@/lib/memory/dreaming";
import { useI18n } from "@/lib/i18n";
const label = (id: boolean, indonesia: string, english: string) => id ? indonesia : english;

function SourcesHeader({ id }: { id: boolean }) {
  return (
    <>
      <div className="flex items-center gap-1.5">
        <h4 className="text-sm font-medium">{label(id, "Percakapan yang diizinkan", "Allowed conversations")}</h4>
        <InfoPopover
          title={label(id, "Percakapan yang diizinkan", "Allowed conversations")}
          description={label(id, "Hanya percakapan yang Anda centang di sini yang boleh dibaca oleh Dreaming untuk merangkum memori baru.", "Only conversations checked here may be read by Dreaming to draft new memories.")}
        />
      </div>
      <p className="text-xs text-muted-foreground">{label(id, "Pilih percakapan yang boleh digunakan Dreaming. Pesan pengguna yang ada dan yang baru dapat diproses.", "Select conversations Dreaming may use. Existing and new user messages may be processed.")}</p>
    </>
  );
}

export function DreamingSources({ workspace }: { workspace: string }) {
  const { locale } = useI18n();
  const id = locale === "id";
  const { driver, state } = useChat();
  const conversations = useConversations(driver, state.conversationId, state.status);
  const [selected, setSelected] = useState<string[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [pageBusy, setPageBusy] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    dreaming.sources(workspace, undefined, abort.signal).then(page => {
      setSelected(page.items.map(item => item.conversationId)); setNext(page.next); setLoaded(true);
    }).catch(() => { if (!abort.signal.aborted) setError(label(id, "Gagal memuat izin percakapan.", "Could not load conversation permissions.")); });
    return () => abort.abort();
  }, [workspace, id]);

  const loadMore = async () => {
    if (!next) return;
    setPageBusy(true);
    try {
      const page = await dreaming.sources(workspace, next);
      setSelected(current => [...new Set([...current, ...page.items.map(item => item.conversationId)])]);
      setNext(page.next);
    } catch { setError(label(id, "Gagal memuat izin percakapan.", "Could not load conversation permissions.")); }
    finally { setPageBusy(false); }
  };
  const toggle = async (conversation: string, include: boolean) => {
    setBusy(conversation); setError("");
    try {
      await dreaming.grant(workspace, conversation, include);
      setSelected(current => include ? [...new Set([...current, conversation])] : current.filter(item => item !== conversation));
    } catch { setError(label(id, "Izin belum tersimpan. Coba lagi.", "Permission was not saved. Try again.")); }
    finally { setBusy(""); }
  };
  return <section className="space-y-2 border-t border-border pt-4">
    <SourcesHeader id={id} />
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    {!loaded ? <p role="status" className="text-sm text-muted-foreground">{label(id, "Memuat…", "Loading…")}</p> : null}
    {loaded && conversations?.length === 0 ? <p className="text-sm text-muted-foreground">{label(id, "Belum ada percakapan.", "No conversations yet.")}</p> : null}
    <ul className="max-h-48 space-y-1 overflow-y-auto">
      {conversations?.map(item => <li key={item.id}>
        <label className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-muted/40">
          <input type="checkbox" checked={selected.includes(item.id)} disabled={!loaded || Boolean(next) || Boolean(busy)}
            onChange={event => void toggle(item.id, event.target.checked)} />
          <span className="truncate">{item.title}</span>
        </label>
      </li>)}
      <AdditionalSources selected={selected} history={conversations?.map(item => item.id)} disabled={Boolean(next) || Boolean(busy)} toggle={toggle} />
    </ul>
    {next ? <Button size="sm" variant="outline" disabled={pageBusy} onClick={() => void loadMore()}>
      {label(id, "Muat izin lainnya", "Load more permissions")}
    </Button> : null}
  </section>;
}

function AdditionalSources({ selected, history, disabled, toggle }: {
  selected: string[]; history: string[] | undefined; disabled: boolean; toggle: (id: string, include: boolean) => Promise<void>;
}) {
  if (!history) return null;
  return selected.filter(id => !history.includes(id)).map(id =>
    <li key={id}><label className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm">
      <input type="checkbox" checked disabled={disabled} onChange={() => void toggle(id, false)} />
      <span className="break-all">{id}</span>
    </label></li>);
}
