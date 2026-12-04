export interface ChangelogItem {
  readonly title?: string;
  readonly text: string;
}

export interface ChangelogSection {
  readonly heading: string;
  readonly items: readonly ChangelogItem[];
}

export interface ChangelogRelease {
  readonly version: string;
  readonly date?: string;
  readonly status?: string;
  readonly sections: readonly ChangelogSection[];
}

export interface ChangelogPayload {
  readonly latestVersion: string;
  readonly latestStatus: string;
  readonly releases: readonly ChangelogRelease[];
  readonly source: "file" | "fallback";
}

export const FALLBACK_CHANGELOG: readonly ChangelogRelease[] = [
  {
    version: "1.0.0",
    date: "2026-12-03",
    status: "Stable",
    sections: [
      {
        heading: "Highlights",
        items: [
          {
            title: "Viper Pro Stable",
            text: "Agen otonom dengan penyimpanan default SQLite, tool workspace lengkap, environment Python terkelola, serta menu About & Changelog.",
          },
        ],
      },
    ],
  },
];

const RELEASE_RE = /^##\s+\[?v?([0-9]+\.[0-9]+\.[0-9]+(?:-[^\s\]]+)?)\]?(?:\s*[-—·]\s*([0-9]{4}-[0-9]{2}-[0-9]{2}))?(?:\s*(?:\(([^)]+)\)|·\s*(.+)))?\s*$/i;
const SECTION_RE = /^###\s+(.+?)\s*$/;
const ITEM_RE = /^[-*]\s+(.+?)\s*$/;
const BOLD_PREFIX_RE = /^\*\*([^*]+?):\*\*\s*(.+)$/;

type MutableRelease = { version: string; date?: string; status?: string; sections: { heading: string; items: ChangelogItem[] }[] };

function parseReleaseHeader(line: string): MutableRelease | null {
  const match = RELEASE_RE.exec(line);
  if (!match) return null;
  const date = match[2]?.trim();
  const status = (match[3] ?? match[4])?.trim() || "Stable";
  return { version: match[1].trim(), ...(date ? { date } : {}), status, sections: [] };
}

function parseItem(raw: string): ChangelogItem {
  const bold = BOLD_PREFIX_RE.exec(raw.trim());
  return bold ? { title: bold[1].trim(), text: bold[2].trim() } : { text: raw.trim() };
}

/** Parses standard Keep-a-Changelog markdown into structured releases for the UI About modal. */
export function parseChangelog(markdown: string): readonly ChangelogRelease[] {
  const releases: MutableRelease[] = [];
  let release: MutableRelease | null = null;
  let section: { heading: string; items: ChangelogItem[] } | null = null;

  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trim();
    const nextRelease = parseReleaseHeader(line);
    if (nextRelease) { release = nextRelease; releases.push(release); section = null; continue; }
    if (!release) continue;

    const sectionMatch = SECTION_RE.exec(line);
    if (sectionMatch) { section = { heading: sectionMatch[1].trim(), items: [] }; release.sections.push(section); continue; }

    const itemMatch = ITEM_RE.exec(line);
    if (!itemMatch) continue;
    section ??= (release.sections.push({ heading: "Changes", items: [] }), release.sections.at(-1)!);
    section.items.push(parseItem(itemMatch[1]));
  }
  return releases;
}
