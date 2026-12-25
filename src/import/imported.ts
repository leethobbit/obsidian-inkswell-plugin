/**
 * `inkswell.imported` (SCHEMA.md §C): the mark an import leaves on the index
 * note it creates. Written once, in the index's single create; read by Remove
 * this import (offered only when it's there) and by Home. It stores no paths:
 * a stored path goes stale (gotcha 14). Pure, Obsidian-free.
 */

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

export interface ImportedInfo {
  /** The reader that produced the book. */
  from: "docx" | "md";
  /** The source file's name (never a path). */
  source: string;
  /** When the run started, same form as `at`. A file older than this was never the import's. */
  started: string;
  /**
   * When the import was committed: local time `YYYY-MM-DDTHH:mm` followed by
   * the UTC offset (`+01:00`), so a later comparison with file times holds on
   * a device in another time zone. Readers accept it without the offset
   * (local time).
   */
  at: string;
}

/** Slack for "modified after the import" (D10): sync can bump mtimes, so this errs toward keeping. */
export const EDIT_SLACK_MS = 2 * 60 * 1000;

const pad = (n: number): string => String(n).padStart(2, "0");

/** `date` as `YYYY-MM-DDTHH:mm±HH:mm` in the device's local time. */
export function formatImportedAt(date: Date): string {
  const offset = -date.getTimezoneOffset();
  const sign = offset < 0 ? "-" : "+";
  const abs = Math.abs(offset);
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}` +
    `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  );
}

const AT_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(Z|[+-]\d{2}:?\d{2})?$/;

/** Epoch milliseconds of an `imported.at` value, or null when it doesn't parse. */
export function parseImportedAt(at: string): number | null {
  const m = AT_RE.exec(at.trim());
  if (!m) return null;
  const [y, mo, d, h, mi, s] = [1, 2, 3, 4, 5, 6].map((i) => Number(m[i] ?? 0));
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
  const zone = m[7];
  if (!zone) return new Date(y, mo - 1, d, h, mi, s).getTime();
  const utc = Date.UTC(y, mo - 1, d, h, mi, s);
  if (zone === "Z") return utc;
  const digits = zone.replace(":", "");
  const minutes = Number(digits.slice(1, 3)) * 60 + Number(digits.slice(3, 5));
  return utc - (zone.startsWith("-") ? -minutes : minutes) * 60 * 1000;
}

/** The `inkswell.imported` value, or null when absent or unusable (no Remove offered). */
export function parseImported(raw: unknown): ImportedInfo | null {
  const rec = asRecord(raw);
  const from = rec["from"];
  const source = rec["source"];
  const started = rec["started"];
  const at = rec["at"];
  if (from !== "docx" && from !== "md") return null;
  if (typeof started !== "string" || parseImportedAt(started) === null) return null;
  if (typeof at !== "string" || parseImportedAt(at) === null) return null;
  return { from, source: typeof source === "string" ? source : "", started, at };
}
