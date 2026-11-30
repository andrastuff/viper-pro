import { z } from "zod";

export const DREAMING_CONTRACT_VERSION = 1;
const id = z.string().trim().min(1).max(128);
const revision = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const timestamp = z.iso.datetime({ precision: 3 });
const shortText = z.string().trim().min(1).max(2_000);

export const DREAMING_LIMITS = Object.freeze({
  runsPerWindow: 1, sourceItems: 50, inputBytes: 24_000, modelCalls: 2,
  totalTokens: 8_000, retryAttempts: 1, durationSeconds: 90, candidates: 5,
});

function validTimeZone(value: string) {
  if (/^[+-]/.test(value)) return false;
  try { new Intl.DateTimeFormat("en", { timeZone: value }); return true; }
  catch { return false; }
}

const clockTime = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
export const dreamingWindowSchema = z.object({
  timezone: z.string().max(96).refine(validTimeZone),
  startTime: clockTime,
  endTime: clockTime,
  daysOfWeek: z.array(z.number().int().min(0).max(6)).min(1).max(7)
    .refine(days => new Set(days).size === days.length),
  minIdleMinutes: z.number().int().min(1).max(240),
}).strict().refine(window => window.startTime !== window.endTime, { path: ["endTime"] });

const model = z.object({ provider: id, model: id }).strict();
const settings = {
  contractVersion: z.literal(DREAMING_CONTRACT_VERSION),
  revision,
  enabled: z.boolean(),
  schedule: dreamingWindowSchema,
  maxTokensPerRun: z.number().int().min(1).max(DREAMING_LIMITS.totalTokens),
};
export const dreamingSettingsSchema = z.discriminatedUnion("mode", [
  z.object({ ...settings, mode: z.literal("personal"), model: model.nullable() }).strict(),
  z.object({ ...settings, mode: z.literal("installation_audit") }).strict(),
]).refine(value => value.mode !== "personal" || !value.enabled || value.model !== null, { path: ["model"] });

export const dreamRunSchema = z.object({
  id, mode: z.enum(["personal", "installation_audit"]),
  windowKey: z.string().min(1).max(200),
  revision,
  status: z.enum(["queued", "running", "completed", "partial", "failed", "skipped", "cancelled"]),
  reason: z.enum(["disabled", "outside_window", "foreground_active", "idle_not_reached", "quota_exhausted", "consent_revoked",
    "budget_exhausted", "provider_unavailable", "invalid_output", "cancelled", "settings_changed", "no_evidence", "internal_error"]).nullable(),
  updatedAt: timestamp,
}).strict();

export const dreamEvidenceSchema = z.object({
  kind: z.enum(["message", "project_note", "audit_event"]),
  id,
  observedAt: timestamp,
}).strict();

export const dreamCandidateSchema = z.object({
  id,
  runId: id,
  kind: z.enum(["fact", "decision", "lesson", "pitfall", "preference", "audit_finding"]),
  action: z.enum(["propose", "flag_duplicate", "flag_conflict", "flag_stale"]),
  summary: shortText,
  expiresAt: timestamp.optional(),
  relatedMemory: z.object({ kind: z.enum(["project", "user"]), id }).strict().optional(),
  evidence: z.array(dreamEvidenceSchema).min(1).max(8),
  revision,
  state: z.enum(["pending", "accepted", "rejected", "expired"]),
}).strict();

export const dreamDigestSchema = z.object({
  runId: id,
  summary: shortText,
  candidateIds: z.array(id).max(DREAMING_LIMITS.candidates),
  finishedAt: timestamp,
  modelCalls: z.number().int().nonnegative(),
  tokens: z.number().int().nonnegative().nullable(),
}).strict();

export type DreamingWindow = z.infer<typeof dreamingWindowSchema>;
export type DreamingSettings = z.infer<typeof dreamingSettingsSchema>;
export type DreamRun = z.infer<typeof dreamRunSchema>;
export type DreamCandidate = z.infer<typeof dreamCandidateSchema>;
export type DreamDigest = z.infer<typeof dreamDigestSchema>;

export function defaultDreamingSettings(mode: DreamingSettings["mode"], timezone: string): DreamingSettings {
  return dreamingSettingsSchema.parse({
    mode, contractVersion: DREAMING_CONTRACT_VERSION, revision: 0, enabled: false,
    schedule: { timezone, startTime: "02:00", endTime: "05:00", daysOfWeek: [0, 1, 2, 3, 4, 5, 6], minIdleMinutes: 15 },
    maxTokensPerRun: DREAMING_LIMITS.totalTokens,
    ...(mode === "personal" ? { model: null } : {}),
  });
}
