/** Monospace columns a phone shows without wrapping: 51 measured on a real phone (2026-12-26), less a margin for larger fonts. */
const TABLE_WIDTH = 46;
const MAX_CELL_LINES = 3;
/** A number with its unit ("8,0 rb") stays on one line. */
const AMOUNT = /^\D?\d.{0,9}$/;
const GRAPHEMES = new Intl.Segmenter();
/** Emoji take two monospace columns; padding by string length would push the next column out of line. */
const cellWidth = (text: string) => {
  let width = 0;
  for (const { segment } of GRAPHEMES.segment(text)) width += /\p{Emoji_Presentation}|\uFE0F/u.test(segment) ? 2 : 1;
  return width;
};
const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

/** Column widths that fit a phone, wrapping between words only; undefined when even the longest words do not fit. */
function fitColumns(rows: readonly (readonly string[])[]): number[] | undefined {
  const cols = rows[0]!.length;
  const widest = (measure: (cell: string) => number) => Array.from({ length: cols }, (_, k) => Math.max(1, ...rows.map(row => measure(row[k]!))));
  const natural = widest(cellWidth);
  const room = TABLE_WIDTH - 3 * (cols - 1);
  if (sum(natural) <= room) return natural;
  const widths = widest(cell => AMOUNT.test(cell) ? cellWidth(cell) : Math.max(0, ...cell.split(/\s+/).map(cellWidth)));
  if (sum(widths) > room) return undefined;
  for (let left = room - sum(widths); left > 0; left -= 1) {
    const lacking = widths.map((width, k) => natural[k]! - width);
    widths[lacking.indexOf(Math.max(...lacking))]! += 1;
  }
  return widths;
}

function wrapCell(cell: string, width: number): string[] {
  const lines = [""];
  for (const word of cell.split(/\s+/)) {
    const joined = lines.at(-1) ? `${lines.at(-1)} ${word}` : word;
    if (cellWidth(joined) <= width) lines[lines.length - 1] = joined;
    else lines.push(word);
  }
  return lines;
}

const pad = (text: string, width: number) => text + " ".repeat(Math.max(0, width - cellWidth(text)));

/** Aligned monospace text for `rows` (header first, all the same length), or undefined when it cannot fit a phone. */
export function alignedTable(rows: readonly (readonly string[])[]): string | undefined {
  const fitted = fitColumns(rows);
  if (!fitted) return undefined;
  const wrapped = rows.map(row => row.map((cell, k) => wrapCell(cell, fitted[k]!)));
  const heights = wrapped.map(row => Math.max(...row.map(cell => cell.length)));
  if (heights.some(height => height > MAX_CELL_LINES)) return undefined;
  const widths = fitted.map((_, k) => Math.max(1, ...wrapped.flatMap(row => row[k]!.map(cellWidth))));
  // ASCII on purpose: box-drawing dashes come from a wider fallback font on some phones, so the rule missed the columns.
  const rule = widths.map(width => "-".repeat(width)).join("-+-");
  const [head, ...body] = wrapped.map((row, r) => Array.from({ length: heights[r]! }, (_, line) =>
    widths.map((width, k) => pad(row[k]![line] ?? "", width)).join(" | ").trimEnd()).join("\n"));
  // Rows that wrap need a line between them, or two rows read as one.
  const between = heights.slice(1).some(height => height > 1) ? `\n${rule}\n` : "\n";
  return [head!, rule, ...(body.length ? [body.join(between)] : [])].join("\n");
}
