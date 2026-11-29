"use client";

import * as React from "react";
import { Copy, Check, Search, FileSpreadsheet, Layers, WrapText, AlignLeft } from "lucide-react";
import { cn } from "@/lib/utils";

/** Merge range: s=start, e=end (0-indexed row/col) */
export interface MergeRange {
  readonly s: { readonly r: number; readonly c: number };
  readonly e: { readonly r: number; readonly c: number };
}

export interface SheetData {
  readonly name: string;
  readonly rowCount: number;
  readonly colCount: number;
  readonly data: readonly (readonly (string | number | boolean | null)[])[];
  /** Merged cell ranges from XLSX !merges */
  readonly merges?: readonly MergeRange[];
  /** Column pixel widths (may be undefined for auto) */
  readonly colWidths?: readonly (number | undefined)[];
  /** Row pixel heights (may be undefined for auto) */
  readonly rowHeights?: readonly (number | undefined)[];
}

interface SpreadsheetViewerProps {
  readonly sheets: readonly SheetData[];
  readonly initialSheetIndex?: number;
}

const MIN_COL_WIDTH = 80;
const DEFAULT_COL_WIDTH = 140;
const DEFAULT_ROW_HEIGHT = 28;

function getColumnLetter(colIndex: number): string {
  let letter = "";
  let temp = colIndex;
  while (temp >= 0) {
    letter = String.fromCharCode((temp % 26) + 65) + letter;
    temp = Math.floor(temp / 26) - 1;
  }
  return letter;
}

function formatCellValue(val: unknown): string {
  if (val === null || val === undefined || val === "") return "";
  if (typeof val === "number") {
    if (Number.isInteger(val) && Math.abs(val) >= 1000) return val.toLocaleString("id-ID");
    return String(val);
  }
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  return String(val);
}

function isNumericValue(val: unknown): boolean {
  if (typeof val === "number") return true;
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (!trimmed) return false;
    return !Number.isNaN(Number(trimmed.replace(/[Rp.,\s]/g, "")));
  }
  return false;
}

// ─── Build a lookup: "r,c" → merge info (colSpan, rowSpan) or null=hidden ───
interface MergeInfo {
  colSpan: number;
  rowSpan: number;
}

type MergeLookup = Map<string, MergeInfo | "hidden">;

function buildMergeLookup(merges: readonly MergeRange[], dataOffset: number): MergeLookup {
  const map: MergeLookup = new Map();
  for (const m of merges) {
    const colSpan = m.e.c - m.s.c + 1;
    const rowSpan = m.e.r - m.s.r + 1;
    // dataOffset = 1 because row 0 is the header row (displayed in thead)
    for (let r = m.s.r; r <= m.e.r; r++) {
      for (let c = m.s.c; c <= m.e.c; c++) {
        const key = `${r - dataOffset},${c}`;
        if (r === m.s.r && c === m.s.c) {
          map.set(key, { colSpan, rowSpan });
        } else {
          map.set(key, "hidden");
        }
      }
    }
  }
  return map;
}

// ─── Toolbar ─────────────────────────────────────────────────────────────────

function SheetToolbar({
  sheetName,
  rowCount,
  colCount,
  searchQuery,
  onSearchChange,
  onCopyTsv,
  copied,
  wrapText,
  onToggleWrap,
}: {
  readonly sheetName: string;
  readonly rowCount: number;
  readonly colCount: number;
  readonly searchQuery: string;
  readonly onSearchChange: (q: string) => void;
  readonly onCopyTsv: () => void;
  readonly copied: boolean;
  readonly wrapText: boolean;
  readonly onToggleWrap: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 bg-muted/30 px-4 py-2.5">
      <div className="flex items-center gap-2">
        <FileSpreadsheet className="size-4 text-emerald-500" />
        <span className="text-xs font-semibold text-foreground">{sheetName}</span>
        <span className="rounded-full bg-muted px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
          {rowCount.toLocaleString()} baris × {colCount} kolom
        </span>
      </div>
      <div className="flex items-center gap-2">
        {/* Wrap text toggle */}
        <button
          type="button"
          onClick={onToggleWrap}
          title={wrapText ? "Nonaktifkan wrap teks" : "Aktifkan wrap teks"}
          className={cn(
            "flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors",
            wrapText
              ? "border-[var(--brand-viper)] bg-[var(--brand-viper)]/10 text-[var(--brand-viper)]"
              : "border-border bg-background text-foreground hover:bg-accent",
          )}
        >
          {wrapText ? <WrapText className="size-3.5" /> : <AlignLeft className="size-3.5 text-muted-foreground" />}
          <span>{wrapText ? "Wrap On" : "Wrap"}</span>
        </button>

        {/* Search */}
        <div className="relative flex items-center">
          <Search className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Cari di sheet ini..."
            className="h-8 w-44 rounded-lg border border-border bg-background pl-8 pr-3 text-xs outline-none transition-all placeholder:text-muted-foreground focus:w-60 focus:border-[var(--brand-viper)]"
          />
        </div>

        {/* Copy TSV */}
        <button
          type="button"
          onClick={onCopyTsv}
          className="flex h-8 items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-accent"
        >
          {copied ? <Check className="size-3.5 text-emerald-500" /> : <Copy className="size-3.5 text-muted-foreground" />}
          <span>{copied ? "Tersalin" : "Salin Tabel"}</span>
        </button>
      </div>
    </div>
  );
}

// ─── Column header row ────────────────────────────────────────────────────────

function SheetGridThead({
  headers,
  colWidths,
}: {
  readonly headers: readonly string[];
  readonly colWidths: readonly (number | undefined)[];
}) {
  return (
    <thead className="sticky top-0 z-20 bg-muted/90 backdrop-blur-xs shadow-xs">
      {/* Excel-style column letter row */}
      <tr className="border-b border-border text-[11px] font-mono text-muted-foreground">
        <th className="sticky left-0 z-30 w-10 border-b border-r border-border bg-muted/95 p-1 text-center font-normal">#</th>
        {headers.map((_, idx) => (
          <th
            key={`cl-${idx}`}
            style={{ width: colWidths[idx] ?? DEFAULT_COL_WIDTH, minWidth: MIN_COL_WIDTH }}
            className="border-b border-r border-border/60 bg-muted/95 px-2 py-1 text-center font-semibold text-muted-foreground/80"
          >
            {getColumnLetter(idx)}
          </th>
        ))}
      </tr>
      {/* Header values row (row 1 of data) */}
      <tr className="border-b border-border font-medium text-foreground">
        <th className="sticky left-0 z-30 border-b border-r border-border bg-card p-1 text-center font-mono text-[10px] text-muted-foreground">1</th>
        {headers.map((h, idx) => (
          <th
            key={`hd-${idx}`}
            style={{ width: colWidths[idx] ?? DEFAULT_COL_WIDTH, minWidth: MIN_COL_WIDTH }}
            className="border-b border-r border-border/80 bg-card px-3 py-2 text-left font-semibold text-foreground/90 whitespace-pre-wrap break-words"
          >
            {h}
          </th>
        ))}
      </tr>
    </thead>
  );
}

// ─── Data row ────────────────────────────────────────────────────────────────

function SheetGridRow({
  row,
  rowNum,
  headersCount,
  isOdd,
  mergeLookup,
  rowIndex,
  rowHeight,
  colWidths,
  wrapText,
}: {
  readonly row: readonly (string | number | boolean | null)[];
  readonly rowNum: number;
  readonly headersCount: number;
  readonly isOdd: boolean;
  readonly mergeLookup: MergeLookup;
  readonly rowIndex: number; // 0-based index into filteredRows
  readonly rowHeight: number | undefined;
  readonly colWidths: readonly (number | undefined)[];
  readonly wrapText: boolean;
}) {
  const cells: React.ReactNode[] = [];

  for (let ci = 0; ci < headersCount; ci++) {
    const key = `${rowIndex},${ci}`;
    const mergeEntry = mergeLookup.get(key);

    // Hidden cell (covered by a merged cell above/left)
    if (mergeEntry === "hidden") continue;

    const val = row[ci] ?? null;
    const formatted = formatCellValue(val);
    const isNum = isNumericValue(val);
    const colSpan = mergeEntry ? mergeEntry.colSpan : 1;
    const rowSpan = mergeEntry ? mergeEntry.rowSpan : 1;

    cells.push(
      <td
        key={`c-${ci}`}
        colSpan={colSpan > 1 ? colSpan : undefined}
        rowSpan={rowSpan > 1 ? rowSpan : undefined}
        style={{
          width: colWidths[ci] ?? DEFAULT_COL_WIDTH,
          minWidth: MIN_COL_WIDTH,
          ...(rowSpan > 1 ? { verticalAlign: "top" } : {}),
        }}
        className={cn(
          "border-b border-r border-border/50 px-3 py-1.5 text-foreground/90",
          isNum ? "text-right font-mono tabular-nums" : "text-left",
          wrapText ? "whitespace-pre-wrap break-words" : "truncate",
          mergeEntry ? "bg-blue-500/[0.03] font-medium" : "",
        )}
        title={!wrapText && formatted ? formatted : undefined}
      >
        {formatted || <span className="text-muted-foreground/30">-</span>}
      </td>,
    );
  }

  return (
    <tr
      style={{ height: rowHeight ?? DEFAULT_ROW_HEIGHT }}
      className={cn("border-b border-border/30", isOdd ? "bg-muted/20" : "bg-background")}
    >
      {/* Row number gutter */}
      <td className="sticky left-0 z-10 w-10 border-b border-r border-border/50 bg-muted/50 p-1 text-center font-mono text-[10px] text-muted-foreground/70 select-none">
        {rowNum}
      </td>
      {cells}
    </tr>
  );
}

// ─── Sheet tabs ───────────────────────────────────────────────────────────────

function SheetTabs({
  sheets,
  activeIdx,
  onSelect,
}: {
  readonly sheets: readonly SheetData[];
  readonly activeIdx: number;
  readonly onSelect: (idx: number) => void;
}) {
  if (sheets.length <= 1) return null;
  return (
    <div className="flex h-10 shrink-0 items-center gap-1 overflow-x-auto border-t border-border/80 bg-muted/50 px-2 py-1">
      <div className="flex items-center gap-1.5 px-2 text-xs font-medium text-muted-foreground">
        <Layers className="size-3.5" />
        <span>Sheets:</span>
      </div>
      {sheets.map((s, idx) => (
        <button
          key={s.name}
          type="button"
          onClick={() => onSelect(idx)}
          className={cn(
            "flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-all",
            activeIdx === idx
              ? "border border-border bg-background text-[var(--brand-viper)] shadow-xs"
              : "text-muted-foreground hover:bg-background/60 hover:text-foreground",
          )}
        >
          <span>{s.name}</span>
          <span className="text-[10px] text-muted-foreground">({s.rowCount})</span>
        </button>
      ))}
    </div>
  );
}

// ─── Data hook ────────────────────────────────────────────────────────────────

function useSheetData(currentSheet: SheetData | undefined, searchQuery: string) {
  const { headers, rows, colCount, mergeLookup, colWidths, rowHeights } = React.useMemo(() => {
    if (!currentSheet?.data?.length) {
      return { headers: [] as string[], rows: [] as readonly (readonly (string | number | boolean | null)[])[], colCount: 0, mergeLookup: new Map<string, MergeInfo | "hidden">(), colWidths: [] as (number | undefined)[], rowHeights: [] as (number | undefined)[] };
    }
    const firstRow = currentSheet.data[0] ?? [];
    const maxCols = Math.max(firstRow.length, ...currentSheet.data.slice(0, 20).map((r) => r?.length ?? 0), 1);
    const sheetHeaders = Array.from({ length: maxCols }, (_, idx) => {
      const val = firstRow[idx];
      return val !== null && val !== undefined && val !== "" ? String(val) : getColumnLetter(idx);
    });

    // Col widths: use sheet data or default
    const cw: (number | undefined)[] = Array.from({ length: maxCols }, (_, i) => currentSheet.colWidths?.[i]);

    // Row heights: index 0 = header row, rest = data rows
    const rh: (number | undefined)[] = Array.from({ length: currentSheet.data.length }, (_, i) => currentSheet.rowHeights?.[i]);

    // Build merge lookup (offset 1 because header row is row index 0)
    const ml = buildMergeLookup(currentSheet.merges ?? [], 1);

    return {
      headers: sheetHeaders,
      rows: currentSheet.data.slice(1),
      colCount: maxCols,
      mergeLookup: ml,
      colWidths: cw,
      rowHeights: rh,
    };
  }, [currentSheet]);

  const filteredRows = React.useMemo(() => {
    if (!searchQuery.trim()) return rows;
    const q = searchQuery.toLowerCase();
    return rows.filter((r) => r.some((c) => c !== null && c !== undefined && String(c).toLowerCase().includes(q)));
  }, [rows, searchQuery]);

  return { headers, filteredRows, colCount, mergeLookup, colWidths, rowHeights };
}

// ─── Main component ───────────────────────────────────────────────────────────

export function SpreadsheetViewer({ sheets, initialSheetIndex = 0 }: SpreadsheetViewerProps) {
  const [activeSheetIndex, setActiveSheetIndex] = React.useState(initialSheetIndex);
  const [searchQuery, setSearchQuery] = React.useState("");
  const [copied, setCopied] = React.useState(false);
  const [wrapText, setWrapText] = React.useState(true); // default wrap ON

  const currentSheet = sheets[activeSheetIndex] ?? sheets[0];
  const { headers, filteredRows, colCount, mergeLookup, colWidths, rowHeights } = useSheetData(currentSheet, searchQuery);

  const handleCopyTsv = React.useCallback(async () => {
    if (!currentSheet?.data) return;
    const tsv = currentSheet.data.map((r) => r.map((c) => (c == null ? "" : String(c))).join("\t")).join("\n");
    await navigator.clipboard.writeText(tsv).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }, [currentSheet]);

  if (!currentSheet) {
    return <div className="flex h-64 items-center justify-center text-sm text-muted-foreground">Tidak ada data.</div>;
  }

  return (
    <div className="flex size-full flex-col overflow-hidden rounded-xl border border-border/80 bg-card shadow-xl">
      <SheetToolbar
        sheetName={currentSheet.name}
        rowCount={filteredRows.length}
        colCount={colCount}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onCopyTsv={handleCopyTsv}
        copied={copied}
        wrapText={wrapText}
        onToggleWrap={() => setWrapText((v) => !v)}
      />
      <div className="relative flex-1 overflow-auto bg-background">
        <table className="w-full border-separate border-spacing-0 text-left text-xs">
          <SheetGridThead headers={headers} colWidths={colWidths} />
          <tbody>
            {filteredRows.length === 0 ? (
              <tr>
                <td colSpan={headers.length + 1} className="py-12 text-center text-sm text-muted-foreground">
                  {searchQuery ? `Tidak ada data yang cocok dengan pencarian "${searchQuery}".` : "Tidak ada data."}
                </td>
              </tr>
            ) : (
              filteredRows.map((row, idx) => (
                <SheetGridRow
                  key={`r-${idx + 2}`}
                  row={row}
                  rowNum={idx + 2}
                  headersCount={headers.length}
                  isOdd={idx % 2 === 1}
                  mergeLookup={mergeLookup}
                  rowIndex={idx}
                  rowHeight={rowHeights[idx + 1]}
                  colWidths={colWidths}
                  wrapText={wrapText}
                />
              ))
            )}
          </tbody>
        </table>
      </div>
      <SheetTabs
        sheets={sheets}
        activeIdx={activeSheetIndex}
        onSelect={(idx) => {
          setActiveSheetIndex(idx);
          setSearchQuery("");
        }}
      />
    </div>
  );
}
