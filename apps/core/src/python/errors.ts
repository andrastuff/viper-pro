export class PythonOperationError extends Error {
  constructor(readonly code: string, readonly diagnostic: string) { super(code); this.name = "PythonOperationError"; }
}
export function safeDiagnostic(value: string) {
  return value.replace(/(?:sk-|sk_)[A-Za-z0-9_-]+|Bearer\s+\S+/g, "[REDACTED]")
    .replace(/https?:\/\/[^\s/@]+:[^\s/@]+@/g, "https://[REDACTED]@").slice(-2500);
}
