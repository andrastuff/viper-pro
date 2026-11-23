/** Suggestions only: never change matching semantics or apply a fuzzy edit. */
export function editHints(text: string, target: string) {
  const needle = target.split("\n").map(line => line.trim()).find(line => line.length >= 8 && line.length <= 200);
  if (!needle) return "";
  const wanted = normalize(needle); if (wanted.length < 8) return "";
  const matches: { line: number; text: string; score: number }[] = [];
  const lines = text.split("\n"); let compared = 0;
  for (let i = 0; i < Math.min(lines.length, 20000) && compared < 300; i++) {
    const line = lines[i]!; if (line.length > 500) continue;
    const candidate = normalize(line); if (Math.abs(candidate.length - wanted.length) > 12) continue;
    if (candidate.slice(0, 4) !== wanted.slice(0, 4)) continue;
    compared++; const score = distance(wanted, candidate, 8); if (score > 8) continue;
    matches.push({ line: i + 1, text: line.slice(0, 200), score });
  }
  matches.sort((a, b) => a.score - b.score || a.line - b.line);
  return matches.length ? " Possible matches (unverified; inspect exact context): " + matches.slice(0, 3).map(m => `line ${m.line}: ${m.text}`).join(" | ") : "";
}
function normalize(value: string) { return value.replace(/\s+/g, "").replace(/["']/g, "'"); }
function distance(a: string, b: string, threshold: number) {
  if (a.length > 200 || b.length > 212) return threshold + 1;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i]; let minimum = i;
    for (let j = 1; j <= b.length; j++) {
      const n = Math.min(current[j - 1]! + 1, previous[j]! + 1, previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      current.push(n); minimum = Math.min(minimum, n);
    }
    if (minimum > threshold) return threshold + 1; previous = current;
  }
  return previous[b.length]!;
}
