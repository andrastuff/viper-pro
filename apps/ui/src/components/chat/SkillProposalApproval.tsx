"use client";

import * as React from "react";
import { Code, FileText, Package, Plus, Terminal } from "lucide-react";
import { Button } from "@/components/ui/button";

interface ScriptItem {
  readonly file: string;
  readonly code: string;
}

interface ProposalData {
  readonly name: string;
  readonly description: string;
  readonly instructions: string;
  readonly explanation: string;
  readonly tags: readonly string[];
  readonly scripts: readonly ScriptItem[];
}

function parseProposal(args: Readonly<Record<string, unknown>>): ProposalData {
  const name = typeof args.name === "string" ? args.name : "unnamed-skill";
  const description = typeof args.description === "string" ? args.description : "";
  const instructions = typeof args.instructions === "string" ? args.instructions : "";
  const explanation = typeof args.explanation === "string" ? args.explanation : "";
  const tags = Array.isArray(args.tags) ? args.tags.map(String) : [];
  const scripts = args.scripts && typeof args.scripts === "object"
    ? Object.entries(args.scripts as Record<string, unknown>).map(([file, code]) => ({
      file,
      code: typeof code === "string" ? code : JSON.stringify(code, null, 2),
    }))
    : [];

  return { name, description, instructions, explanation, tags, scripts };
}

function ProposalHeader({ data }: { readonly data: ProposalData }) {
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-border/80 bg-muted/20 p-3.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="flex size-6 shrink-0 items-center justify-center rounded-md border border-border/60 bg-background text-foreground">
            <Package className="size-3.5 text-[var(--brand-viper)]" />
          </span>
          <span className="truncate font-mono text-xs font-semibold text-foreground">{data.name}</span>
        </div>
        <span className="shrink-0 rounded-md border border-border/60 bg-muted/50 px-2 py-0.5 text-[10.5px] font-medium text-muted-foreground">
          Autonomous Toolmaker
        </span>
      </div>
      <p className="text-xs leading-relaxed text-foreground/90 font-normal">
        {data.description || "Agen mengusulkan skill baru untuk dipasang secara permanen."}
      </p>
      {data.explanation ? (
        <div className="rounded-lg border border-border/60 bg-background/80 p-2.5 text-[11.5px] leading-relaxed text-muted-foreground">
          <span className="font-semibold text-foreground">Alasan: </span>
          {data.explanation}
        </div>
      ) : null}
      {data.tags.length > 0 ? (
        <div className="flex flex-wrap gap-1 pt-0.5">
          {data.tags.map((tag) => (
            <span key={tag} className="rounded-md border border-border/50 bg-background/50 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground font-medium">
              #{tag}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function ProposalScriptsView({ scripts }: { readonly scripts: readonly ScriptItem[] }) {
  const [selectedIdx, setSelectedIdx] = React.useState(0);
  const active = scripts[selectedIdx];

  return (
    <div className="space-y-1.5">
      {scripts.length > 1 ? (
        <div className="flex gap-1 overflow-x-auto pb-1">
          {scripts.map((sc, i) => (
            <button
              key={sc.file}
              type="button"
              onClick={() => setSelectedIdx(i)}
              className={`rounded px-2 py-0.5 text-[11px] font-mono transition-colors ${
                selectedIdx === i ? "bg-primary text-primary-foreground font-semibold" : "bg-muted text-muted-foreground"
              }`}
            >
              {sc.file}
            </button>
          ))}
        </div>
      ) : null}
      {active ? (
        <div className="overflow-hidden rounded-xl border border-border/70 bg-background">
          <div className="flex items-center gap-2 border-b border-border/60 bg-muted/40 px-3 py-1 text-[11px] font-mono text-muted-foreground">
            <Terminal className="size-3" />
            <span>{active.file}</span>
          </div>
          <pre className="thread-scroll max-h-44 overflow-auto p-3 font-mono text-[11px] leading-5 text-foreground">{active.code}</pre>
        </div>
      ) : null}
    </div>
  );
}

function ProposalTabsHeader({
  activeTab,
  setActiveTab,
  hasScripts,
  scriptCount,
}: {
  readonly activeTab: "sop" | "scripts";
  readonly setActiveTab: (tab: "sop" | "scripts") => void;
  readonly hasScripts: boolean;
  readonly scriptCount: number;
}) {
  return (
    <div className="flex items-center gap-1 border-b border-border/60 pb-1.5">
      <button
        type="button"
        onClick={() => setActiveTab("sop")}
        className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
          activeTab === "sop" ? "bg-muted text-foreground font-semibold" : "text-muted-foreground hover:text-foreground"
        }`}
      >
        <FileText className="size-3" /> Prosedur SOP
      </button>
      {hasScripts ? (
        <button
          type="button"
          onClick={() => setActiveTab("scripts")}
          className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
            activeTab === "scripts" ? "bg-muted text-foreground font-semibold" : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <Code className="size-3" /> Skrip ({scriptCount})
        </button>
      ) : null}
    </div>
  );
}

function ProposalActionButtons({
  submitting,
  expired,
  onDecide,
}: {
  readonly submitting: boolean;
  readonly expired: boolean;
  readonly onDecide: (d: "accept" | "reject") => void;
}) {
  return (
    <div className="flex items-center justify-between border-t border-border/60 pt-3">
      <Button type="button" variant="outline" size="sm" disabled={submitting || expired} onClick={() => onDecide("reject")} className="text-xs">
        Tolak Usulan
      </Button>
      <Button
        type="button"
        size="sm"
        disabled={submitting || expired}
        onClick={() => onDecide("accept")}
        className="gap-1.5 text-xs bg-[var(--brand-viper)] text-white hover:bg-[var(--brand-viper)]/90 font-medium shadow-sm"
      >
        <Plus className="size-3.5" /> Pasang ke Katalog Skill
      </Button>
    </div>
  );
}

export function SkillProposalApproval({
  args,
  onDecide,
  submitting,
  expired,
}: {
  readonly args: Readonly<Record<string, unknown>>;
  readonly onDecide: (decision: "accept" | "reject") => void;
  readonly submitting: boolean;
  readonly expired: boolean;
}) {
  const data = React.useMemo(() => parseProposal(args), [args]);
  const [activeTab, setActiveTab] = React.useState<"sop" | "scripts">("sop");

  return (
    <div className="flex flex-col gap-3">
      <ProposalHeader data={data} />
      <div className="space-y-2">
        <ProposalTabsHeader
          activeTab={activeTab}
          setActiveTab={setActiveTab}
          hasScripts={data.scripts.length > 0}
          scriptCount={data.scripts.length}
        />
        {activeTab === "sop" ? (
          <div className="thread-scroll max-h-48 overflow-y-auto rounded-xl border border-border/70 bg-background/80 p-3 font-mono text-[11px] leading-relaxed text-foreground whitespace-pre-wrap">
            {data.instructions || "Tidak ada instruksi khusus."}
          </div>
        ) : (
          <ProposalScriptsView scripts={data.scripts} />
        )}
      </div>
      <ProposalActionButtons submitting={submitting} expired={expired} onDecide={onDecide} />
    </div>
  );
}
