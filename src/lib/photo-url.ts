/*
 * The one check for an edition photo URL, shared by publish validation and
 * the read path that renders it. Fails closed on anything it cannot parse.
 */

const PHOTO_URL_PREFIX = "https://pbs.twimg.com/";
const PHOTO_URL_SHAPE = /^https:\/\/pbs\.twimg\.com\/[A-Za-z0-9_\-./%?=&]+$/;
const MAX_PHOTO_URL_LENGTH = 500;
const DOT_SEGMENTS: ReadonlySet<string> = new Set([".", ".."]);

/**
 * Splits the RAW path at the first ? or # (so an encoded %3F cannot end the
 * path early), then rejects any segment that is `.` or `..` raw or once
 * percent-decoded (an encoded %2F inside a segment splits it too). A segment
 * that fails to decode counts as a dot segment.
 */
function hasDotSegment(value: string): boolean {
  const pathAndQuery = value.slice(PHOTO_URL_PREFIX.length - 1);
  const path = pathAndQuery.split(/[?#]/, 1)[0] ?? "";
  return path.split("/").some((segment) => {
    if (DOT_SEGMENTS.has(segment)) return true;
    try {
      return decodeURIComponent(segment)
        .split("/")
        .some((part) => DOT_SEGMENTS.has(part));
    } catch {
      return true;
    }
  });
}

/**
 * Max 500 chars, exact host pbs.twimg.com over https, no userinfo or port,
 * no backslash (raw or decoded), no `.` / `..` path segments (raw or
 * decoded), and invalid percent-encoding fails closed.
 */
export function isAllowedPhotoUrl(value: string): boolean {
  if (value.length > MAX_PHOTO_URL_LENGTH) return false;
  if (!PHOTO_URL_SHAPE.test(value)) return false;

  let decoded: string;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    return false;
  }
  for (const form of [value, decoded]) {
    if (form.includes("\\")) return false;
  }
  if (hasDotSegment(value)) return false;

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (
    url.protocol === "https:" &&
    url.hostname === "pbs.twimg.com" &&
    url.username === "" &&
    url.password === "" &&
    url.port === ""
  );
}
