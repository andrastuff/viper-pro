"use client";

import { ClipboardCheck } from "lucide-react";
import { projectCheckEvidence } from "@/lib/chat/project-check-evidence";
import type { ToolActivity } from "@/lib/chat/types";
import { useI18n } from "@/lib/i18n";

const copy = {
  id: {
    title: "Hasil pemeriksaan proyek", passed: "Lulus", failed: "Gagal", skipped: "Dilewati", incomplete: "Tidak tuntas",
    stale: "Ada edit setelah pemeriksaan. Jalankan pemeriksaan ulang.", missing: "Rincian pemeriksaan tidak tersedia.",
  },
  en: {
    title: "Project check results", passed: "Passed", failed: "Failed", skipped: "Skipped", incomplete: "Incomplete",
    stale: "Files were edited after the check. Run the check again.", missing: "Check details are unavailable.",
  },
};

export function ProjectCheckEvidence({ tools }: { readonly tools: readonly ToolActivity[] }) {
  const { locale } = useI18n();
  const evidence = projectCheckEvidence(tools);
  if (!evidence) return null;
  const t = copy[locale];
  return (
    <section aria-label={t.title} className="rounded-xl border border-border px-3 py-2 text-xs text-muted-foreground">
      <div className="flex items-center gap-2 font-medium text-foreground">
        <ClipboardCheck aria-hidden className="size-3.5" />
        {t.title}
      </div>
      {evidence.checks.length > 0 ? (
        <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
          {evidence.checks.map((check, i) => (
            <li key={`${check.name}-${i}`} className="break-all">
              <span>{check.name}</span> <span className="font-medium">· {t[check.status]}</span>
            </li>
          ))}
        </ul>
      ) : <p className="mt-1">{t.missing}</p>}
      {evidence.stale ? <p className="mt-1 font-medium text-foreground">{t.stale}</p> : null}
    </section>
  );
}
