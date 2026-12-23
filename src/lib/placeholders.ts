/**
 * To-do markers (the "defer everything" drafting method): instead of stopping to
 * research or write a hard bit, drop a bracketed marker and keep drafting forward,
 * then find them all later in Revise → Todos.
 *
 *   [TODO: …]       — a generic to-do
 *   [RESEARCH: …]   — a fact/detail to look up or verify
 *   [NOTE: …]       — a note/reminder to yourself
 *   [DIALOGUE: …]   — a line/exchange you'll write later
 *   [SCENE: …]      — a whole scene summarised as a one-liner for now
 *
 * …plus any the writer adds under Customize → To-do markers
 * (`settings.listOverrides.markers`, resolved by {@link markerSet}).
 *
 * One syntax family — `[KEYWORD: content]`, with the `: content` optional so a bare
 * `[TODO]` is valid too. Pure module — no CodeMirror or Obsidian imports — so it's
 * unit-testable and shared by the editor scanner (`markdown-syntax.ts`, for
 * highlighting), the Todos sweep view, and the compile strip step.
 *
 * The KEYWORD is the contract: it lives in the writer's prose, so a keyword that
 * stops being recognized leaks its markers into the compiled manuscript. Hence:
 * the shipped five are recognized forever (and keep their names — no renames),
 * a hidden marker is still matched (and stripped) — hiding only takes it out of
 * the insert UI — and a custom marker's keyword never changes after it's
 * created (its label may).
 *
 * Tokens are single-line by design: the content matches any text EXCEPT a closing
 * bracket or newline. This keeps highlighting to a clean single-line mark and
 * per-line protection simple; multi-line skips should use bullet lists.
 */

import { ListOverride, applyOverride } from "./list-override";

export type ShippedMarkerId = "todo" | "research" | "note" | "dialogue" | "scene";

/** A custom marker's list-specific field (see `SPEC_MARKERS`). */
export interface MarkerExtra {
  /** Uppercase keyword typed in prose — immutable once the marker exists. */
  keyword: string;
}

/** The shipped markers, in canonical display order. */
// Labels stay English on purpose: a shipped marker's name must say what it types
// (the keyword lives in prose and is never translated), and it can't be renamed.
export const SHIPPED_MARKERS: readonly { id: ShippedMarkerId; label: string; keyword: string }[] = [
  { id: "todo", label: "TODO", keyword: "TODO" }, // i18n-ignore: marker name = its prose keyword
  { id: "research", label: "Research", keyword: "RESEARCH" }, // i18n-ignore: marker name = its prose keyword
  { id: "note", label: "Note", keyword: "NOTE" }, // i18n-ignore: marker name = its prose keyword
  { id: "dialogue", label: "Dialogue", keyword: "DIALOGUE" }, // i18n-ignore: marker name = its prose keyword
  { id: "scene", label: "Scene", keyword: "SCENE" }, // i18n-ignore: marker name = its prose keyword
];

/** One effective marker: shipped or the writer's own. */
export interface MarkerDef {
  /** Shipped id, or a minted `mk-…` id for a custom marker. */
  id: string;
  /** Uppercase keyword matched (case-insensitively) in prose. */
  keyword: string;
  /** Display name — menus, Todos badges, filter chips. */
  label: string;
  custom: boolean;
  /** Not offered for insertion; still matched, listed, and stripped. */
  hidden: boolean;
}

/** A compiled marker set — build once per override, reuse per keystroke. */
export interface MarkerSet {
  /** Every marker, hidden ones flagged, in effective order. */
  defs: readonly MarkerDef[];
  byId: ReadonlyMap<string, MarkerDef>;
  /** Uppercase keyword → marker. */
  byKeyword: ReadonlyMap<string, MarkerDef>;
  /** Global, case-insensitive matcher for the whole family. */
  re: RegExp;
}

export interface PlaceholderMatch {
  /** Absolute start offset (inclusive). */
  from: number;
  /** Absolute end offset (exclusive). */
  to: number;
  /** The matched marker's id. */
  kind: string;
}

export interface PlaceholderTemplate {
  /** The literal text inserted at the cursor. */
  text: string;
  /** Where the cursor should land, as an offset within `text`. */
  cursor: number;
}

/** A letter, then 1–19 letters, digits or hyphens. Checked on the uppercased form. */
// Any script: a marker is found through the set's case-insensitive `re`, which
// matches a caseless word (待定, 要確認) as well as CHECK. 1.26–1.33.2 required
// capitals here, which made load-time normalization DELETE caseless markers
// stored by 1.22–1.25 (gotcha 22: a stored keyword must never stop matching).
// Never narrow this rule: a stored keyword that fails it is dropped on load.
const KEYWORD_RE = /^\p{L}[\p{L}\p{N}-]{1,19}$/u;

/** The stored form of a keyword: trimmed, uppercased. */
export function normalizeKeyword(raw: string): string {
  return raw.trim().toUpperCase();
}

/** Is `raw` usable as a marker keyword (after {@link normalizeKeyword})? */
export function isValidKeyword(raw: string): boolean {
  return KEYWORD_RE.test(normalizeKeyword(raw));
}

// `-` is literal outside a class and must NOT be escaped: `\-` is a syntax
// error under the `u` flag the matcher uses.
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Compile `defs` into a set. Keywords are deduplicated case-insensitively: the
 * first def to claim one keeps it (callers pass shipped markers first, so a
 * custom marker can never shadow a shipped keyword), and an invalid keyword is
 * dropped — a malformed def can't break matching for the rest.
 */
export function buildMarkerSet(defs: readonly MarkerDef[]): MarkerSet {
  const kept: MarkerDef[] = [];
  const byKeyword = new Map<string, MarkerDef>();
  for (const d of defs) {
    const keyword = normalizeKeyword(d.keyword);
    if (!isValidKeyword(keyword) || byKeyword.has(keyword)) continue;
    const def = { ...d, keyword };
    byKeyword.set(keyword, def);
    kept.push(def);
  }
  const alts = kept.map((d) => escapeRe(d.keyword)).join("|");
  return {
    defs: kept,
    byId: new Map(kept.map((d) => [d.id, d])),
    byKeyword,
    // Case-insensitive on the keyword so `[todo: …]` matches too; `u` so a
    // non-ASCII keyword folds case properly.
    re: new RegExp(`\\[(${alts})(?::[^\\]\\n]*)?\\]`, "giu"),
  };
}

/** The shipped five — the set every caller falls back to. */
export const DEFAULT_MARKERS: MarkerSet = buildMarkerSet(
  SHIPPED_MARKERS.map((m) => ({ ...m, custom: false, hidden: false }))
);

let memo: { override: ListOverride<MarkerExtra>; set: MarkerSet } | null = null;

/**
 * The effective marker set for a stored override (`settings.listOverrides.markers`).
 * Shipped keywords always come from {@link SHIPPED_MARKERS} — an `extras.keyword`
 * on a shipped id is ignored — and a custom whose keyword collides is dropped.
 * Memoized on the override's identity: the scanner asks on every keystroke, and
 * a saved override is a new object.
 */
export function markerSet(override: ListOverride<MarkerExtra> | undefined): MarkerSet {
  if (!override) return DEFAULT_MARKERS;
  if (memo?.override === override) return memo.set;
  const shippedKeyword = new Map<string, string>(SHIPPED_MARKERS.map((m) => [m.id, m.keyword]));
  const effective = applyOverride<MarkerExtra>(SHIPPED_MARKERS, override);
  // Shipped first so their keywords are claimed before any custom's (the
  // effective ORDER may put a custom earlier; the output keeps that order).
  const ordered = [
    ...effective.filter((it) => !it.custom),
    ...effective.filter((it) => it.custom),
  ].map(
    (it): MarkerDef => ({
      id: it.id,
      keyword: it.custom ? it.extra.keyword : shippedKeyword.get(it.id) ?? "",
      // Shipped markers keep their shipped name (no renames — SPEC_MARKERS):
      // a stray stored label must never make a button lie about what it types.
      label: it.custom ? it.label : it.shippedLabel ?? it.label,
      custom: it.custom,
      hidden: it.hidden,
    })
  );
  const compiled = buildMarkerSet(ordered);
  const rank = new Map(effective.map((it, i) => [it.id, i]));
  const defs = [...compiled.defs].sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
  const set: MarkerSet = { ...compiled, defs };
  memo = { override, set };
  return set;
}

/** The markers offered for insertion (menus, picker, shortcuts): visible only. */
export function insertableMarkers(set: MarkerSet): MarkerDef[] {
  return set.defs.filter((d) => !d.hidden);
}

/** Insertion template; the cursor lands inside the colon form, ready to type. */
export function markerTemplate(def: Pick<MarkerDef, "keyword">): PlaceholderTemplate {
  return { text: `[${def.keyword}: ]`, cursor: def.keyword.length + 3 };
}

/** CSS class for a marker's styled span in the editor. */
export function markerClass(def: Pick<MarkerDef, "id" | "custom"> | undefined): string {
  return !def || def.custom ? "cm-ph-custom" : `cm-ph-${def.id}`;
}

/** Display label for a marker id (an id the set no longer knows falls back to itself). */
export function markerLabel(set: MarkerSet, id: string): string {
  return set.byId.get(id)?.label ?? id;
}

/**
 * Remove every to-do marker from `text` — the compile-step / pre-export cleanup
 * so drafting placeholders never ship in the manuscript. Hidden markers are
 * stripped too. Markers are single-line by construction, so this can't swallow
 * real prose across a paragraph break; leftover blank lines are tidied by the
 * `trim-blank-lines` manuscript step.
 */
export function stripPlaceholders(text: string, set: MarkerSet = DEFAULT_MARKERS): string {
  return text.replace(set.re, "");
}

/** Find every to-do marker in `text`, sorted by start offset. */
export function scanPlaceholders(text: string, set: MarkerSet = DEFAULT_MARKERS): PlaceholderMatch[] {
  const out: PlaceholderMatch[] = [];
  const re = set.re;
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const def = set.byKeyword.get(m[1].toUpperCase());
    if (!def) continue;
    out.push({ from: m.index, to: m.index + m[0].length, kind: def.id });
  }
  return out.sort((a, b) => a.from - b.from);
}

/** An uppercase colon-form token like `[CHEKC: …]` — what a marker looks like. */
// Capital or caseless letters (`[CHECK: …]`, `[待定: …]`), never lower-case Latin,
// so `[sic: …]` in prose isn't flagged.
const MARKER_SHAPE_RE = /\[([\p{Lu}\p{Lo}][\p{Lu}\p{Lo}\p{N}-]{1,19}):[^\]\n]*\]/gu;

/**
 * Tokens shaped like a marker whose keyword `set` doesn't know — a removed
 * custom marker, a typo, or a device whose settings didn't sync. Compile would
 * leave these in the manuscript, so preflight warns. Colon form only: a bare
 * `[REDACTED]` is ordinary prose far more often than a marker.
 */
export function findUnknownMarkers(text: string, set: MarkerSet = DEFAULT_MARKERS): string[] {
  const out: string[] = [];
  MARKER_SHAPE_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = MARKER_SHAPE_RE.exec(text)) !== null) {
    if (!set.byKeyword.has(m[1].toUpperCase())) out.push(m[1]);
  }
  return out;
}

export interface GapHit extends PlaceholderMatch {
  /** 1-based line number of the token. */
  line: number;
  /** The token's line, trimmed (and truncated if long), for list display. */
  excerpt: string;
  /** The marker itself, exactly as typed (`[TODO: check the tides]`). */
  token: string;
}

const EXCERPT_MAX = 120;

/**
 * Locate every placeholder with its line number and a trimmed line excerpt — the
 * data the "find all gaps" view lists. Single pass: `scanPlaceholders` returns
 * matches in ascending order, so we walk the text once tracking line position.
 */
export function findGaps(text: string, set: MarkerSet = DEFAULT_MARKERS): GapHit[] {
  const matches = scanPlaceholders(text, set);
  const hits: GapHit[] = [];
  let idx = 0;
  let line = 1;
  let lineStart = 0;
  for (const m of matches) {
    while (idx < m.from) {
      if (text[idx] === "\n") {
        line++;
        lineStart = idx + 1;
      }
      idx++;
    }
    let lineEnd = text.indexOf("\n", m.from);
    if (lineEnd === -1) lineEnd = text.length;
    const raw = text.slice(lineStart, lineEnd).trim();
    const excerpt = raw.length > EXCERPT_MAX ? `${raw.slice(0, EXCERPT_MAX - 1)}…` : raw;
    hits.push({ ...m, line, excerpt, token: text.slice(m.from, m.to) });
  }
  return hits;
}

/** A resolved marker's note for the revision log: the marker without its
 *  brackets (`[TODO: check the tides]` → `TODO: check the tides`). */
export function markerNote(token: string): string {
  return token.replace(/^\[/, "").replace(/\]$/, "").trim();
}

const isBlank = (c: string | undefined): boolean => c === " " || c === "\t";
/** Punctuation a marker can sit right before ("word [TODO: x]." → "word."). */
const CLOSING_PUNCT = /^[.,;:!?)\]}»”’…]/;

/**
 * Take one marker out of `body` ("\n"-separated, frontmatter already split
 * off), tidying the space it leaves (#83). Inside a line one of the spaces
 * around it goes too; a marker alone on its line takes the line with it, and
 * a paragraph break stays one blank line. The marker is looked for at `from`
 * first, then as the only copy of `token` in the text (an edit above it since
 * the scan shifts offsets). Null when it's gone or there are several copies to
 * choose from: then nothing may be written. Pure.
 */
export function removeMarker(body: string, from: number, token: string): string | null {
  let at = token && body.startsWith(token, from) ? from : -1;
  if (at < 0) {
    const first = token ? body.indexOf(token) : -1;
    if (first < 0 || body.indexOf(token, first + 1) >= 0) return null;
    at = first;
  }
  const end = at + token.length;
  const lineStart = body.lastIndexOf("\n", at - 1) + 1;
  const nl = body.indexOf("\n", end);
  const lineEnd = nl < 0 ? body.length : nl;

  if (!body.slice(lineStart, at).trim() && !body.slice(end, lineEnd).trim()) {
    // Alone on its line: the line goes, with its line break.
    const cutTo = nl < 0 ? body.length : nl + 1;
    return tidySeam(body.slice(0, lineStart) + body.slice(cutTo), lineStart);
  }

  let s = at;
  let e = end;
  if (isBlank(body[e]) && (s === lineStart || isBlank(body[s - 1]))) e++;
  else if (s > lineStart && isBlank(body[s - 1]) && (e === lineEnd || CLOSING_PUNCT.test(body.slice(e)))) s--;
  return body.slice(0, s) + body.slice(e);
}

/** Where a removed line joined two others: a paragraph break stays one blank
 *  line, and no blank line is left at the start or end of the text. */
function tidySeam(text: string, at: number): string {
  let a = at;
  while (a > 0 && text[a - 1] === "\n") a--;
  let b = at;
  while (b < text.length && text[b] === "\n") b++;
  const run = b - a;
  const keep = a === 0 ? 0 : b === text.length ? Math.min(run, 1) : Math.min(run, 2);
  return text.slice(0, a) + "\n".repeat(keep) + text.slice(b);
}
