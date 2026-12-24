/**
 * What the import dialog tells the writer about text that doesn't simply
 * become prose (plan §8.2 "The report", §7 D7/D9), PURE. Lines are message
 * keys + values; the modal words them with `t`/`tp`.
 *
 * - `previewReport`: before anything is written, from the source and the plan.
 * - `finalReport`: after the run, from its result and the Import notes it wrote.
 */
import type { MessageKey, PluralBase } from "../i18n";
import { DEFAULT_MARKERS, type MarkerSet, scanPlaceholders } from "../lib/placeholders";
import type { ImportRefusal, ImportResult } from "./import-io";
import { isBreakPara } from "./split";
import type { ImportNotesParts } from "./to-markdown";
import type { ImportPlan, ImportRun, ReadResult, SourcePara } from "./types";

export type ReportTone = "info" | "warn";

export type ReportLine =
  | { key: MessageKey; vars?: Record<string, string | number>; tone: ReportTone }
  | { plural: PluralBase; count: number; vars?: Record<string, string | number>; tone: ReportTone };

const line = (key: MessageKey, vars?: Record<string, string | number>, tone: ReportTone = "info"): ReportLine =>
  vars ? { key, vars, tone } : { key, tone };
const plural = (base: PluralBase, count: number, vars?: Record<string, string | number>, tone: ReportTone = "info"): ReportLine =>
  vars ? { plural: base, count, vars, tone } : { plural: base, count, tone };

function runsOf(p: SourcePara): ImportRun[] {
  return p.kind === "table" ? (p.rows ?? []).flat(2) : p.runs;
}

/**
 * Images the run will copy: every image a paragraph shows, except in scene
 * breaks (a reused ornament is written as `* * *`, not copied).
 */
export function imagesToCopy(read: ReadResult): number {
  const keys = new Set<string>();
  for (const p of read.paras) {
    if (isBreakPara(p)) continue;
    for (const r of runsOf(p)) if ("image" in r && read.images.has(r.image)) keys.add(r.image);
  }
  return keys.size;
}

const MARKER_CACHE = new WeakMap<ReadResult, { set: MarkerSet; count: number }>();

/**
 * Bracketed text the vault's to-do markers match (`[TODO]`, `[NOTE: …]`, a
 * writer's own keywords): compile leaves it out (gotcha 22), so the preview
 * counts it (plan §7 D9). Comments made into `[NOTE: …]` aren't counted here.
 */
export function markersInSource(read: ReadResult, set: MarkerSet = DEFAULT_MARKERS): number {
  const hit = MARKER_CACHE.get(read);
  if (hit && hit.set === set) return hit.count;
  let count = 0;
  for (const p of read.paras) {
    let text = "";
    for (const r of runsOf(p)) if ("text" in r) text += r.text;
    if (text.includes("[")) count += scanPlaceholders(text, set).length;
  }
  MARKER_CACHE.set(read, { set, count });
  return count;
}

/** The lines shared by both reports: what the source held that isn't prose. */
function omissionLines(read: ReadResult): ReportLine[] {
  const o = read.omissions;
  const out: ReportLine[] = [];
  if (o.acceptedInsertions > 0) out.push(plural("import.report.insertions", o.acceptedInsertions));
  if (o.deletedWords > 0) out.push(plural("import.report.deletedWords", o.deletedWords));
  if (o.headerFooterWords > 0) out.push(plural("import.report.headerFooter", o.headerFooterWords));
  if (o.hiddenWords > 0) out.push(plural("import.report.hidden", o.hiddenWords));
  if (o.unsupportedImages.length > 0) {
    out.push(plural("import.report.unsupportedImages", o.unsupportedImages.length, { names: o.unsupportedImages.join(", ") }));
  }
  return out;
}

function commentLine(read: ReadResult, plan: ImportPlan): ReportLine {
  return plan.rules.comments === "notes"
    ? plural("import.report.commentsNotes", read.comments.size)
    : plural("import.report.commentsOmitted", read.comments.size);
}

/** Tracked changes are imported as if accepted: worth a warning before the run (plan §8.2). */
export function hasTrackedChanges(read: ReadResult): boolean {
  return read.omissions.acceptedInsertions > 0 || read.omissions.deletedWords > 0;
}

/**
 * The preview's "Not imported as prose" list: skipped sections, comments,
 * tracked changes, header/footer and hidden text, images, empty scenes and
 * to-do markers. Empty when everything becomes prose.
 */
export function previewReport(read: ReadResult, plan: ImportPlan, markers: MarkerSet = DEFAULT_MARKERS): ReportLine[] {
  const out: ReportLine[] = [];
  const skipped = plan.segments.filter((s) => s.action === "skip");
  if (skipped.length) {
    out.push(plural("import.report.skipped", skipped.length, { titles: skipped.map((s) => s.title).join(", ") }));
  }
  if (read.comments.size > 0) out.push(commentLine(read, plan));
  out.push(...omissionLines(read));
  const images = imagesToCopy(read);
  if (images > 0) out.push(plural("import.report.images", images));
  if (plan.droppedEmptyScenes > 0) out.push(plural("import.report.emptyScenes", plan.droppedEmptyScenes));
  const markers_ = markersInSource(read, markers);
  if (markers_ > 0) out.push(plural("import.report.markers", markers_));
  return out;
}

/** Where a refused run stopped, in the writer's terms. */
export const REFUSAL_KEYS: Record<ImportRefusal, MessageKey> = {
  "no-title": "import.refused.noTitle",
  "nothing-to-import": "import.refused.nothing",
  "title-taken": "import.refused.titleTaken",
  "index-name-taken": "import.refused.indexNameTaken",
  "path-exists": "import.refused.pathExists",
  "plan-clash": "import.refused.planClash",
};

/** A refusal as a report line; `paths` (what's in the way) fills `{path}`. */
export function refusalLine(code: ImportRefusal, paths: readonly string[]): ReportLine {
  return line(REFUSAL_KEYS[code], { path: paths[0] ?? "" }, "warn");
}

/**
 * After the run. Created: what went where (images, Import notes' sections,
 * prose no scene took, the counted omissions). Cancelled or failed: what was
 * cleaned up, and anything that couldn't be.
 */
export function finalReport(
  result: ImportResult,
  read: ReadResult,
  plan: ImportPlan,
  parts: ImportNotesParts | null
): ReportLine[] {
  const out: ReportLine[] = [];
  if (result.kind === "created") {
    if (result.images > 0) out.push(plural("import.done.images", result.images));
    const sections = parts?.sections ?? [];
    const skipped = sections.filter((s) => s.kind === "skipped").length;
    const onHeadings = sections.filter((s) => s.kind === "on-heading").length;
    if (skipped > 0) out.push(plural("import.done.skipped", skipped));
    if (onHeadings > 0) out.push(plural("import.done.onHeadings", onHeadings));
    if (sections.some((s) => s.kind === "unplaced")) out.push(line("import.done.unplaced", undefined, "warn"));
    if (read.comments.size > 0) out.push(commentLine(read, plan));
    out.push(...omissionLines(read));
    return out;
  }
  if (result.kind === "refused") return [refusalLine(result.code, result.paths)];
  if (result.kind === "failed") {
    const message = result.error instanceof Error ? result.error.message : String(result.error);
    out.push(line("import.done.failed", { message }, "warn"));
  }
  if (result.trashed.length > 0) out.push(plural("import.done.trashed", result.trashed.length));
  if (result.left.length > 0) {
    out.push(plural("import.done.left", result.left.length, { paths: result.left.join(", ") }, "warn"));
  }
  return out;
}
