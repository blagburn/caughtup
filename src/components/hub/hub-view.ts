import type { EditionView } from "@/lib/edition-view";

export const MORNING_TIME = "6:30 AM CT";
export const EVENING_TIME = "6:30 PM CT";
const MORNING_MINUTES = 6 * 60 + 30;
const EVENING_MINUTES = 18 * 60 + 30;

const centralDateLong = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Chicago",
  weekday: "long",
  month: "long",
  day: "numeric",
  year: "numeric",
});

const centralClock = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Chicago",
  hour: "numeric",
  minute: "numeric",
  hourCycle: "h23",
});

/** A masthead view with no edition content, for the archive and settings pages. */
export function hubMastheadView(parts: Partial<EditionView> = {}): EditionView {
  return {
    dateLong: parts.dateLong ?? null,
    dateShort: null,
    slotLabel: null,
    nextEditionTime: parts.nextEditionTime ?? null,
    front: null,
    sections: [],
  };
}

/**
 * The settings masthead: today's Central date on the left and the next
 * scheduled edition time on the right, like the archive.
 */
export function settingsMastheadView(now: Date): EditionView {
  const parts = centralClock.formatToParts(now);
  const hour = Number(parts.find((part) => part.type === "hour")?.value ?? 0);
  const minute = Number(parts.find((part) => part.type === "minute")?.value ?? 0);
  const minutes = hour * 60 + minute;
  const next = minutes >= MORNING_MINUTES && minutes < EVENING_MINUTES ? EVENING_TIME : MORNING_TIME;
  return hubMastheadView({
    dateLong: centralDateLong.format(now).replace(/[\u202f\u00a0]/g, " "),
    nextEditionTime: next,
  });
}
