/**
 * Calendar helpers for visit statistics. Every visit is filed under a day, hour and weekday in one
 * reporting time zone (ANALYTICS_TIMEZONE, an IANA name such as "Europe/London"; default UTC), so
 * "today", weekdays and months mean the same thing everywhere in the admin.
 *
 * Changing the time zone affects new visits only: stored visits keep the day they were filed under.
 */

function validZone(name: string | undefined): string | null {
  if (!name) return null;
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: name });
    return name;
  } catch {
    return null;
  }
}

export const REPORT_TZ = validZone(process.env.ANALYTICS_TIMEZONE?.trim()) ?? "UTC";

const partsFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: REPORT_TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  hourCycle: "h23",
});

export type DayParts = { day: string; hour: number; weekday: number };

/** Day (YYYY-MM-DD), hour (0–23) and weekday (0 = Monday … 6 = Sunday) of `ms` in the reporting zone. */
export function dayParts(ms: number): DayParts {
  const p = Object.fromEntries(partsFmt.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  const day = `${p.year}-${p.month}-${p.day}`;
  return { day, hour: Number(p.hour) % 24, weekday: weekdayOf(day) };
}

export const today = () => dayParts(Date.now()).day;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
export function isDay(value: unknown): value is string {
  if (typeof value !== "string" || !DAY_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** 0 = Monday … 6 = Sunday. */
export function weekdayOf(day: string): number {
  return (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
}

export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;
export const WEEKDAYS_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "21 Dec 2026" from a day string. */
export function formatDay(day: string, withYear = true): string {
  const [y, m, d] = day.split("-");
  return `${Number(d)} ${MONTHS[Number(m) - 1]}${withYear ? ` ${y}` : ""}`;
}

/** "Dec 2026" from a month key (YYYY-MM). */
export function formatMonth(month: string): string {
  const [y, m] = month.split("-");
  return `${MONTHS[Number(m) - 1]} ${y}`;
}

const stampFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: REPORT_TZ,
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const timeFmt = new Intl.DateTimeFormat("en-GB", { timeZone: REPORT_TZ, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });

/** "21 Dec 2026, 14:03" in the reporting zone. */
export const formatStamp = (ms: number) => stampFmt.format(new Date(ms));
/** "14:03:27" in the reporting zone. */
export const formatTime = (ms: number) => timeFmt.format(new Date(ms));

/** "45s", "3m 05s", "2h 03m". */
export function formatDuration(ms: number | null | undefined): string {
  const s = Math.round(Math.max(0, ms ?? 0) / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, "0")}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${String(m % 60).padStart(2, "0")}m`;
}
