/*
 * A/B style assignment (spec A.7): a pure function of the edition date, so
 * the morning and evening editions of one date always share a style and
 * consecutive dates alternate.
 */

export type EditionStyle = "A" | "B";

const MS_PER_DAY = 86_400_000;

export function assignEditionStyle(date: string): EditionStyle {
  const [y, m, d] = date.split("-").map(Number);
  const dayNumber = Date.UTC(y!, m! - 1, d!) / MS_PER_DAY;
  return dayNumber % 2 === 0 ? "A" : "B";
}
