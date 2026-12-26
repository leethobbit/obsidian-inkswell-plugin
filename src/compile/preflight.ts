/**
 * Pre-export manuscript checks (pure — no Obsidian, unit-testable). Scans scene
 * prose for the things that cause cleanup in a publishing tool (Vellum, Atticus,
 * Word→KDP): hard formatting, raw layout, inconsistent scene breaks, empties.
 * It lints the PROSE that actually ships — frontmatter and `%%` comments are
 * stripped first, exactly as the compile does, so they never false-flag.
 */

import { t } from "../i18n";
import { htmlTagRe } from "../lib/html-tags";
import { DEFAULT_MARKERS, MarkerSet, findUnknownMarkers, scanPlaceholders, stripPlaceholders } from "../lib/placeholders";
import { stripFrontmatter } from "../lib/frontmatter";
import { countLines, isLinePerParagraph, paragraphsRunTogether } from "./line-paragraphs";
import { LINE_PARAGRAPHS_STEP, isImageEmbedTarget } from "./steps";

const OBSIDIAN_COMMENT_RE = /%%[\s\S]*?%%/g;
// Embeds whose target is NOT an image: note/heading/PDF transclusions. The
// `flatten-links` step drops these outright (it can't inline another note), so
// the author must be told before the content silently vanishes from the export.
const EMBED_TARGET_RE = /!\[\[([^\]|#]*)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g;

function countNoteEmbeds(text: string): number {
  let n = 0;
  for (const m of text.matchAll(EMBED_TARGET_RE)) {
    if (!isImageEmbedTarget(m[1])) n++;
  }
  return n;
}

export interface SceneText {
  title: string;
  /** Raw scene file contents (frontmatter + comments still present). */
  text: string;
}

export interface PreflightFinding {
  rule: string;
  /** Human-facing description of the issue + why it matters. */
  label: string;
  /** Total occurrences across all scenes. */
  count: number;
  /** Titles of affected scenes. */
  scenes: string[];
  /** Optional extra context (e.g. the distinct scene-break styles found). */
  detail?: string;
  /** A scene step that fixes it, which the panel offers to turn on. */
  fixStep?: string;
}

/** Strip frontmatter + comments to get the prose that will be compiled. */
function prose(raw: string): string {
  return stripFrontmatter(raw).replace(OBSIDIAN_COMMENT_RE, "");
}

/** Canonicalize a scene-break glyph line to a style label, or null if not one. */
function breakStyle(line: string): string | null {
  const t = line.trim();
  if (/^\*[\s*]*\*$/.test(t) && t.replace(/\s/g, "").length >= 3) return "* * *";
  if (/^-{3,}$/.test(t)) return "---";
  if (/^_{3,}$/.test(t)) return "___";
  if (/^~{3,}$/.test(t)) return "~~~";
  if (/^#$/.test(t)) return "#";
  if (/^<hr\s*\/?>$/i.test(t)) return "<hr>";
  return null;
}

// The same allowlist the editor and the html-align step understand. Safe as a
// module-level /g instance: `String.match` resets lastIndex on every call.
const RAW_HTML_RE = htmlTagRe();
const PAGEBREAK_RE = /\f|<!--\s*page\s*break\s*-->|\\newpage|\\pagebreak/gi;
const DOUBLE_SPACE_RE = /\S {2,}/g; // a non-space then 2+ spaces (e.g. double space after a period)

/** Prose without its to-do markers: a marker on a line of its own isn't a paragraph. */
const lineCounts = (raw: string, markers: MarkerSet) => countLines(stripPlaceholders(prose(raw), markers));

/** Fewer than this across the book is a verse or a letter, not how the writer types paragraphs. */
const RUN_TOGETHER_MIN = 10;

/**
 * Paragraphs a Word, PDF or EPUB compile runs together because the book's
 * scenes are typed with one Enter between them (#104), or 0 when that isn't how
 * they're typed. Counts only the scenes written that way, so a poem or a letter
 * in an ordinary book doesn't bring the notice up on every compile; the
 * pre-export check still lists those.
 */
export function paragraphsLostToJoining(texts: readonly string[], markers: MarkerSet = DEFAULT_MARKERS): number {
  let total = 0;
  for (const text of texts) {
    const counts = lineCounts(text, markers);
    if (isLinePerParagraph(counts)) total += paragraphsRunTogether(counts);
  }
  return total >= RUN_TOGETHER_MIN ? total : 0;
}

/**
 * Run all checks. Returns one finding per triggered rule (empty = clean).
 * `steps` = the ids of the scene steps the compile runs: a problem one of them
 * already takes care of isn't reported.
 */
export function preflight(
  scenes: SceneText[],
  markers: MarkerSet = DEFAULT_MARKERS,
  steps: readonly string[] = []
): PreflightFinding[] {
  const tabs = new Map<string, number>();
  const doubleSpace = new Map<string, number>();
  const html = new Map<string, number>();
  const pagebreak = new Map<string, number>();
  const todos = new Map<string, number>();
  const unknownMarkers = new Map<string, number>();
  const unknownKeywords = new Set<string>();
  const embeds = new Map<string, number>();
  const joined = new Map<string, number>();
  const empty: string[] = [];
  const styles = new Set<string>();

  const count = (re: RegExp, text: string) => (text.match(re) || []).length;

  for (const s of scenes) {
    const text = prose(s.text);
    if (!text.trim()) {
      empty.push(s.title);
      continue;
    }
    let n: number;
    if ((n = count(/\t/g, text))) tabs.set(s.title, n);
    if ((n = count(DOUBLE_SPACE_RE, text))) doubleSpace.set(s.title, n);
    if ((n = count(RAW_HTML_RE, text))) html.set(s.title, n);
    if ((n = count(PAGEBREAK_RE, text))) pagebreak.set(s.title, n);
    if ((n = scanPlaceholders(text, markers).length)) todos.set(s.title, n);
    const unknown = findUnknownMarkers(text, markers);
    if (unknown.length) {
      unknownMarkers.set(s.title, unknown.length);
      for (const k of unknown) unknownKeywords.add(k);
    }
    if ((n = countNoteEmbeds(text))) embeds.set(s.title, n);
    if (!steps.includes(LINE_PARAGRAPHS_STEP) && (n = paragraphsRunTogether(lineCounts(s.text, markers)))) {
      joined.set(s.title, n);
    }
    for (const line of text.split("\n")) {
      const style = breakStyle(line);
      if (style) styles.add(style);
    }
  }

  const findings: PreflightFinding[] = [];
  const fromMap = (rule: string, label: string, m: Map<string, number>) => {
    if (m.size === 0) return;
    let total = 0;
    for (const v of m.values()) total += v;
    findings.push({ rule, label, count: total, scenes: [...m.keys()] });
  };

  // Labels are UI (shown in the Compile panel only, never written to a note).
  // Marker syntax and step ids are placeholders: they stay verbatim in every language.
  fromMap("joined-lines", t("compile.preflight.rule.joinedLines"), joined);
  const joinedFinding = findings.find((f) => f.rule === "joined-lines");
  if (joinedFinding) joinedFinding.fixStep = LINE_PARAGRAPHS_STEP;
  fromMap("tabs", t("compile.preflight.rule.tabs"), tabs);
  fromMap("double-space", t("compile.preflight.rule.doubleSpace"), doubleSpace);
  fromMap("html", t("compile.preflight.rule.html"), html);
  fromMap("page-break", t("compile.preflight.rule.pageBreak"), pagebreak);
  fromMap(
    "todos",
    t("compile.preflight.rule.todos", { todo: "[TODO]", note: "[NOTE]", step: "remove-todos" }),
    todos
  );
  fromMap("unknown-markers", t("compile.preflight.rule.unknownMarkers"), unknownMarkers);
  const unknownFinding = findings.find((f) => f.rule === "unknown-markers");
  if (unknownFinding) unknownFinding.detail = [...unknownKeywords].map((k) => `[${k}: …]`).join("  ·  ");
  fromMap("embeds", t("compile.preflight.rule.embeds", { step: "flatten-links" }), embeds);

  if (empty.length > 0) {
    findings.push({
      rule: "empty",
      label: t("compile.preflight.rule.empty"),
      count: empty.length,
      scenes: empty,
    });
  }

  if (styles.size > 1) {
    findings.push({
      rule: "scene-break",
      label: t("compile.preflight.rule.sceneBreak"),
      count: styles.size,
      scenes: [],
      detail: [...styles].join("  ·  "),
    });
  }

  return findings;
}
