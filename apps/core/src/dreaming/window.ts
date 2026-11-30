import type { DreamingWindow } from "./contracts.js";

const MINUTE = 60_000;
const DAY = 1_440 * MINUTE;
const HOUR = 60 * MINUTE;

export interface DreamWindow {
  readonly key: string;
  readonly startsAt: number;
  readonly endsAt: number;
}

function zoneClock(timeZone: string) {
  const format = new Intl.DateTimeFormat("en-GB", {
    timeZone, calendar: "iso8601", numberingSystem: "latn", hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  });
  return (instant: number) => {
    const parts = Object.fromEntries(format.formatToParts(instant).map(({ type, value }) => [type, Number(value)]));
    return Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!);
  };
}

/** Invert the minute-resolution local clock. The two offsets around a DST transition bound the search. */
function resolveLocal(local: number, clock: ReturnType<typeof zoneClock>): number {
  const guesses = [...new Set([-36, -12, 0, 12, 36].map(hours => {
    const probe = local + hours * HOUR;
    return local - (clock(probe) - probe);
  }))].sort((a, b) => a - b);
  const exact = guesses.find(guess => clock(guess) === local);
  if (exact !== undefined) return exact; // The first occurrence of a repeated local minute.
  // A skipped minute resolves to the first valid local minute after the gap.
  let low = guesses[0]!, high = guesses.at(-1)!;
  while (high - low > MINUTE) {
    const mid = low + Math.floor((high - low) / (2 * MINUTE)) * MINUTE;
    if (clock(mid) >= local) high = mid; else low = mid;
  }
  return high;
}

function dayWindow(localDay: number, schedule: DreamingWindow, clock: ReturnType<typeof zoneClock>): DreamWindow | null {
  const day = new Date(localDay);
  if (!schedule.daysOfWeek.includes(day.getUTCDay())) return null;
  const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
  const begins = minutes(schedule.startTime);
  const ends = minutes(schedule.endTime);
  const startsAt = resolveLocal(localDay + begins * MINUTE, clock);
  const endsAt = resolveLocal(localDay + ends * MINUTE + (ends < begins ? DAY : 0), clock);
  return startsAt < endsAt ? { key: day.toISOString().slice(0, 10), startsAt, endsAt } : null;
}

export function activeDreamWindow(schedule: DreamingWindow, now: number): DreamWindow | null {
  if (!Number.isFinite(now)) return null;
  const clock = zoneClock(schedule.timezone);
  const today = Math.floor(clock(now) / DAY) * DAY;
  for (const day of [today, today - DAY]) {
    const window = dayWindow(day, schedule, clock);
    if (window && now >= window.startsAt && now < window.endsAt) return window;
  }
  return null;
}

export function nextDreamWindow(schedule: DreamingWindow, now: number): DreamWindow | null {
  if (!Number.isFinite(now)) return null;
  const active = activeDreamWindow(schedule, now);
  if (active) return active;
  const clock = zoneClock(schedule.timezone);
  const today = Math.floor(clock(now) / DAY) * DAY;
  for (let offset = 0; offset <= 7; offset++) {
    const window = dayWindow(today + offset * DAY, schedule, clock);
    if (window && window.startsAt >= now) return window;
  }
  return null;
}
