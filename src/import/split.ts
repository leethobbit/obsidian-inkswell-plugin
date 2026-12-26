/**
 * Stage 2 of the manuscript importer: source paragraphs → an `ImportPlan`
 * (acts, chapters, scenes, front/back-matter segments, flags). PURE and
 * source-agnostic: `.docx` and Markdown both arrive as `ReadResult`.
 *
 * Design: docs/plans/2026-12-docx-import.md §6.2–§6.4 and §6.7 (titles only;
 * file names belong to plan-paths). §13 decisions override the rest.
 *
 * The preview re-runs `splitPlan` on every rule change, so everything that
 * depends only on the source (text, word counts, pattern matches, chapter-line
 * sequence) is computed once per `ReadResult` and cached (`prepare`).
 *
 * Never drops prose: a paragraph is in a scene body, in a segment body, or it
 * is structure (a chapter/act heading that became a title, a scene break, an
 * empty paragraph). Scenes with no words are dropped and counted.
 */
import { countWords, tokenizeWords } from "../lib/wordcount";
import {
  isBackMatterTitle,
  isBreakText,
  isContentsTitle,
  looksLikeCopyright,
  looksLikeTocLine,
  matchBareNumber,
  matchChapterLine,
  matchPartLine,
  normalizeLine,
} from "./patterns";
import type {
  ChapterRule,
  DetectedCounts,
  ImportPlan,
  ImportRun,
  PlanAct,
  PlanChapter,
  PlanFlag,
  PlanScene,
  PlanSegment,
  ReadResult,
  SegmentKind,
  SourcePara,
  SplitEdits,
  SplitRules,
} from "./types";

/** Chapter and part lines have at most this many words (plan §6.2). */
const LINE_WORDS = 10;
/** CJK chapter lines count characters instead (每字 = one word in the counter). */
const CJK_LINE_CHARS = 40;
/**
 * A chapter line followed by fewer words than this before the next candidate
 * is "weak": a table-of-contents entry or an empty placeholder. Weak lines
 * barely score in the sequence, and a sequence never starts with them.
 */
const STRONG_WORDS = 20;
/** Largest jump allowed between consecutive chapter numbers (a draft with a deleted chapter). */
const MAX_NUMBER_GAP = 3;
const TITLE_PAGE_WORDS = 40;
/** A page-break chapter's first line is its title when it's this short (and looks like one). */
const PAGE_TITLE_WORDS = 8;
const FIRST_LINE_CHARS = 80;
const VERY_SHORT_SCENE_WORDS = 20;

// Vault text (scene and chapter titles): English on every device, never t().
const OPENING_TITLE = "Opening";
const UNTITLED_TITLE = "Untitled";
const SEGMENT_TITLES: Record<SegmentKind, string> = {
  contents: "Contents",
  copyright: "Copyright",
  "title-page": "Title page",
  other: OPENING_TITLE,
  "back-matter": "Back matter",
};
const SKIPPED_BY_DEFAULT: ReadonlySet<SegmentKind> = new Set(["contents", "copyright", "title-page", "back-matter"]);

/** A segment's keep/skip before any edit (plan §6.4): only "other" front matter is kept. */
export function defaultSegmentAction(kind: SegmentKind): "keep" | "skip" {
  return SKIPPED_BY_DEFAULT.has(kind) ? "skip" : "keep";
}

// ---------------------------------------------------------------------------
// Per-source preparation (cached)

interface ChapterCandidate {
  idx: number;
  /** Absent for Prologue/Epilogue/Interlude (they may sit anywhere). */
  num?: number;
  /** "Chapter N" wording (not a bare numeral). */
  keyword: boolean;
  strong: boolean;
}

interface Prep {
  /** Plain text, whitespace collapsed, NFC. */
  text: string[];
  /** Words as Inkswell counts them (footnote text included; comment markers separate). */
  words: number[];
  /** The part of `words` that is footnote text: a chapter line's length doesn't count it. */
  noteWords: number[];
  /** Words a `[NOTE: …]` marker adds when comments are kept. */
  commentWords: number[];
  /** Empty paragraph (structure, never prose). */
  blank: boolean[];
  /** Scene-break paragraph (plan §6.3). */
  brk: boolean[];
  /** Effective heading level, 0 = body text (Title/TOC roles, empty and break-text headings excluded). */
  heading: number[];
  /** Image, table, footnote or comment: content even without words. */
  media: boolean[];
  /** A page/section break falls before this paragraph or before the blank run leading to it. */
  afterBreak: boolean[];
  /** Words before each paragraph (prefix sums), for "words between". */
  prefix: number[];
  /** Chapter-line candidates (all, before the sequence rule). */
  candidates: ChapterCandidate[];
  /** Paragraphs that match the part pattern and are short enough. */
  partLines: number[];
  /** Accepted chapter lines (sequence rule applied), in order. */
  chapterLines: number[];
  /** The last rejected chapter-line candidate before the first accepted one (a TOC), or -1. */
  tocEnd: number;
  detected: DetectedCounts;
  /** First `Title`-role paragraph's text. */
  titleText?: string;
  /** Per paragraph, lazily: [non-empty lines, lines that read like a TOC entry]. */
  tocStats: ([number, number] | undefined)[];
}

const PREP_CACHE = new WeakMap<ReadResult, Prep>();

function prepare(read: ReadResult): Prep {
  const hit = PREP_CACHE.get(read);
  if (hit) return hit;
  const prep = buildPrep(read);
  PREP_CACHE.set(read, prep);
  return prep;
}

function runsText(runs: readonly ImportRun[]): string {
  let s = "";
  for (const r of runs) {
    if ("text" in r) s += r.text;
    else if ("br" in r) s += "\n";
  }
  return s;
}

function rawText(p: SourcePara): string {
  if (p.kind === "table") return (p.rows ?? []).map((row) => row.map(runsText).join(" ")).join("\n");
  return runsText(p.runs);
}

const hasRefs = (p: SourcePara) => p.runs.some((r) => "note" in r || "comment" in r || "image" in r);
/** A code block (Markdown fence): never a break, a heading or a chapter line, whatever it says. */
const isCode = (p: SourcePara) => p.runs.length > 0 && p.runs.every((r) => "text" in r && r.code);

function isAllBold(p: SourcePara): boolean {
  let any = false;
  for (const r of p.runs) {
    if (!("text" in r) || !r.text.trim()) continue;
    if (!r.bold) return false;
    any = true;
  }
  return any;
}

function breakRule(p: SourcePara, raw: string, refs: boolean, code: boolean, blank: boolean): boolean {
  return p.kind === "rule" || (p.kind === "para" && !refs && !code && !blank && isBreakText(raw));
}

/**
 * The splitter's scene-break rule for one paragraph (plan §6.3): a `rule`
 * paragraph, or a plain one whose text is break text. The dialog passes it to
 * the renderer as `isBreak`, so a break left inside a scene (scenes not split)
 * is written as `* * *` exactly where the splitter saw one.
 */
export function isBreakPara(p: SourcePara): boolean {
  const raw = rawText(p);
  const refs = hasRefs(p);
  const code = isCode(p);
  const blank = p.kind === "para" && !refs && !code && (p.empty || !normalizeLine(raw));
  return breakRule(p, raw, refs, code, blank);
}

/**
 * Inkswell's own counter. Text with none of the characters `stripMarkdown`
 * acts on (code, comments, HTML, links, images) goes straight to its
 * tokenizer: the same count, one regex pass instead of nine.
 */
const MARKUP_CHARS = /[`%<[]/;
const count = (s: string) =>
  MARKUP_CHARS.test(s) ? countWords(s, { stripFrontmatter: false }) : tokenizeWords(s).length;

function buildPrep(read: ReadResult): Prep {
  const P = read.paras;
  const n = P.length;
  const text: string[] = new Array<string>(n);
  const words: number[] = new Array<number>(n).fill(0);
  const noteWords: number[] = new Array<number>(n).fill(0);
  const commentWords: number[] = new Array<number>(n).fill(0);
  const blank: boolean[] = new Array<boolean>(n).fill(false);
  const brk: boolean[] = new Array<boolean>(n).fill(false);
  const heading: number[] = new Array<number>(n).fill(0);
  const media: boolean[] = new Array<boolean>(n).fill(false);
  const afterBreak: boolean[] = new Array<boolean>(n).fill(false);
  const prefix: number[] = new Array<number>(n + 1).fill(0);
  let titleText: string | undefined;
  let pendingBreak = false;

  for (let i = 0; i < n; i++) {
    const p = P[i];
    const raw = rawText(p);
    const refs = hasRefs(p);
    text[i] = normalizeLine(raw);

    for (const r of p.kind === "table" ? (p.rows ?? []).flat(2) : p.runs) {
      if ("note" in r) {
        const at = read.noteSource?.get(r.note);
        const note = read.notes.get(r.note);
        if (at && read.source !== undefined) noteWords[i] += count(read.source.slice(at.src[0], at.src[1]));
        else if (note) noteWords[i] += count(note.map(runsText).join("\n"));
      } else if ("comment" in r) {
        const c = read.comments.get(r.comment);
        // `[NOTE: text]`: the counter sees "NOTE" plus the comment's words.
        if (c) commentWords[i] += 1 + count(c.text);
      }
    }
    words[i] = noteWords[i] + count(read.source !== undefined && p.src ? read.source.slice(p.src[0], p.src[1]) : raw);

    const code = isCode(p);
    blank[i] = p.kind === "para" && !refs && !code && (p.empty || !text[i]);
    brk[i] = breakRule(p, raw, refs, code, blank[i]);
    if (p.level && p.kind === "para" && p.role !== "title" && p.role !== "toc" && !blank[i] && !brk[i]) {
      heading[i] = p.level;
    }
    media[i] = p.kind === "image" || p.kind === "table" || refs;
    if (p.role === "title" && titleText === undefined && text[i]) titleText = text[i];

    if (p.breakBefore) pendingBreak = true;
    afterBreak[i] = pendingBreak;
    if (!blank[i]) pendingBreak = false;
    prefix[i + 1] = prefix[i] + words[i];
  }

  const prep: Prep = {
    text, words, noteWords, commentWords, blank, brk, heading, media, afterBreak, prefix,
    candidates: [], partLines: [], chapterLines: [], tocEnd: -1,
    detected: { headingLevels: [], chapterLines: 0, pageBreaks: 0, sceneBreaks: 0, blankGaps: 0 },
    titleText,
    tocStats: new Array<[number, number] | undefined>(n),
  };
  findLineCandidates(P, prep);
  acceptChapterLines(prep);
  prep.detected = detectCounts(P, prep);
  return prep;
}

function isLineCandidate(p: SourcePara): boolean {
  return p.kind === "para" && !p.list && p.role !== "title" && p.role !== "toc" && !isCode(p);
}

function findLineCandidates(P: SourcePara[], prep: Prep): void {
  const { text, blank, brk } = prep;
  const found: { idx: number; num?: number; keyword: boolean }[] = [];
  for (let i = 0; i < P.length; i++) {
    const p = P[i];
    if (blank[i] || brk[i] || !isLineCandidate(p)) continue;
    const t = text[i];
    const words = prep.words[i] - prep.noteWords[i];
    const line = words <= LINE_WORDS || t.length <= CJK_LINE_CHARS ? matchChapterLine(t) : null;
    if (line && (line.cjk ? t.length <= CJK_LINE_CHARS : words <= LINE_WORDS)) {
      found.push({ idx: i, num: line.kind === "numbered" ? line.number : undefined, keyword: true });
      continue;
    }
    const part = words <= LINE_WORDS || t.length <= CJK_LINE_CHARS ? matchPartLine(t) : null;
    if (part && (part.cjk ? t.length <= CJK_LINE_CHARS : words <= LINE_WORDS)) {
      prep.partLines.push(i);
      continue;
    }
    if (p.align === "center" || isAllBold(p) || prep.afterBreak[i]) {
      const bare = matchBareNumber(t);
      if (bare !== null) found.push({ idx: i, num: bare, keyword: false });
    }
  }
  // Strength: the words between a candidate and the next one (or the end).
  const end = prep.prefix[P.length];
  prep.candidates = found.map((c, k) => {
    const nextIdx = k + 1 < found.length ? found[k + 1].idx : -1;
    const between = (nextIdx < 0 ? end : prep.prefix[nextIdx]) - prep.prefix[c.idx + 1];
    return { ...c, strong: between >= STRONG_WORDS };
  });
}

/**
 * The chapter-line sequence rule (plan §6.2): numbered lines must climb, each
 * 1–3 above the previous (a draft may have lost a chapter); numbering may
 * restart at 0/1 after a part line. Prologue/Epilogue/Interlude lines sit
 * anywhere. The highest-scoring chain wins: a strong line scores 1, a weak one
 * (TOC entry, empty placeholder) almost nothing, and leading weak lines are
 * trimmed, so a table of contents never wins over the chapters it lists.
 */
function acceptChapterLines(prep: Prep): void {
  const cands = prep.candidates;
  interface Node { score: number; at: number }
  const bestByValue = new Map<number, Node>();
  const prev = new Array<number>(cands.length).fill(-1);
  let overall: Node | null = null;
  let atLastPart: Node | null = null;
  let pi = 0;
  const parts = prep.partLines;

  for (let k = 0; k < cands.length; k++) {
    const c = cands[k];
    while (pi < parts.length && parts[pi] < c.idx) {
      atLastPart = overall;
      pi++;
    }
    if (c.num === undefined) continue;
    let base: Node | null = null;
    for (let d = 1; d <= MAX_NUMBER_GAP; d++) {
      const b = bestByValue.get(c.num - d);
      if (b && (!base || b.score > base.score)) base = b;
    }
    if (c.num <= 1 && atLastPart && (!base || atLastPart.score > base.score)) base = atLastPart;
    const score: number = (c.strong ? 1 : 0.001) + (base ? base.score : 0);
    prev[k] = base ? base.at : -1;
    const cur = bestByValue.get(c.num);
    if (!cur || score > cur.score) bestByValue.set(c.num, { score, at: k });
    if (!overall || score > overall.score) overall = { score, at: k };
  }

  const chain: number[] = [];
  for (let k = overall ? overall.at : -1; k >= 0; k = prev[k]) chain.push(k);
  chain.reverse();
  while (chain.length && !cands[chain[0]].strong) chain.shift();

  const accepted = new Set<number>(chain);
  cands.forEach((c, k) => {
    if (c.num === undefined && c.strong) accepted.add(k);
  });
  const lines = [...accepted].sort((a, b) => a - b).map((k) => cands[k].idx);
  prep.chapterLines = lines;
  const first = lines.length ? lines[0] : Infinity;
  let tocEnd = -1;
  for (let k = 0; k < cands.length; k++) {
    if (cands[k].idx < first && !accepted.has(k)) tocEnd = cands[k].idx;
  }
  prep.tocEnd = tocEnd;
}

function detectCounts(P: SourcePara[], prep: Prep): DetectedCounts {
  const levels = new Map<number, number>();
  let pageBreaks = 0;
  let sceneBreaks = 0;
  let blankGaps = 0;
  let seenContent = false;
  let prevWasBreak = false;
  let blankRun = 0;
  for (let i = 0; i < P.length; i++) {
    const h = prep.heading[i];
    if (h) levels.set(h, (levels.get(h) ?? 0) + 1);
    if (prep.blank[i]) {
      blankRun++;
      if (P[i].breakBefore && seenContent) pageBreaks++;
      continue;
    }
    if (P[i].breakBefore && seenContent) pageBreaks++;
    if (blankRun >= 2 && seenContent) blankGaps++;
    blankRun = 0;
    if (prep.brk[i]) {
      if (!prevWasBreak) sceneBreaks++;
      prevWasBreak = true;
    } else {
      prevWasBreak = false;
    }
    seenContent = true;
  }
  return {
    headingLevels: [...levels.entries()].sort((a, b) => a[0] - b[0]).map(([level, c]) => ({ level, count: c })),
    chapterLines: prep.chapterLines.length,
    pageBreaks,
    sceneBreaks,
    blankGaps,
  };
}

// ---------------------------------------------------------------------------
// Rule detection

/**
 * The automatic rules for a source (plan §6.2, decisions 2–3). The writer can
 * change every one of them in the preview.
 */
export function detectRules(read: ReadResult, form: "novel" | "serial"): SplitRules {
  const prep = prepare(read);
  const base: Omit<SplitRules, "chapters" | "acts"> = {
    splitScenes: form === "novel",
    blankLineBreaks: false,
    comments: "notes",
  };

  // 1. Headings: the shallowest level with ≥ 2 (front/back-matter titles and
  // the document's own title don't count, so "Contents" + "Acknowledgments"
  // can't outvote 30 chapter headings one level down).
  const docTitle = (read.meta.title ? normalizeLine(read.meta.title) : prep.titleText)?.toLowerCase();
  const byLevel = new Map<number, number[]>();
  read.paras.forEach((_p, i) => {
    const h = prep.heading[i];
    if (!h) return;
    const t = prep.text[i];
    if (isBackMatterTitle(t) || isContentsTitle(t) || looksLikeCopyright(t)) return;
    if (docTitle && t.toLowerCase() === docTitle) return;
    const list = byLevel.get(h) ?? [];
    list.push(i);
    byLevel.set(h, list);
  });
  const levels = [...byLevel.keys()].filter((l) => (byLevel.get(l)?.length ?? 0) >= 2).sort((a, b) => a - b);
  if (levels.length) {
    const L = levels[0];
    const atL = byLevel.get(L) ?? [];
    const parts = atL.filter((i) => matchPartLine(prep.text[i]) !== null).length;
    const deeper = levels.find((l) => l > L);
    if (parts * 2 >= atL.length && deeper !== undefined) {
      return { ...base, chapters: { by: "heading", level: deeper }, acts: { by: "heading", level: L } };
    }
    if (parts >= 1 && atL.length - parts >= 2) {
      // "Part One" and "Chapter 1" share a level: the part headings are acts.
      return { ...base, chapters: { by: "heading", level: L }, acts: { by: "heading", level: L } };
    }
    const chapters: ChapterRule = { by: "heading", level: L };
    const actLines = acceptedPartLines(read, prep, chapters);
    return { ...base, chapters, acts: actLines.length ? { by: "lines" } : { by: "none" } };
  }

  // 2. "Chapter N" lines that form a sequence.
  const lines = prep.chapterLines;
  const keyword = prep.candidates.some((c) => c.keyword && lines.includes(c.idx));
  if (lines.length >= 2 || (lines.length === 1 && keyword)) {
    const chapters: ChapterRule = { by: "lines" };
    const actLines = acceptedPartLines(read, prep, chapters);
    return { ...base, chapters, acts: actLines.length ? { by: "lines" } : { by: "none" } };
  }

  // 3. Nothing: one chapterless run. Page breaks are never chosen automatically.
  return { ...base, chapters: { by: "none" }, acts: { by: "none" } };
}

/**
 * Part lines that count as acts: past any table of contents, and either set
 * apart (centered, bold, after a page break) or followed within two
 * paragraphs by a chapter start.
 */
function acceptedPartLines(read: ReadResult, prep: Prep, chapters: ChapterRule): number[] {
  const P = read.paras;
  const lineSet = new Set(prep.chapterLines);
  const isChapterStart = (i: number) =>
    chapters.by === "heading" ? prep.heading[i] > 0 && prep.heading[i] <= chapters.level : lineSet.has(i);
  return prep.partLines.filter((i) => {
    if (i <= prep.tocEnd) return false;
    const p = P[i];
    if (p.align === "center" || isAllBold(p) || prep.afterBreak[i]) return true;
    let seen = 0;
    for (let j = i + 1; j < P.length && seen < 2; j++) {
      if (prep.blank[j]) continue;
      if (isChapterStart(j)) return true;
      seen++;
    }
    return false;
  });
}

// ---------------------------------------------------------------------------
// The plan

interface Mark {
  /** The unit's start paragraph: the edit key. */
  idx: number;
  title: string;
  /** Paragraphs that became the title (heading, subtitle): not prose. */
  consumed: number[];
  /** Heading level, for chapter marks from headings. */
  level?: number;
  /** A page-break chapter with no title line: titled "Chapter N" once numbered. */
  untitled?: boolean;
  /** A chapter made for the prose under an act heading (its start is the act's). */
  synthetic?: boolean;
}

interface SceneDraft {
  start: number;
  headingTitle?: string;
  body: number[];
}

interface Ctx {
  read: ReadResult;
  P: SourcePara[];
  prep: Prep;
  rules: SplitRules;
  edits: SplitEdits;
  mergeScene: Set<number>;
  noSceneSplit: Set<number>;
}

/**
 * Build the import plan for `rules`, with the preview's manual `edits`
 * (keyed to paragraph indexes; see `SplitEdits`).
 *
 * Conventions the writer relies on:
 * - A chapter with title "" is chapterless (rule `none`): write its scenes
 *   with no chapter run.
 * - A chapter whose prose was all empty keeps one empty scene (a placeholder),
 *   whose `start` is the chapter's.
 * - Kept back matter stays in `chapters` (and is listed in `segments` with
 *   action "keep"); skipped back matter is only in `segments`.
 */
export function splitPlan(read: ReadResult, rules: SplitRules, edits: SplitEdits = {}): ImportPlan {
  const prep = prepare(read);
  const ctx: Ctx = {
    read,
    P: read.paras,
    prep,
    rules,
    edits,
    mergeScene: new Set(edits.mergeScene ?? []),
    noSceneSplit: new Set(edits.noSceneSplit ?? []),
  };
  const n = read.paras.length;

  // 1. Marks (acts and chapters) from the rules.
  const acts = actMarks(ctx);
  const actIdx = new Set(acts.map((a) => a.idx));
  let chapters = chapterMarks(ctx, actIdx);
  if (rules.chapters.by === "heading" && rules.acts.by === "heading" && rules.acts.level < rules.chapters.level) {
    demoteEmptyActs(ctx, acts, chapters);
  }

  // 2. Where the body starts; everything before it is front matter.
  const docTitle = documentTitle(ctx, chapters, acts);
  const chapterTitles = new Set<string>();
  for (const m of chapters) {
    chapterTitles.add(m.title.toLowerCase());
    const line = matchChapterLine(m.title);
    if (line?.title) chapterTitles.add(line.title.toLowerCase());
  }
  const classifyCtx = { docTitle: docTitle?.toLowerCase(), author: read.meta.creator?.toLowerCase(), chapterTitles };
  let bodyStart: number;
  let frontChunks: number[][];
  const byMarks = rules.chapters.by === "heading" || rules.chapters.by === "lines";
  if (byMarks && (chapters.length || acts.length)) {
    bodyStart = strongStart(ctx, chapters, acts);
    frontChunks = chunkFront(ctx, 0, bodyStart);
  } else {
    // Page breaks / none (or a heading rule that found nothing): leading
    // chunks that are plainly front matter are skipped; the rest is the book.
    const all = chunkFront(ctx, 0, n);
    frontChunks = [];
    for (const c of all) {
      if (!SKIPPED_BY_DEFAULT.has(classify(ctx, c, classifyCtx))) break;
      frontChunks.push(c);
    }
    bodyStart = frontChunks.length < all.length ? all[frontChunks.length][0] : n;
    if (rules.chapters.by !== "pageBreaks") chapters = [];
    if (bodyStart < n && !chapters.some((m) => m.idx === bodyStart)) {
      chapters.push(
        rules.chapters.by === "pageBreaks"
          ? pageBreakMark(ctx, bodyStart)
          : { idx: bodyStart, title: "", consumed: [] }
      );
    }
  }
  chapters = chapters.filter((m) => m.idx >= bodyStart).sort((a, b) => a.idx - b.idx);
  const bodyActs = acts.filter((a) => a.idx >= bodyStart);
  let pageNo = 0;
  for (const m of chapters) {
    if (m.untitled) m.title = `Chapter ${++pageNo}`; // i18n-ignore: vault text (a chapter title), never localized
    else if (rules.chapters.by === "pageBreaks") pageNo++;
  }

  // 3. Front-matter segments; kept "other" ones become opening scenes.
  const segments: PlanSegment[] = [];
  const opening: PlanScene[] = [];
  let dropped = 0;
  for (const body of frontChunks) {
    const kind = classify(ctx, body, classifyCtx);
    const seg = makeSegment(ctx, body, kind, "front");
    segments.push(seg);
    if (seg.action !== "keep") continue;
    const scene = openingScene(ctx, seg);
    if (scene) opening.push(scene);
    else dropped++;
  }

  // 4. Prose under an act heading (an epigraph before its first chapter) gets
  // a chapter of its own, titled like the act.
  const chapterIdx = new Set(chapters.map((m) => m.idx));
  const marksSorted = [...bodyActs.map((a) => a.idx), ...chapters.map((m) => m.idx)].sort((a, b) => a - b);
  for (const a of bodyActs) {
    if (chapterIdx.has(a.idx)) continue;
    const next = marksSorted.find((x) => x > a.idx) ?? n;
    const consumed = new Set(a.consumed);
    for (let i = a.idx; i < next; i++) {
      if (consumed.has(i) || prep.blank[i] || prep.brk[i]) continue;
      chapters.push({ idx: a.idx, title: a.title, consumed: a.consumed, synthetic: true });
      break;
    }
  }
  chapters.sort((a, b) => a.idx - b.idx);

  // 5. Merge edits: a merged chapter's heading becomes prose in the previous
  // chapter and starts a scene there.
  const mergeChapter = new Set(edits.mergeChapter ?? []);
  const softStarts = new Set<number>();
  const plain = new Set<number>();
  const kept: Mark[] = [];
  for (const m of chapters) {
    if (kept.length === 0 || !mergeChapter.has(m.idx)) {
      kept.push(m);
      continue;
    }
    if (m.synthetic) {
      const first = firstContent(ctx, m.idx, new Set(m.consumed));
      if (first >= 0) softStarts.add(first);
    } else {
      softStarts.add(m.idx);
      for (const i of m.consumed) plain.add(i);
      plain.add(m.idx);
    }
  }
  chapters = kept;

  // 6. Scenes per chapter.
  const excluded = new Set<number>();
  for (const a of bodyActs) for (const i of a.consumed) excluded.add(i);
  for (const m of chapters) for (const i of m.consumed) if (!plain.has(i)) excluded.add(i);
  const rename = edits.rename ?? {};
  const planChapters: PlanChapter[] = [];
  const spans: [number, number][] = [];
  // Chapterless scenes (rule none) are named after the book.
  const fallbackBase = docTitle || UNTITLED_TITLE;
  chapters.forEach((m, k) => {
    const end = k + 1 < chapters.length ? chapters[k + 1].idx : n;
    spans.push([m.idx, end]);
    const built = buildScenes(ctx, m, end, excluded, softStarts, plain);
    dropped += built.dropped;
    const title = rename[m.idx] ?? m.title;
    const scenes = built.scenes.map((d, s) =>
      toScene(ctx, d, sceneTitle(d, s, built.scenes.length, title || fallbackBase, m.idx, rename))
    );
    const act = lastAtOrBefore(bodyActs, m.idx);
    planChapters.push({
      start: m.idx,
      title,
      ...(act >= 0 ? { act } : {}),
      scenes,
      words: scenes.reduce((s, sc) => s + sc.words, 0),
      flags: [],
    });
  });

  // 7. Back matter: trailing chapters titled Acknowledgments, About the Author, …
  const segmentEdits = edits.segment ?? {};
  let backFrom = planChapters.length;
  while (backFrom > 0 && isBackMatterTitle(chapters[backFrom - 1].title)) backFrom--;
  if (backFrom === 0 && planChapters.length) backFrom = planChapters.length; // a book of nothing but back matter: keep it
  const backSegments: PlanSegment[] = [];
  const finalChapters: PlanChapter[] = planChapters.slice(0, backFrom);
  for (let k = backFrom; k < planChapters.length; k++) {
    const [from, to] = spans[k];
    const body: number[] = [];
    for (let i = from; i < to; i++) if (!prep.blank[i]) body.push(i);
    const action = segmentEdits[from] ?? "skip";
    backSegments.push({
      start: from,
      body,
      kind: "back-matter",
      title: planChapters[k].title,
      action,
      position: "back",
      words: sumWords(prep, body),
    });
    if (action === "keep") finalChapters.push(planChapters[k]);
  }
  segments.push(...backSegments);

  // 8. Acts, flags, totals.
  const planActs: PlanAct[] = bodyActs.map((a) => ({ start: a.idx, title: rename[a.idx] ?? a.title }));
  const flags = applyFlags(ctx, finalChapters);
  const words =
    opening.reduce((s, sc) => s + sc.words, 0) + finalChapters.reduce((s, c) => s + c.words, 0);

  return {
    rules,
    detected: prep.detected,
    acts: planActs,
    opening,
    chapters: finalChapters,
    segments,
    ...(docTitle ? { suggestedTitle: docTitle } : {}),
    flags,
    droppedEmptyScenes: dropped,
    words,
  };
}

// ---------------------------------------------------------------------------
// Marks

function nextNonBlank(prep: Prep, from: number, n: number): number {
  for (let j = from; j < n; j++) if (!prep.blank[j]) return j;
  return -1;
}

/** "CHAPTER ONE" + "The Storm" → "CHAPTER ONE: The Storm"; "Chapter 1." + "Salt" → "Chapter 1. Salt". */
function joinSubtitle(heading: string, subtitle: string): string {
  return /[:.!?;,–—-]$/.test(heading) ? `${heading} ${subtitle}` : `${heading}: ${subtitle}`;
}

/** A chapter mark at `i`, taking the next paragraph as subtitle when it is one (plan §6.2). */
function chapterMark(ctx: Ctx, i: number, level?: number): Mark {
  const { prep, P } = ctx;
  const consumed = [i];
  let title = prep.text[i];
  const j = nextNonBlank(prep, i + 1, P.length);
  if (j >= 0 && !prep.brk[j] && prep.text[j]) {
    const deeper = level !== undefined && ctx.rules.chapters.by === "heading" &&
      level === ctx.rules.chapters.level && prep.heading[j] === level + 1;
    if (P[j].role === "subtitle" || deeper) {
      consumed.push(j);
      title = joinSubtitle(title, prep.text[j]);
    }
  }
  return { idx: i, title, consumed, ...(level !== undefined ? { level } : {}) };
}

function actMarks(ctx: Ctx): Mark[] {
  const { rules, prep, P } = ctx;
  const out: Mark[] = [];
  if (rules.acts.by === "heading") {
    const A = rules.acts.level;
    const C = rules.chapters.by === "heading" ? rules.chapters.level : Infinity;
    for (let i = 0; i < P.length; i++) {
      if (prep.heading[i] !== A) continue;
      const t = prep.text[i];
      // Below the chapter level every heading is an act (named parts too);
      // sharing the chapter level, only "Part N" headings are.
      const isAct = A < C ? !isBackMatterTitle(t) : matchPartLine(t) !== null;
      if (isAct) out.push({ idx: i, title: t, consumed: [i] });
    }
  } else if (rules.acts.by === "lines") {
    for (const i of acceptedPartLines(ctx.read, prep, rules.chapters)) {
      out.push({ idx: i, title: prep.text[i], consumed: [i] });
    }
  }
  return out;
}

function chapterMarks(ctx: Ctx, actIdx: Set<number>): Mark[] {
  const { rules, prep, P } = ctx;
  const out: Mark[] = [];
  const taken = new Set<number>();
  const add = (m: Mark) => {
    out.push(m);
    for (const i of m.consumed) taken.add(i);
  };
  switch (rules.chapters.by) {
    case "heading": {
      const C = rules.chapters.level;
      for (let i = 0; i < P.length; i++) {
        const h = prep.heading[i];
        if (!h || h > C || actIdx.has(i) || taken.has(i)) continue;
        add(chapterMark(ctx, i, h));
      }
      break;
    }
    case "lines":
      for (const i of prep.chapterLines) if (!actIdx.has(i) && !taken.has(i)) add(chapterMark(ctx, i));
      break;
    case "pageBreaks": {
      const first = firstContent(ctx, 0, new Set());
      if (first >= 0) add(pageBreakMark(ctx, first));
      for (let i = 1; i < P.length; i++) {
        if (!P[i].breakBefore) continue;
        const t = firstContent(ctx, i, new Set());
        if (t < 0 || taken.has(t) || out.some((m) => m.idx === t) || actIdx.has(t)) continue;
        add(pageBreakMark(ctx, t));
      }
      break;
    }
    case "none":
      break;
  }
  return out;
}

/** First paragraph at or after `from` that's prose (not blank, not a break, not excluded). */
function firstContent(ctx: Ctx, from: number, skip: Set<number>): number {
  const { prep } = ctx;
  for (let j = from; j < ctx.P.length; j++) {
    if (skip.has(j) || prep.blank[j] || prep.brk[j]) continue;
    return j;
  }
  return -1;
}

/** A page-break chapter: its first line is the title when it looks like one, else "Chapter N". */
function pageBreakMark(ctx: Ctx, t: number): Mark {
  const { prep, P } = ctx;
  const p = P[t];
  const text = prep.text[t];
  const titleLike =
    prep.heading[t] > 0 ||
    matchChapterLine(text) !== null ||
    matchBareNumber(text) !== null ||
    (prep.words[t] <= PAGE_TITLE_WORDS &&
      prep.words[t] > 0 &&
      !prep.media[t] &&
      (p.align === "center" || isAllBold(p) || !/[.!?…"”’)\]]$/.test(text)));
  if (titleLike && p.kind === "para") return chapterMark(ctx, t, prep.heading[t] || undefined);
  return { idx: t, title: "", consumed: [], untitled: true };
}

/**
 * Act headings above the chapter level that hold no chapter and aren't "Part N"
 * (an "Epilogue" set as Heading 1 in a book whose parts are Heading 1) are
 * chapters, not acts.
 */
function demoteEmptyActs(ctx: Ctx, acts: Mark[], chapters: Mark[]): void {
  const C = ctx.rules.chapters.by === "heading" ? ctx.rules.chapters.level : 0;
  const realChapters = chapters.filter((m) => m.level === C).map((m) => m.idx);
  for (let k = acts.length - 1; k >= 0; k--) {
    const a = acts[k];
    if (matchPartLine(a.title)) continue;
    const next = k + 1 < acts.length ? acts[k + 1].idx : ctx.P.length;
    if (realChapters.some((i) => i > a.idx && i < next)) continue;
    acts.splice(k, 1);
    chapters.push(chapterMark(ctx, a.idx, ctx.prep.heading[a.idx]));
  }
  chapters.sort((a, b) => a.idx - b.idx);
}

/**
 * The first mark that surely begins the book: a chapter at the chosen level (or
 * a chapter line), or an act. Shallower headings before it (the book's title
 * as Heading 1) are front matter.
 */
function strongStart(ctx: Ctx, chapters: Mark[], acts: Mark[]): number {
  const C = ctx.rules.chapters.by === "heading" ? ctx.rules.chapters.level : undefined;
  let start = ctx.P.length;
  for (const m of chapters) {
    if (C === undefined || m.level === undefined || m.level >= C) {
      start = Math.min(start, m.idx);
      break;
    }
  }
  if (acts.length) start = Math.min(start, acts[0].idx);
  return start;
}

function lastAtOrBefore(acts: Mark[], idx: number): number {
  let found = -1;
  acts.forEach((a, k) => {
    if (a.idx <= idx) found = k;
  });
  return found;
}

// ---------------------------------------------------------------------------
// Front matter

/** Split [from, to) at headings, page breaks and Title/TOC role changes; blank paragraphs dropped. */
function chunkFront(ctx: Ctx, from: number, to: number): number[][] {
  const { prep, P } = ctx;
  const chunks: number[][] = [];
  let cur: number[] = [];
  let prev = -1;
  const titleish = (i: number) => P[i].role === "title" || P[i].role === "subtitle";
  for (let i = from; i < to; i++) {
    if (prep.blank[i]) continue;
    const boundary =
      cur.length > 0 &&
      (prep.afterBreak[i] ||
        prep.heading[i] > 0 ||
        titleish(i) !== titleish(prev) ||
        (P[i].role === "toc") !== (P[prev].role === "toc"));
    if (boundary) {
      chunks.push(cur);
      cur = [];
    }
    cur.push(i);
    prev = i;
  }
  if (cur.length) chunks.push(cur);
  return chunks;
}

interface ClassifyCtx {
  docTitle?: string;
  author?: string;
  chapterTitles: Set<string>;
}

/** Contents, copyright, title page or other (plan §6.4). */
function classify(ctx: Ctx, body: number[], c: ClassifyCtx): SegmentKind {
  const { prep, P } = ctx;
  if (body.some((i) => P[i].role === "toc")) return "contents";
  const head = prep.heading[body[0]] > 0 ? body[0] : -1;
  if (head >= 0 && isContentsTitle(prep.text[head])) return "contents";
  const lines: string[] = [];
  for (const i of body) {
    if (i === head) continue;
    for (const l of rawText(P[i]).split("\n")) {
      const t = normalizeLine(l);
      if (t) lines.push(t);
    }
  }
  if (lines.length >= 3) {
    const tocLike = lines.filter((l) => looksLikeTocLine(l) || c.chapterTitles.has(l.toLowerCase())).length;
    if (tocLike >= 0.6 * lines.length) return "contents";
  }
  const all = body.map((i) => prep.text[i]).join(" ");
  if (looksLikeCopyright(all)) return "copyright";
  const words = sumWords(prep, body);
  if (words <= TITLE_PAGE_WORDS) {
    const lower = all.toLowerCase();
    if (
      body.some((i) => P[i].role === "title") ||
      (c.docTitle && lower.includes(c.docTitle)) ||
      (c.author && lower.includes(c.author))
    ) {
      return "title-page";
    }
  }
  return "other";
}

function makeSegment(ctx: Ctx, body: number[], kind: SegmentKind, position: "front" | "back"): PlanSegment {
  const { prep } = ctx;
  const start = body[0];
  const head = prep.heading[start] > 0 ? prep.text[start] : undefined;
  const title = ctx.edits.rename?.[start] ?? head ?? SEGMENT_TITLES[kind];
  const action = ctx.edits.segment?.[start] ?? (SKIPPED_BY_DEFAULT.has(kind) ? "skip" : "keep");
  return { start, body, kind, title, action, position, words: sumWords(prep, body) };
}

/** A kept front segment as a chapterless scene (its heading is the title, not prose). Null when it has no words. */
function openingScene(ctx: Ctx, seg: PlanSegment): PlanScene | null {
  const { prep } = ctx;
  let body = seg.body.filter((i) => !(i === seg.start && prep.heading[i] > 0));
  body = trimBreaks(prep, body);
  if (!hasSubstance(ctx, body)) return null;
  return toScene(ctx, { start: seg.start, body }, seg.title);
}

function trimBreaks(prep: Prep, body: number[]): number[] {
  let a = 0;
  let b = body.length;
  while (a < b && prep.brk[body[a]]) a++;
  while (b > a && prep.brk[body[b - 1]]) b--;
  const out: number[] = [];
  for (let k = a; k < b; k++) {
    // Adjacent breaks merge.
    if (prep.brk[body[k]] && out.length && prep.brk[out[out.length - 1]]) continue;
    out.push(body[k]);
  }
  return out;
}

/** The suggested title: file metadata, the Title paragraph, or the first heading before the book starts. */
function documentTitle(ctx: Ctx, chapters: Mark[], acts: Mark[]): string | undefined {
  const meta = ctx.read.meta.title ? normalizeLine(ctx.read.meta.title) : "";
  if (meta) return meta;
  if (ctx.prep.titleText) return ctx.prep.titleText;
  const first = Math.min(chapters[0]?.idx ?? Infinity, acts[0]?.idx ?? Infinity);
  // E.g. the book's title set as the only Heading 1 above Heading 2 chapters.
  const C = ctx.rules.chapters.by === "heading" ? ctx.rules.chapters.level : undefined;
  for (let i = 0; i < ctx.P.length && i <= first; i++) {
    if (ctx.prep.heading[i] > 0 && !chapters.some((m) => m.idx === i && m.level === C)) {
      return ctx.prep.text[i];
    }
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Scenes

function hasSubstance(ctx: Ctx, body: number[]): boolean {
  const { prep } = ctx;
  return body.some((i) => prep.words[i] > 0 || prep.commentWords[i] > 0 || prep.media[i]);
}

/**
 * The scenes of one chapter span (plan §6.3): scene headings one level below
 * the chapter level and break paragraphs start scenes; breaks at the chapter's
 * edges are dropped, adjacent breaks merge, scenes with no words are dropped
 * and counted. With splitting off (the rule, or this chapter's
 * `noSceneSplit`), break paragraphs stay in the body.
 */
function buildScenes(
  ctx: Ctx,
  m: Mark,
  end: number,
  excluded: Set<number>,
  softStarts: Set<number>,
  plain: Set<number>
): { scenes: SceneDraft[]; dropped: number } {
  const { prep, rules, mergeScene } = ctx;
  const split = rules.splitScenes && !ctx.noSceneSplit.has(m.idx);
  const sceneLevel = rules.chapters.by === "heading" ? rules.chapters.level + 1 : 0;
  const scenes: SceneDraft[] = [];
  let cur: SceneDraft = { start: -1, body: [] };
  let pendingBreak = -1;
  let blankRun = 0;
  let gap = false;

  for (let i = m.idx; i < end; i++) {
    if (excluded.has(i)) continue;
    if (prep.blank[i]) {
      blankRun++;
      continue;
    }
    if (blankRun >= 2) gap = true;
    blankRun = 0;
    const isPlain = plain.has(i);
    if (prep.brk[i] && !isPlain) {
      if (pendingBreak < 0) pendingBreak = i;
      continue;
    }
    const isSceneHeading = !isPlain && split && sceneLevel > 0 && prep.heading[i] === sceneLevel;
    const cause = pendingBreak >= 0 || (gap && rules.blankLineBreaks) || isSceneHeading || softStarts.has(i);
    let starts = false;
    if (cur.body.length > 0 && cause) {
      if (split && !mergeScene.has(i)) starts = true;
      else if (pendingBreak >= 0) cur.body.push(pendingBreak); // unsplit or merged: the break stays, as `* * *`
    }
    pendingBreak = -1;
    gap = false;
    if (starts) {
      scenes.push(cur);
      cur = { start: i, body: [] };
    }
    if (cur.start < 0) cur.start = i;
    if (isSceneHeading && cur.body.length === 0 && cur.headingTitle === undefined && (starts || scenes.length === 0)) {
      cur.headingTitle = prep.text[i];
      cur.start = i;
      continue;
    }
    cur.body.push(i);
  }
  if (cur.start >= 0) scenes.push(cur);

  const kept = scenes.filter((s) => hasSubstance(ctx, s.body));
  if (kept.length) return { scenes: kept, dropped: scenes.length - kept.length };
  // An empty chapter (a placeholder in a draft) keeps one empty scene.
  const first = scenes[0];
  return {
    scenes: [{ start: m.idx, body: first ? first.body : [], headingTitle: first?.headingTitle }],
    dropped: Math.max(0, scenes.length - 1),
  };
}

/** Scene title (plan §6.7, decision 5): its heading; the chapter's title when alone; else "<chapter> – n". */
function sceneTitle(
  d: SceneDraft,
  k: number,
  total: number,
  chapterTitle: string,
  chapterStart: number,
  rename: Record<number, string>
): string {
  // The chapter's own rename wins when a scene shares its start index.
  const own = d.start !== chapterStart ? rename[d.start] : undefined;
  if (own !== undefined) return own;
  if (d.headingTitle) return d.headingTitle;
  return total === 1 ? chapterTitle : `${chapterTitle} – ${k + 1}`;
}

function sumWords(prep: Prep, body: number[]): number {
  let w = 0;
  for (const i of body) w += prep.words[i];
  return w;
}

function toScene(ctx: Ctx, d: SceneDraft, title: string): PlanScene {
  const { prep, rules } = ctx;
  let words = 0;
  let first = "";
  for (const i of d.body) {
    words += prep.words[i] + (rules.comments === "notes" ? prep.commentWords[i] : 0);
    if (first.length < FIRST_LINE_CHARS && !prep.brk[i] && prep.text[i]) {
      first = first ? `${first} ${prep.text[i]}` : prep.text[i];
    }
  }
  const chars = Array.from(first);
  const firstLine = chars.length > FIRST_LINE_CHARS ? `${chars.slice(0, FIRST_LINE_CHARS).join("").trimEnd()}…` : first;
  return { start: d.start, title, body: d.body, words, firstLine, flags: [] };
}

// ---------------------------------------------------------------------------
// Sanity flags (shown, never auto-fixed)

function median(values: number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function applyFlags(ctx: Ctx, chapters: PlanChapter[]): PlanFlag[] {
  const flags = new Set<PlanFlag>();
  const words = chapters.map((c) => c.words);
  const med = median(words);
  const total = words.reduce((a, b) => a + b, 0);
  const many = chapters.length >= 3;
  if (many && med < 150) flags.add("short-median");
  chapters.forEach((c, k) => {
    const f = new Set<PlanFlag>();
    if (c.words === 0 || (many && c.words < Math.min(100, med / 10))) f.add("very-short");
    if (many && med > 0 && c.words > 4 * med) f.add("very-long");
    if (looksLikeToc(ctx, c)) {
      f.add("looks-like-toc");
      flags.add("looks-like-toc");
    }
    if (k === 0 && chapters.length >= 4 && total > 0 && c.words > 0.3 * total) {
      f.add("first-chapter-heavy");
      flags.add("first-chapter-heavy");
    }
    c.flags = [...f];
    if (c.scenes.length > 1) {
      for (const s of c.scenes) if (s.words < VERY_SHORT_SCENE_WORDS) s.flags = ["very-short"];
    }
  });
  return [...flags];
}

/** ≥ 3 lines and ≥ 60% of them end in a page number or name a chapter. */
function looksLikeToc(ctx: Ctx, c: PlanChapter): boolean {
  let lines = 0;
  let hits = 0;
  for (const s of c.scenes) {
    for (const i of s.body) {
      const [l, h] = tocStats(ctx, i);
      lines += l;
      hits += h;
    }
  }
  return lines >= 3 && hits >= 0.6 * lines;
}

/** Cached per paragraph: re-splitting never re-runs the line patterns. */
function tocStats(ctx: Ctx, i: number): [number, number] {
  const cached = ctx.prep.tocStats[i];
  if (cached) return cached;
  let lines = 0;
  let hits = 0;
  // A long paragraph is prose, one line that is no TOC entry.
  if (ctx.prep.words[i] > LINE_WORDS * 2) {
    lines = 1;
  } else {
    for (const l of rawText(ctx.P[i]).split("\n")) {
      const t = normalizeLine(l);
      if (!t) continue;
      lines++;
      if (looksLikeTocLine(t) || matchChapterLine(t) !== null) hits++;
    }
  }
  const stats: [number, number] = [lines, hits];
  ctx.prep.tocStats[i] = stats;
  return stats;
}
