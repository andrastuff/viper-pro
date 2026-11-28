import { DREAMING_LIMITS, type DreamingSettings } from "./contracts.js";
import { mayRunDreaming, type DreamingAccess, type DreamingModelConsent } from "./access.js";
import { activeDreamWindow, type DreamWindow } from "./window.js";

export interface DreamingActivity {
  readonly foregroundActive: boolean;
  readonly lastForegroundAt: number | null;
}

type SkipReason = "disabled" | "outside_window" | "foreground_active" | "idle_not_reached" | "quota_exhausted" | "consent_revoked";
type GateResult = { readonly allowed: true; readonly window: DreamWindow } | { readonly allowed: false; readonly reason: SkipReason };

interface GateInput {
  readonly settings: DreamingSettings;
  readonly access: DreamingAccess;
  readonly consent?: DreamingModelConsent;
  readonly activity: DreamingActivity;
  readonly now: number;
  readonly allocatedSlots: (key: string) => number;
}

/** Advisory gate. The durable store must still enforce quota and ownership at claim time. */
export function evaluateDreamingGate(input: GateInput): GateResult {
  const { settings, access, consent, activity, now, allocatedSlots } = input;
  if (!settings.enabled) return { allowed: false, reason: "disabled" };
  if (!mayRunDreaming(access, settings, consent)) return { allowed: false, reason: "consent_revoked" };
  const window = activeDreamWindow(settings.schedule, now);
  if (!window) return { allowed: false, reason: "outside_window" };
  if (activity.foregroundActive) return { allowed: false, reason: "foreground_active" };
  if (activity.lastForegroundAt !== null && now - activity.lastForegroundAt < settings.schedule.minIdleMinutes * 60_000)
    return { allowed: false, reason: "idle_not_reached" };
  if (allocatedSlots(window.key) >= DREAMING_LIMITS.runsPerWindow) return { allowed: false, reason: "quota_exhausted" };
  return { allowed: true, window };
}
