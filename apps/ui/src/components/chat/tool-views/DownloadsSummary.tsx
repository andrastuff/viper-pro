"use client";

import * as React from "react";
import { Sparkles } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import type { ChatMessage } from "@/lib/chat/types";
import { extractMessageDownloads } from "@/lib/chat/downloads";
import { ArtifactCard } from "./artifacts/ArtifactCard";
import { extractScreenshotData } from "./browser/types";

/**
 * Renders rich visual artifact cards produced by skills and tools in this answer.
 * Includes format color coding, image thumbnail preview, file metadata, and 1-click download/preview.
 */
export function DownloadsSummary({ message }: { readonly message: ChatMessage }) {
  const { t } = useI18n();
  // Screenshots already show in their own browser card (MessageItem): listing them again doubled the image and its download.
  const items = React.useMemo(() => extractMessageDownloads(message.tools.filter((tool) => extractScreenshotData(tool) === null)), [message.tools]);
  if (items.length === 0) return null;

  return (
    <section className="@container mt-2 space-y-2" aria-label={t.downloads.title(items.length)}>
      <div className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
        <Sparkles className="size-3.5 text-[var(--brand-viper)]" aria-hidden />
        <span>{t.downloads.title(items.length)}:</span>
      </div>

      {/* Grid adjusts based on container width, not viewport — works in narrow chat panel */}
      <div className="grid grid-cols-2 gap-2 @[480px]:grid-cols-3 @[720px]:grid-cols-4">
        {items.map((item) => (
          <ArtifactCard key={item.downloadUrl} item={item} />
        ))}
      </div>
    </section>
  );
}
