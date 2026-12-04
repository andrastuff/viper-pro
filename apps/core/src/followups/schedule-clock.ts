const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const RANGES = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]] as const;

const MONTHS = "JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC".split(" ");
const DAYS = "SUN MON TUE WED THU FRI SAT".split(" ");

function parseField(value: string, index: number) {
  const [min, max] = RANGES[index]!;
  const parsed = new Set<number>();
  const names = index === 3 ? MONTHS : index === 4 ? DAYS : [];
  const field = value.toUpperCase().replace(/[A-Z]{3}/g, name => {
    const position = names.indexOf(name);
    return position < 0 ? name : String(min + position);
  });
  for (const segment of field.split(",")) addSegment(parsed, segment, min, max);
  if (index === 4 && parsed.delete(7)) parsed.add(0);
  return [...parsed].sort((a, b) => a - b);
}

function addSegment(parsed: Set<number>, segment: string, min: number, max: number) {
  const match = /^(\*|\d{1,2})(?:-(\d{1,2}))?(?:\/(\d{1,2}))?$/.exec(segment);
  if (!match) throw new RangeError("Invalid cron field.");
  const wildcard = match[1] === "*";
  const from = wildcard ? min : Number(match[1]);
  const to = segmentEnd(match[2], wildcard || Boolean(match[3]), from, max);
  const step = Number(match[3] ?? 1);
  if (wildcard && match[2]) throw new RangeError("A wildcard cannot start a cron range.");
  addRange(parsed, from, to, step, min, max);
}

function addRange(parsed: Set<number>, from: number, to: number, step: number, min: number, max: number) {
  if (from < min || from > to || to > max || step < 1) throw new RangeError("Cron field out of range.");
  for (let part = from; part <= to; part += step) parsed.add(part);
}

function segmentEnd(end: string | undefined, extend: boolean, from: number, max: number) {
  if (end !== undefined) return Number(end);
  return extend ? max : from;
}

function cronRule(expression: string) {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5 || expression.length > 120) throw new RangeError("Cron requires five fields: minute, hour, day, month, weekday.");
  const [minutes, hours, days, months, weekdays] = fields.map(parseField) as [number[], number[], number[], number[], number[]];
  return { minutes, hours, days, months, weekdays, anyDay: fields[2]!.startsWith("*"), anyWeekday: fields[4]!.startsWith("*") };
}

function wallClock(timezone: string) {
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone, hourCycle: "h23", calendar: "iso8601", numberingSystem: "latn",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  });
  return (at: number) => {
    const parts = formatter.formatToParts(at);
    const part = (type: string) => Number(parts.find(item => item.type === type)?.value);
    return Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"));
  };
}

function dayMatches(rule: ReturnType<typeof cronRule>, date: Date) {
  if (!rule.months.includes(date.getUTCMonth() + 1)) return false;
  const day = rule.days.includes(date.getUTCDate());
  const weekday = rule.weekdays.includes(date.getUTCDay());
  return rule.anyDay || rule.anyWeekday ? day && weekday : day || weekday;
}

function dayOffsets(clock: ReturnType<typeof wallClock>, date: number) {
  return [...new Set([-DAY, -DAY / 2, 0, DAY / 2, DAY, DAY * 1.5, DAY * 2].map(delta => {
    const instant = date + delta;
    return clock(instant) - instant;
  }))];
}

/** Skip nonexistent wall times and run only once when a wall time occurs twice. */
export function nextCronRun(expression: string, timezone: string, after: number): number {
  const rule = cronRule(expression);
  const clock = wallClock(timezone);
  const first = Math.floor(clock(after) / DAY) * DAY;
  for (let day = first; day <= first + 8 * 366 * DAY; day += DAY) {
    if (!dayMatches(rule, new Date(day))) continue;
    const candidate = firstDayRun(rule, clock, day, after);
    if (candidate !== undefined) return candidate;
  }
  throw new RangeError("Cron does not match a date within eight years.");
}

function firstDayRun(rule: ReturnType<typeof cronRule>, clock: ReturnType<typeof wallClock>, day: number, after: number) {
  const offsets = dayOffsets(clock, day);
  for (const hour of rule.hours) {
    for (const minute of rule.minutes) {
      const wall = day + (hour * 60 + minute) * MINUTE;
      const candidate = firstInstant(clock, offsets, wall);
      if (candidate !== undefined && candidate > after) return candidate;
    }
  }
  return undefined;
}

function firstInstant(clock: ReturnType<typeof wallClock>, offsets: readonly number[], wall: number) {
  return offsets.map(offset => wall - offset).filter(instant => clock(instant) === wall).sort((a, b) => a - b)[0];
}

export function parseOnceRun(input: string, timezone: string) {
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(:\d{2}(?:\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})?$/.exec(input);
  if (!match) throw new RangeError("runAt must be an ISO 8601 date-time.");
  const wall = Date.parse(`${match[1]}Z`);
  const wallWithSeconds = Date.parse(`${match[1]}${match[2] ?? ""}Z`);
  if (!Number.isFinite(wall) || !Number.isFinite(wallWithSeconds) || new Date(wall).toISOString().slice(0, 16) !== match[1]) {
    throw new RangeError("runAt contains an invalid date or time.");
  }
  if (match[3]) {
    const instant = Date.parse(input);
    if (Number.isFinite(instant)) return instant;
    throw new RangeError("runAt contains an invalid UTC offset.");
  }
  const clock = wallClock(timezone);
  const instant = firstInstant(clock, dayOffsets(clock, Math.floor(wall / DAY) * DAY), wall);
  if (instant === undefined) throw new RangeError("runAt does not exist in the selected timezone.");
  return instant + wallWithSeconds - wall;
}
