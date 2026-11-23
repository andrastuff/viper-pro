/** PostgreSQL decodes JSON; SQLite stores that column as JSON text. */
export function bodyRow(value: unknown): Record<string, unknown> & { body: Record<string, unknown> } {
  if (typeof value !== "object" || value === null) throw new Error("Invalid Pro database row");
  const row = Object.fromEntries(Object.entries(value));
  const body: unknown = typeof row.body === "string" ? JSON.parse(row.body) : row.body;
  if (typeof body !== "object" || body === null || Array.isArray(body)) throw new Error("Invalid Pro database body");
  return { ...row, body: Object.fromEntries(Object.entries(body)) };
}
