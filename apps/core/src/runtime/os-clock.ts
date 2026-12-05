/** The timezone of the Core process, sourced from the host (or the process TZ override). */
export function hostTimezone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

export function hostLocalDate(date = new Date()): string {
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function hostLocalClock(date = new Date()) {
  const minutesEast = -date.getTimezoneOffset();
  const offsetHours = String(Math.floor(Math.abs(minutesEast) / 60)).padStart(2, "0");
  const offsetMinutes = String(Math.abs(minutesEast) % 60).padStart(2, "0");
  const offset = `${minutesEast < 0 ? "-" : "+"}${offsetHours}:${offsetMinutes}`;
  const clock = date.toTimeString().slice(0, 8);
  return { timezone: hostTimezone(), localTime: `${hostLocalDate(date)}T${clock}${offset}`, utcTime: date.toISOString() };
}

export function formatLocalTime(instant: string, timezone: string): string {
  return new Intl.DateTimeFormat("id-ID", { timeZone: timezone, dateStyle: "medium", timeStyle: "short" }).format(new Date(instant));
}
