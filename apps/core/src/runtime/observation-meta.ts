/**
 * Short facts about an old tool result (line range, content hash, first error line) for the one-line summary that
 * replaces it once it is pruned from the context.
 */
const asNumber = (value: unknown) => (typeof value === "number" ? value : undefined);

function rangeAndHash(obj: Record<string, unknown>): string[] {
  const parts: string[] = [];
  const start = asNumber(obj.startLine), end = asNumber(obj.endLine);
  if (start !== undefined && end !== undefined) {
    const total = asNumber(obj.totalLines);
    parts.push(`lines=${start}..${end}${total !== undefined ? `/${total}` : ""}`);
  }
  if (typeof obj.sha256 === "string" && obj.sha256.length >= 12) parts.push(`sha256=${obj.sha256.slice(0, 12)}`);
  return parts;
}

/** The error text of a failed call: error.message, a string error, or the first stderr line. */
function jsonErrorMessage(obj: Record<string, unknown>): string | undefined {
  const errObj = obj.error && typeof obj.error === "object" ? (obj.error as Record<string, unknown>) : undefined;
  if (typeof errObj?.message === "string") return errObj.message;
  if (typeof obj.error === "string") return obj.error;
  return typeof obj.stderr === "string" ? obj.stderr.split(/\r?\n/)[0] : undefined;
}

function jsonMeta(obj: Record<string, unknown>, logicalOk: boolean): string[] {
  const parts = rangeAndHash(obj);
  const errMsg = logicalOk ? undefined : jsonErrorMessage(obj);
  if (errMsg) parts.push(`err=${errMsg.replace(/\s+/g, " ").slice(0, 80)}`);
  return parts;
}

export function extractObservationMeta(step: { readonly text: string; readonly logicalOk: boolean }): string {
  const trimmed = step.text.trim();
  if (trimmed.startsWith("{")) {
    try {
      const parts = jsonMeta(JSON.parse(trimmed) as Record<string, unknown>, step.logicalOk);
      if (parts.length > 0) return `, ${parts.join(", ")}`;
    } catch {
      // fall through to plain-text error extraction
    }
  }
  if (!step.logicalOk) {
    const firstLine = trimmed.split(/\r?\n/).find(l => l.trim().length > 0);
    if (firstLine) return `, err=${firstLine.trim().slice(0, 80)}`;
  }
  return "";
}
