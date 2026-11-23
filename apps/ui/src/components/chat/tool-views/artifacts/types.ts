import type { LucideIcon } from "lucide-react";
import { Archive, FileCode, FileSpreadsheet, FileText, Film, Image as ImageIcon, Music } from "lucide-react";

export type ArtifactCategory = "pdf" | "sheet" | "doc" | "image" | "video" | "audio" | "archive" | "code" | "generic";

export interface ArtifactCategoryMeta {
  readonly category: ArtifactCategory;
  readonly icon: LucideIcon;
  readonly badgeBg: string;
  readonly badgeText: string;
  readonly border: string;
  readonly accent: string;
}

export const CATEGORY_META: Record<ArtifactCategory, ArtifactCategoryMeta> = {
  pdf: {
    category: "pdf",
    icon: FileText,
    badgeBg: "bg-rose-500/10 dark:bg-rose-500/20",
    badgeText: "text-rose-600 dark:text-rose-400",
    border: "border-rose-500/20 dark:border-rose-500/30",
    accent: "bg-rose-500",
  },
  sheet: {
    category: "sheet",
    icon: FileSpreadsheet,
    badgeBg: "bg-emerald-500/10 dark:bg-emerald-500/20",
    badgeText: "text-emerald-600 dark:text-emerald-400",
    border: "border-emerald-500/20 dark:border-emerald-500/30",
    accent: "bg-emerald-500",
  },
  doc: {
    category: "doc",
    icon: FileText,
    badgeBg: "bg-blue-500/10 dark:bg-blue-500/20",
    badgeText: "text-blue-600 dark:text-blue-400",
    border: "border-blue-500/20 dark:border-blue-500/30",
    accent: "bg-blue-500",
  },
  image: {
    category: "image",
    icon: ImageIcon,
    badgeBg: "bg-purple-500/10 dark:bg-purple-500/20",
    badgeText: "text-purple-600 dark:text-purple-400",
    border: "border-purple-500/20 dark:border-purple-500/30",
    accent: "bg-purple-500",
  },
  video: {
    category: "video",
    icon: Film,
    badgeBg: "bg-amber-500/10 dark:bg-amber-500/20",
    badgeText: "text-amber-600 dark:text-amber-400",
    border: "border-amber-500/20 dark:border-amber-500/30",
    accent: "bg-amber-500",
  },
  audio: {
    category: "audio",
    icon: Music,
    badgeBg: "bg-orange-500/10 dark:bg-orange-500/20",
    badgeText: "text-orange-600 dark:text-orange-400",
    border: "border-orange-500/20 dark:border-orange-500/30",
    accent: "bg-orange-500",
  },
  archive: {
    category: "archive",
    icon: Archive,
    badgeBg: "bg-slate-500/10 dark:bg-slate-500/20",
    badgeText: "text-slate-600 dark:text-slate-400",
    border: "border-slate-500/20 dark:border-slate-500/30",
    accent: "bg-slate-500",
  },
  code: {
    category: "code",
    icon: FileCode,
    badgeBg: "bg-cyan-500/10 dark:bg-cyan-500/20",
    badgeText: "text-cyan-600 dark:text-cyan-400",
    border: "border-cyan-500/20 dark:border-cyan-500/30",
    accent: "bg-cyan-500",
  },
  generic: {
    category: "generic",
    icon: FileText,
    badgeBg: "bg-muted text-muted-foreground",
    badgeText: "text-muted-foreground",
    border: "border-border",
    accent: "bg-muted-foreground",
  },
};

/** By file extension first, then MIME type; tested separately (the old combined "name mime" string broke the anchors). */
const BY_EXTENSION: readonly (readonly [RegExp, ArtifactCategory])[] = [
  [/\.pdf$/i, "pdf"], [/\.(xlsx|xls|csv|tsv|ods)$/i, "sheet"], [/\.(docx|doc|rtf|odt|pptx|ppt)$/i, "doc"],
  [/\.(png|jpe?g|webp|svg|gif|bmp|avif)$/i, "image"], [/\.(mp4|webm|mkv|mov)$/i, "video"], [/\.(mp3|wav|ogg|m4a|flac)$/i, "audio"],
  [/\.(zip|tar|gz|tgz|7z|rar)$/i, "archive"], [/\.(json|xml|ya?ml|js|ts|py|sh|html|css|md|txt|log)$/i, "code"],
];
const BY_MIME: readonly (readonly [RegExp, ArtifactCategory])[] = [
  [/^application\/pdf$/i, "pdf"], [/spreadsheet|excel|^text\/csv$/i, "sheet"], [/wordprocessing|msword|presentation|powerpoint/i, "doc"],
  [/^image\//i, "image"], [/^video\//i, "video"], [/^audio\//i, "audio"], [/zip|x-tar|gzip|x-7z|x-rar/i, "archive"],
  [/json|xml|yaml|javascript|typescript|python|^text\//i, "code"],
];

export function getArtifactCategory(mime: string, name: string): ArtifactCategoryMeta {
  const found = BY_EXTENSION.find(([pattern]) => pattern.test(name)) ?? BY_MIME.find(([pattern]) => pattern.test(mime));
  return CATEGORY_META[found ? found[1] : "generic"];
}
