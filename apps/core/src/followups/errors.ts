export class FollowupError extends Error {
  constructor(readonly code: "invalid" | "ambiguous" | "not_found" | "limit" | "chain" | "unavailable", message: string) { super(message); }
}
