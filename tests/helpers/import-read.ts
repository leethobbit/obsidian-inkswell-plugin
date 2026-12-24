/**
 * Small builders for importer tests: ReadResults and ImportPlans constructed
 * directly (no file parsing), so the renderer and the never-drops-prose check
 * can be tested on exactly the shapes the readers and the splitter produce.
 */
import { inlineImageKey, refImageKey } from "../../src/import/md-read";
import type {
  ImportPlan,
  ImportRun,
  ImportTextRun,
  PlanChapter,
  PlanScene,
  PlanSegment,
  ReadImage,
  ReadResult,
  SourcePara,
  SplitRules,
} from "../../src/import/types";

export const RULES: SplitRules = {
  chapters: { by: "heading", level: 1 },
  acts: { by: "none" },
  splitScenes: true,
  blankLineBreaks: false,
  comments: "notes",
};

/** Text run shorthand: `t("x", "bold", "italic")`. */
export function t(text: string, ...flags: (keyof Omit<ImportTextRun, "text" | "href">)[]): ImportTextRun {
  const run: ImportTextRun = { text };
  for (const f of flags) run[f] = true;
  return run;
}

export function para(runs: ImportRun[] | string, more: Partial<SourcePara> = {}): SourcePara {
  const list = typeof runs === "string" ? [{ text: runs }] : runs;
  const empty = !list.some((r) => ("text" in r ? r.text.replace(/[\s\u00a0]/g, "") : "image" in r));
  return { kind: "para", runs: list, role: null, empty, ...more };
}

export function image(name: string, mime = "image/png"): ReadImage {
  return { name, mime, data: new Uint8Array([1, 2, 3]) };
}

export function docxRead(paras: SourcePara[], extra: Partial<ReadResult> = {}): ReadResult {
  return {
    from: "docx",
    paras,
    notes: new Map(),
    comments: new Map(),
    images: new Map(),
    meta: {},
    omissions: { deletedWords: 0, acceptedInsertions: 0, headerFooterWords: 0, hiddenWords: 0, unsupportedImages: [] },
    ...extra,
  };
}

export function scene(body: number[], title = "Scene", start = body[0] ?? 0): PlanScene {
  return { start, title, body, words: 0, firstLine: "", flags: [] };
}

export function chapter(title: string, start: number, scenes: PlanScene[]): PlanChapter {
  return { start, title, scenes, words: 0, flags: [] };
}

export function segment(body: number[], more: Partial<PlanSegment> = {}): PlanSegment {
  return {
    start: body[0] ?? 0,
    body,
    kind: "other",
    title: "Opening",
    action: "skip",
    position: "front",
    words: 0,
    ...more,
  };
}

export function planOf(chapters: PlanChapter[], extra: Partial<ImportPlan> = {}): ImportPlan {
  return {
    rules: RULES,
    detected: { headingLevels: [], chapterLines: 0, pageBreaks: 0, sceneBreaks: 0, blankGaps: 0 },
    acts: [],
    opening: [],
    chapters,
    segments: [],
    flags: [],
    droppedEmptyScenes: 0,
    words: 0,
    ...extra,
  };
}

/** One chapter holding one scene of every paragraph: the simplest plan over a read. */
export function onePlan(read: ReadResult, extra: Partial<ImportPlan> = {}): ImportPlan {
  const body = read.paras.map((_, i) => i);
  return planOf([chapter("Chapter", 0, [scene(body)])], extra);
}

const DATA_INLINE_RE = /!\[[^\]\n]*\]\(\s*<?data:[^)>\s]*>?\s*\)/g;
const DATA_REF_RE = /!\[([^\]\n]*)\](?:\[([^\]\n]*)\])?(?!\()/g;
const DATA_DEF_RE = /^ {0,3}\[([^\]\n]+)\]:[ \t]*<?data:/gm;

/**
 * A minimal Markdown "reader" for tests: blocks separated by blank lines,
 * each a paragraph with its source offsets; ATX headings carry their level
 * and, like the real reader's, runs without the `#`s;
 * data-URI images (inline, or by reference to a data definition) become
 * image runs keyed like the real reader's (`data@<offset>`, `ref:<label>`),
 * decoded into `images` as `image-1.png`, `image-2.png`… in source order.
 */
export function mdRead(source: string): ReadResult {
  const paras: SourcePara[] = [];
  const images = new Map<string, ReadImage>();
  const labels = new Set<string>();
  DATA_DEF_RE.lastIndex = 0;
  for (let m = DATA_DEF_RE.exec(source); m; m = DATA_DEF_RE.exec(source)) labels.add(m[1].toLowerCase());
  const add = (key: string): void => {
    if (!images.has(key)) images.set(key, image(`image-${images.size + 1}.png`));
  };
  const re = /[^\n]+(?:\n(?![ \t\r]*(?:\n|$))[^\n]*)*/g;
  for (let m = re.exec(source); m; m = re.exec(source)) {
    let block = m[0];
    let end = m.index + block.length;
    if (block.endsWith("\r")) {
      block = block.slice(0, -1);
      end--;
    }
    if (!block.trim()) continue;
    const heading = /^(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/.exec(block);
    const runs: ImportRun[] = [{ text: heading ? heading[2] : block }];
    const found: { at: number; key: string }[] = [];
    DATA_INLINE_RE.lastIndex = 0;
    for (let d = DATA_INLINE_RE.exec(block); d; d = DATA_INLINE_RE.exec(block)) {
      found.push({ at: d.index, key: inlineImageKey(m.index + d.index) });
    }
    DATA_REF_RE.lastIndex = 0;
    for (let d = DATA_REF_RE.exec(block); d; d = DATA_REF_RE.exec(block)) {
      const label = d[2] || d[1];
      if (labels.has(label.toLowerCase())) found.push({ at: d.index, key: refImageKey(label) });
    }
    for (const f of found.sort((a, b) => a.at - b.at)) {
      add(f.key);
      runs.push({ image: f.key });
    }
    paras.push({
      kind: "para",
      runs,
      role: null,
      empty: false,
      src: [m.index, end],
      ...(heading ? { level: heading[1].length } : {}),
    });
  }
  return { ...docxRead(paras), from: "md", images, source };
}
