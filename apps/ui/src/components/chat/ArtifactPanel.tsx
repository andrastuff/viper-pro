"use client";

import * as React from "react";
import { useI18n } from "@/lib/i18n";
import { useChat } from "@/lib/chat/use-chat";
import { extractConversationArtifacts, type ArtifactItem } from "@/lib/chat/artifacts";
import { fetchArtifact, saveBlob } from "@/lib/viper/download";
import { ArtifactLightbox } from "./tool-views/artifacts/ArtifactLightbox";
import { DocumentViewer } from "./tool-views/artifacts/DocumentViewer";
import { ArtifactHeader, type PanelMode } from "./tool-views/artifacts/ArtifactHeader";
import { CodeGraphPanel } from "./CodeGraphPanel";
import { GitChanges } from "./GitChanges";
import { CodeEditorPanel } from "./tool-views/artifacts/CodeEditorPanel";
import { DiagnosticsPanel } from "./tool-views/artifacts/DiagnosticsPanel";
import type { ActivePreviewDoc } from "@/lib/chat/preview-event";
import { FilterBar, ItemList, type FilterTab } from "./ArtifactList";
import { ResizeHandle, useResizableWidth } from "./use-resizable-width";

const CODE_ACTIVITY_RE = /^os_(?:file_(?:read|write|edit)|code_(?:outline|navigate)|repo_map|project_check)$/;

function useActivePreviewDoc(convId: string | null, fallback: PanelMode) {
  const [activeDoc, setActiveDoc] = React.useState<ActivePreviewDoc | null>(null);
  const [override, setOverride] = React.useState<{ readonly convId: string | null; readonly mode: PanelMode } | null>(null);
  const convRef = React.useRef(convId);
  React.useEffect(() => { convRef.current = convId; }, [convId]);
  const mode: PanelMode = override && override.convId === convId ? override.mode : fallback;
  const setMode = (next: PanelMode) => setOverride({ convId, mode: next });
  const [zoom, setZoom] = React.useState(1);

  React.useEffect(() => {
    const handle = (e: Event) => {
      const custom = e as CustomEvent<ActivePreviewDoc>;
      if (custom.detail) {
        setActiveDoc(custom.detail);
        setOverride({ convId: convRef.current, mode: "preview" });
        setZoom(1);
      }
    };
    window.addEventListener("viper:open-preview", handle);
    return () => window.removeEventListener("viper:open-preview", handle);
  }, []);

  return { activeDoc, mode, setMode, zoom, setZoom };
}

function PanelBody({
  mode,
  activeDoc,
  zoom,
  filter,
  onSelectFilter,
  filtered,
  editorPath,
  onOpenInEditor,
}: {
  readonly mode: PanelMode;
  readonly activeDoc: ActivePreviewDoc | null;
  readonly zoom: number;
  readonly filter: FilterTab;
  readonly onSelectFilter: (tab: FilterTab) => void;
  readonly filtered: readonly ArtifactItem[];
  readonly editorPath: string;
  readonly onOpenInEditor: (path: string, line?: number) => void;
}) {
  if (mode === "preview" && activeDoc) {
    return (
      <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background p-2.5">
        <DocumentViewer fileName={activeDoc.name} fileUrl={activeDoc.url} mimeType={activeDoc.mime} zoom={zoom} />
      </div>
    );
  }
  if (mode === "editor") {
    return (
      <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
        <CodeEditorPanel initialPath={editorPath} />
      </div>
    );
  }
  if (mode === "diagnostics") {
    return (
      <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
        <DiagnosticsPanel onOpenInEditor={onOpenInEditor} />
      </div>
    );
  }
  if (mode === "graph") return <CodeGraphPanel />;
  if (mode === "git") return <div className="flex min-h-0 flex-1 flex-col overflow-y-auto"><GitChanges /></div>;
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <FilterBar filter={filter} onSelect={onSelectFilter} />
      <ItemList items={filtered} />
    </div>
  );
}

export function ArtifactPanel({ open, onClose }: { readonly open: boolean; readonly onClose: () => void }) {
  const { state } = useChat();
  const { t } = useI18n();
  const [filter, setFilter] = React.useState<FilterTab>("all");
  const [lightboxOpen, setLightboxOpen] = React.useState(false);
  const { width, setWidthPersist, startDrag, reset } = useResizableWidth();
  const desktop = typeof window !== "undefined" && window.innerWidth >= 768;

  // Auto-expand panel to 2/3 screen width when a spreadsheet is opened
  React.useEffect(() => {
    const handle = (e: Event) => {
      const doc = (e as CustomEvent<ActivePreviewDoc>).detail;
      if (!doc) return;
      const name = doc.name?.toLowerCase() ?? "";
      const mime = doc.mime?.toLowerCase() ?? "";
      const isSpreadsheet =
        name.endsWith(".xlsx") || name.endsWith(".xls") || name.endsWith(".csv") ||
        mime.includes("spreadsheet") || mime.includes("excel") || mime.includes("csv");
      if (isSpreadsheet && typeof window !== "undefined") {
        const twoThirds = Math.floor(window.innerWidth * (2 / 3));
        setWidthPersist(twoThirds);
      }
    };
    window.addEventListener("viper:open-preview", handle);
    return () => window.removeEventListener("viper:open-preview", handle);
  }, [setWidthPersist]);

  const artifacts = React.useMemo(() => extractConversationArtifacts(state.messages), [state.messages]);
  const hasCodeGraph = React.useMemo(() => state.messages.some((m) => m.tools.some((tool) => CODE_ACTIVITY_RE.test(tool.name))), [state.messages]);
  const { activeDoc, mode, setMode, zoom, setZoom } = useActivePreviewDoc(state.conversationId, hasCodeGraph ? "graph" : "editor");
  const [editorPath, setEditorPath] = React.useState("apps/core/src/main.ts");

  React.useEffect(() => {
    const handleOpenDiffReview = (e: Event) => {
      const custom = e as CustomEvent<{ path: string }>;
      if (custom.detail?.path) {
        setEditorPath(custom.detail.path);
        setMode("editor");
      }
    };
    const handleOpenEditor = (e: Event) => {
      const custom = e as CustomEvent<{ path?: string; line?: number }>;
      if (custom.detail?.path) {
        setEditorPath(custom.detail.path);
        setMode("editor");
      }
    };
    const handleOpenDiagnostics = () => setMode("diagnostics");

    window.addEventListener("viper:open-diff-review", handleOpenDiffReview);
    window.addEventListener("viper:open-editor", handleOpenEditor);
    window.addEventListener("viper:open-diagnostics", handleOpenDiagnostics);

    return () => {
      window.removeEventListener("viper:open-diff-review", handleOpenDiffReview);
      window.removeEventListener("viper:open-editor", handleOpenEditor);
      window.removeEventListener("viper:open-diagnostics", handleOpenDiagnostics);
    };
  }, [setMode]);

  const filtered = React.useMemo(() => {
    if (filter === "all") return artifacts;
    if (filter === "file") return artifacts.filter((a) => a.kind === "file" || a.kind === "image");
    return artifacts.filter((a) => a.kind === filter);
  }, [artifacts, filter]);

  const handleDownloadActive = () => {
    if (!activeDoc) return;
    if (activeDoc.url.startsWith("/files/")) {
      void fetchArtifact(activeDoc.url).then((blob) => saveBlob(blob, activeDoc.name)).catch(() => undefined);
    } else {
      void fetch(activeDoc.url).then((r) => r.blob()).then((b) => saveBlob(b, activeDoc.name)).catch(() => undefined);
    }
  };

  if (!open) return null;

  return (
    <>
      <aside
        aria-label={t.artifacts.title(artifacts.length)}
        style={desktop ? { width } : undefined}
        className="relative flex w-full shrink-0 flex-col border-l border-border/70 bg-popover text-foreground"
      >
        <ResizeHandle onPointerDown={startDrag} onReset={reset} />
        <ArtifactHeader
          count={artifacts.length}
          hasCodeGraph={hasCodeGraph}
          mode={mode}
          onMode={setMode}
          onClose={onClose}
          activeDoc={activeDoc}
          zoom={zoom}
          onZoomChange={setZoom}
          onDownloadDoc={activeDoc ? handleDownloadActive : undefined}
          onExpandModal={activeDoc ? () => setLightboxOpen(true) : undefined}
        />
        <PanelBody
          mode={mode}
          activeDoc={activeDoc}
          zoom={zoom}
          filter={filter}
          onSelectFilter={setFilter}
          filtered={filtered}
          editorPath={editorPath}
          onOpenInEditor={(path, line) => {
            setEditorPath(path);
            setMode("editor");
            if (line) {
              setTimeout(() => {
                window.dispatchEvent(new CustomEvent("viper:open-editor", { detail: { path, line } }));
              }, 50);
            }
          }}
        />
      </aside>

      {lightboxOpen && activeDoc ? (
        <ArtifactLightbox
          item={{ toolId: "panel", name: activeDoc.name, path: activeDoc.name, mime: activeDoc.mime || "", bytes: activeDoc.bytes || 0, downloadUrl: activeDoc.url }}
          blobUrl={activeDoc.url}
          onClose={() => setLightboxOpen(false)}
          onDownload={handleDownloadActive}
        />
      ) : null}
    </>
  );
}

