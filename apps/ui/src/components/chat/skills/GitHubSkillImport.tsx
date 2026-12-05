"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { browserSkills } from "@/lib/skills/service";

type Preview = Awaited<ReturnType<ReturnType<typeof browserSkills>["previewGitHub"]>>;

export function GitHubSkillImport({ onInstalled }: { readonly onInstalled: () => void }) {
  const [url, setUrl] = useState("");
  const [preview, setPreview] = useState<Preview>();
  const [directory, setDirectory] = useState("");
  const [busy, setBusy] = useState<"preview" | "install">();
  const [error, setError] = useState("");

  const inspect = async () => {
    setError(""); setPreview(undefined); setBusy("preview");
    try {
      const result = await browserSkills().previewGitHub(url.trim());
      setPreview(result);
      setDirectory(result.directories[0] ?? "");
    } catch (err) { setError(err instanceof Error ? err.message : "Repositori gagal dibaca."); }
    finally { setBusy(undefined); }
  };

  const install = async () => {
    if (!preview?.directories.includes(directory)) return;
    setError(""); setBusy("install");
    try {
      await browserSkills().installGitHub({ url: preview.url, commit: preview.commit, directory });
      onInstalled();
    } catch (err) { setError(err instanceof Error ? err.message : "Skill gagal dipasang."); }
    finally { setBusy(undefined); }
  };

  return (
    <div className="space-y-3">
      <label htmlFor="github-skill-url" className="block text-xs font-medium">URL repositori GitHub publik</label>
      <form className="flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); void inspect(); }}>
        <input id="github-skill-url" type="url" value={url} maxLength={256} required disabled={!!busy}
          placeholder="https://github.com/owner/repo"
          className="min-w-48 flex-1 rounded-lg border border-border bg-background px-3 py-2 text-sm"
          onChange={(event) => { setUrl(event.target.value); setPreview(undefined); setError(""); }} />
        <Button type="submit" variant="outline" disabled={!!busy || !url.trim()}>{busy === "preview" ? "Mencari…" : "Cari skill"}</Button>
      </form>
      {preview && <PackageSelection preview={preview} directory={directory} busy={!!busy}
        onSelect={setDirectory} onInstall={() => void install()} />}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

function PackageSelection({ preview, directory, busy, onSelect, onInstall }: {
  readonly preview: Preview; readonly directory: string; readonly busy: boolean;
  readonly onSelect: (directory: string) => void; readonly onInstall: () => void;
}) {
  if (!preview.directories.length) return <p className="text-xs text-muted-foreground">Repositori ini tidak berisi SKILL.md.</p>;
  return (
    <div className="space-y-2 rounded-lg border border-border p-3">
      <label htmlFor="github-skill-directory" className="block text-xs font-medium">Folder skill</label>
      <select id="github-skill-directory" value={directory} disabled={busy} onChange={(event) => onSelect(event.target.value)}
        className="w-full rounded-md border border-border bg-background p-2 text-sm">
        {preview.directories.map(folder => <option key={folder} value={folder}>{folder ? `${folder}/SKILL.md` : "SKILL.md (root)"}</option>)}
      </select>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <a href={`${preview.url}/tree/${preview.commit}${directory ? `/${directory.split("/").map(encodeURIComponent).join("/")}` : ""}`}
          target="_blank" rel="noreferrer" className="text-xs text-muted-foreground underline">
          Tinjau sumber di commit {preview.commit.slice(0, 8)}
        </a>
        <Button type="button" size="sm" disabled={busy} onClick={onInstall}>{busy ? "Memasang…" : "Pasang dari GitHub"}</Button>
      </div>
    </div>
  );
}
