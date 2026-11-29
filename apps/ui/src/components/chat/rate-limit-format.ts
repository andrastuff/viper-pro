import type { QuotaStatus, RateLimitInfo } from "@/lib/viper/types";

export interface ResetIndicator {
  readonly tone: "limit" | "warn" | "quota";
  readonly badge: string;
  readonly title: string;
}

function formatDurationId(totalSeconds: number): string {
  const d = Math.floor(totalSeconds / 86_400);
  const h = Math.floor((totalSeconds % 86_400) / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  if (d > 0) return h > 0 ? `${d}hr ${h}j` : `${d}hr`;
  if (h > 0) return m > 0 ? `${h}j ${m}m` : `${h}j`;
  if (m > 0) return `${m}m`;
  return `${Math.max(1, s)}dtk`;
}

/** Formats an active rate-limit cooldown or live quota status into a compact badge and tooltip. */
export function formatResetIndicator(
  rateLimit: RateLimitInfo | undefined,
  nowMs = Date.now(),
  quota?: QuotaStatus,
): ResetIndicator | null {
  if (nowMs <= 0) return null;
  if (rateLimit?.limited) {
    const remainingMs = rateLimit.resetAt !== undefined
      ? rateLimit.resetAt - nowMs
      : (rateLimit.retryAfterSec ?? 0) * 1000;
    if (remainingMs > 0) {
      const duration = formatDurationId(Math.ceil(remainingMs / 1000));
      const resetDate = new Date(rateLimit.resetAt ?? nowMs + remainingMs);
      const clock = remainingMs >= 86_400_000
        ? resetDate.toLocaleString("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false })
        : resetDate.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", hour12: false });
      const badge = rateLimit.exactReset ? `Reset ${duration}` : `Limit · ~${duration}`;
      const reason = rateLimit.reason ?? "Kuota / rate limit tercapai";
      return { tone: "limit", badge, title: `${reason} · estimasi reset pukul ${clock}` };
    }
  }
  if (!quota) return null;
  const resetRem = quota.resetAt !== undefined && quota.resetAt > nowMs ? formatDurationId(Math.ceil((quota.resetAt - nowMs) / 1000)) : null;
  const resetClock = quota.resetAt ? new Date(quota.resetAt).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", hour12: false }) : null;
  const badge = resetRem ? `Kuota ${quota.remainingPercent}% · ${resetRem}` : `Kuota ${quota.remainingPercent}%`;
  const title = resetClock ? `Sisa kuota ${quota.remainingPercent}% · reset pukul ${resetClock}` : `Sisa kuota ${quota.remainingPercent}%`;
  const tone = quota.remainingPercent <= 20 ? "warn" : "quota";
  return { tone, badge, title };
}
