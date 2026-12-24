/*
 * Date and time labels for the hub pages. Edition dates are Chicago calendar
 * dates; timestamps are shown in Central time.
 */

const TIME_ZONE = "America/Chicago";
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

const shortDate = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  weekday: "short",
  month: "short",
  day: "numeric",
});

const longDate = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  weekday: "long",
  month: "long",
  day: "numeric",
});

const monthYear = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  month: "long",
  year: "numeric",
});

const centralTime = new Intl.DateTimeFormat("en-US", {
  timeZone: TIME_ZONE,
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

function plainSpaces(value: string): string {
  return value.replace(/[  ]/g, " ");
}

function calendarDate(date: string): Date | null {
  const match = DATE_ONLY.exec(date);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (year < 1000 || year > 9999) return null;
  const parsed = new Date(Date.UTC(year, month - 1, day, 12));
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) {
    return null;
  }
  return parsed;
}

/** True only for a real calendar date "YYYY-MM-DD" with a year from 1000 to 9999. */
export function isCalendarDate(date: unknown): date is string {
  return typeof date === "string" && calendarDate(date) !== null;
}

/** "2026-11-27" -> "Fri, Nov 27" */
export function formatShortDate(date: string): string {
  const parsed = calendarDate(date);
  return parsed ? plainSpaces(shortDate.format(parsed)) : date;
}

/** "2026-11-27" -> "Friday, November 27" */
export function formatLongDate(date: string): string {
  const parsed = calendarDate(date);
  return parsed ? plainSpaces(longDate.format(parsed)) : date;
}

/** "2026-11" -> "November 2026" */
export function formatMonth(month: string): string {
  const parsed = calendarDate(`${month}-01`);
  return parsed ? plainSpaces(monthYear.format(parsed)) : month;
}

/** An ISO timestamp -> "9:45 AM CT", or null when it does not parse. */
export function formatCentralTime(value: unknown): string | null {
  if (typeof value !== "string" || value.trim().length === 0) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return `${plainSpaces(centralTime.format(parsed))} CT`;
}

export function slotLabel(slot: string): "Morning" | "Midday" | "Evening" {
  if (slot === "morning") return "Morning";
  if (slot === "midday") return "Midday";
  return "Evening";
}
