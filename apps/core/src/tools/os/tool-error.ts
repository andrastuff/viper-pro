/**
 * Error whose `detail` is safe to show the model (no credentials, no raw arguments).
 * Generic classification alone hides *why* an edit or check failed, which blocks self-correction.
 */
export class DetailedToolError extends Error {
  constructor(message: string, readonly detail: string) { super(message); this.name = "DetailedToolError"; }
}
export function errorDetail(error: unknown) {
  return error instanceof DetailedToolError ? error.detail.slice(0, 2000) : undefined;
}
