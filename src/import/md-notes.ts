/**
 * Footnotes in a Markdown source: which definition each `[^label]` means, and
 * which definitions leave the prose. PURE.
 *
 * A manuscript usually keeps its definitions together (at the end of the file,
 * or of each chapter), while the splitter hands the references out to many
 * notes. So a definition that something refers to is taken out of the
 * paragraphs and kept in `ReadResult.notes`; the renderer writes it, verbatim,
 * into every note that uses it. A definition nothing refers to stays an
 * ordinary paragraph where it was, so no text can go missing.
 *
 * `md-read.ts` finds the definitions and the references; this file pairs them.
 */
import type { ImportRun, ReadResult, SourcePara } from "./types";

/** A definition as the reader found it. */
export interface NoteDef {
  /** As written between `[^` and `]`. */
  label: string;
  /** [start, end) of its lines in the source. */
  src: [number, number];
  /** Its text, one entry per paragraph, without the `[^label]:`. */
  runs: ImportRun[][];
  /** Its paragraph's index in the reader's list (every definition is read as one paragraph first). */
  para: number;
}

/** Labels compare like CommonMark's: case and runs of whitespace don't matter. */
export const noteLabel = (label: string) => label.trim().replace(/\s+/g, " ").toLowerCase();

const NOTE_REF_RE = /\[\^([^\]\n]+)\]/g;

/**
 * Split `[^label]` out of text runs as `{ note: <normalized label> }`, for
 * labels that have a definition. Any other `[^…]`, and anything in code, is text.
 */
export function splitNoteRefs(runs: ImportRun[], labels: ReadonlySet<string>): ImportRun[] {
  if (!labels.size) return runs;
  const out: ImportRun[] = [];
  for (const r of runs) {
    if (!("text" in r) || r.code || !r.text.includes("[^")) {
      out.push(r);
      continue;
    }
    let at = 0;
    NOTE_REF_RE.lastIndex = 0;
    for (let m = NOTE_REF_RE.exec(r.text); m; m = NOTE_REF_RE.exec(r.text)) {
      const label = noteLabel(m[1]);
      if (!labels.has(label)) continue;
      if (m.index > at) out.push({ ...r, text: r.text.slice(at, m.index) });
      out.push({ note: label });
      at = m.index + m[0].length;
    }
    if (at < r.text.length) out.push(at ? { ...r, text: r.text.slice(at) } : r);
  }
  return out;
}

const keyOf = (d: NoteDef) => `note@${d.src[0]}`;

const paraRuns = (p: SourcePara): ImportRun[] => (p.kind === "table" ? (p.rows ?? []).flat(2) : p.runs);

/**
 * Pair every reference (`splitNoteRefs`' labels) with its definition, and take
 * the definitions in use out of `paras`.
 *
 * Labels repeat when a manuscript was put together from one file per chapter,
 * each numbering its notes from 1. A reference then means the definition under
 * the same heading if there is one, else the next one after it, else the last
 * one before it.
 */
export function settleNotes(
  paras: SourcePara[],
  defs: NoteDef[],
): { paras: SourcePara[]; notes: ReadResult["notes"]; noteSource: NonNullable<ReadResult["noteSource"]> } {
  const notes: ReadResult["notes"] = new Map();
  const noteSource: NonNullable<ReadResult["noteSource"]> = new Map();
  if (!defs.length) return { paras, notes, noteSource };

  const byLabel = new Map<string, NoteDef[]>();
  const byKey = new Map<string, NoteDef>();
  const defAt = new Map<number, NoteDef>();
  for (const d of defs) {
    const label = noteLabel(d.label);
    const same = byLabel.get(label);
    if (same) same.push(d);
    else byLabel.set(label, [d]);
    byKey.set(keyOf(d), d);
    defAt.set(d.para, d);
  }
  // Which heading each paragraph sits under.
  let headings = 0;
  const section = paras.map((p) => (p.level ? ++headings : headings));

  const nearest = (list: NoteDef[], from: number) => list.find((d) => d.para > from) ?? list[list.length - 1];
  const resolve = (label: string, from: number): ImportRun => {
    const all = (byLabel.get(label) ?? []).filter((d) => d.para !== from);
    if (!all.length) return { text: `[^${label}]` };
    const here = all.length > 1 ? all.filter((d) => section[d.para] === section[from]) : [];
    return { note: keyOf(nearest(here.length ? here : all, from)) };
  };
  const mapNotes = (change: (note: string, para: number) => ImportRun) => {
    const all = (runs: ImportRun[], i: number) => runs.map((r) => ("note" in r ? change(r.note, i) : r));
    paras.forEach((p, i) => {
      p.runs = all(p.runs, i);
      if (p.rows) p.rows = p.rows.map((row) => row.map((cell) => all(cell, i)));
    });
    for (const d of defs) d.runs = d.runs.map((runs) => all(runs, d.para));
  };
  mapNotes(resolve);

  // In use: referred to by the prose, or by a definition that is in use or
  // that stays in the prose itself.
  const used = new Set<string>();
  const stays = new Set<string>();
  const use = (runs: ImportRun[]) => {
    const todo = [...runs];
    for (let r = todo.pop(); r; r = todo.pop()) {
      if (!("note" in r) || used.has(r.note) || stays.has(r.note)) continue;
      used.add(r.note);
      todo.push(...(byKey.get(r.note)?.runs.flat() ?? []));
    }
  };
  paras.forEach((p, i) => {
    if (!defAt.has(i)) use(paraRuns(p));
  });
  for (const d of defs) {
    if (used.has(keyOf(d))) continue;
    stays.add(keyOf(d));
    use(d.runs.flat());
  }
  // A reference to a definition that stays is text like the definition is:
  // every `{ note }` left has its entry in `notes`.
  if (stays.size) mapNotes((note) => (stays.has(note) ? { text: `[^${byKey.get(note)?.label ?? ""}]` } : { note }));

  for (const d of defs) {
    if (!used.has(keyOf(d))) continue;
    notes.set(keyOf(d), d.runs);
    noteSource.set(keyOf(d), { label: d.label, src: d.src });
  }
  const left: SourcePara[] = [];
  let pageBreak: SourcePara["breakBefore"];
  paras.forEach((p, i) => {
    const d = defAt.get(i);
    if (d && used.has(keyOf(d))) {
      pageBreak ??= p.breakBefore; // a page break before it now falls before the next paragraph
      return;
    }
    if (pageBreak && !p.breakBefore) p.breakBefore = pageBreak;
    pageBreak = undefined;
    left.push(p);
  });
  return { paras: left, notes, noteSource };
}
