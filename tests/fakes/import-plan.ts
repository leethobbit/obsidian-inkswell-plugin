/**
 * ImportPlan fixtures for the importer's writer tests (import-io, Remove,
 * the journal): a plan built from a readable spec, one paragraph per scene,
 * plus a stand-in renderer (the real one is built in parallel) that turns a
 * scene's paragraphs into their text and `{img:key}` into an embed.
 */
import type { RenderScene } from "../../src/import/import-io";
import type {
  ImportPlan,
  PlanScene,
  ReadImage,
  ReadOmissions,
  ReadResult,
  SegmentKind,
  SplitRules,
} from "../../src/import/types";

export interface SceneSpec {
  title: string;
  text: string;
}

export interface ChapterSpec {
  title: string;
  act?: number;
  scenes: SceneSpec[];
}

export interface SegmentSpec {
  title: string;
  kind: SegmentKind;
  position: "front" | "back";
  text: string;
  action?: "keep" | "skip";
}

export interface PlanSpec {
  acts?: string[];
  opening?: SceneSpec[];
  chapters: ChapterSpec[];
  segments?: SegmentSpec[];
  rules?: Partial<SplitRules>;
}

export const DEFAULT_RULES: SplitRules = {
  chapters: { by: "heading", level: 1 },
  acts: { by: "none" },
  splitScenes: true,
  blankLineBreaks: false,
  comments: "notes",
};

export const NO_OMISSIONS: ReadOmissions = {
  deletedWords: 0,
  acceptedInsertions: 0,
  headerFooterWords: 0,
  hiddenWords: 0,
  unsupportedImages: [],
};

const words = (text: string): number => text.split(/\s+/).filter(Boolean).length;

export interface BuiltPlan {
  plan: ImportPlan;
  /** Paragraph index → its text. */
  texts: string[];
  render: RenderScene;
}

export function buildPlan(spec: PlanSpec): BuiltPlan {
  const texts: string[] = [];
  const para = (text: string): number => texts.push(text) - 1;
  const scene = (s: SceneSpec): PlanScene => {
    const i = para(s.text);
    return { start: i, title: s.title, body: [i], words: words(s.text), firstLine: s.text.slice(0, 80), flags: [] };
  };
  const segments = (spec.segments ?? []).map((g) => {
    const i = para(g.text);
    return { start: i, body: [i], kind: g.kind, title: g.title, action: g.action ?? "skip", position: g.position, words: words(g.text) };
  });
  const opening = (spec.opening ?? []).map(scene);
  const chapters = spec.chapters.map((c) => {
    const scenes = c.scenes.map(scene);
    return {
      start: scenes[0]?.start ?? 0,
      title: c.title,
      ...(c.act !== undefined ? { act: c.act } : {}),
      scenes,
      words: scenes.reduce((n, s) => n + s.words, 0),
      flags: [],
    };
  });
  const acts = (spec.acts ?? []).map((title) => ({ start: 0, title }));
  const plan: ImportPlan = {
    rules: { ...DEFAULT_RULES, ...spec.rules },
    detected: { headingLevels: [], chapterLines: 0, pageBreaks: 0, sceneBreaks: 0, blankGaps: 0 },
    acts,
    opening,
    chapters,
    segments,
    flags: [],
    droppedEmptyScenes: 0,
    words: [...opening, ...chapters.flatMap((c) => c.scenes)].reduce((n, s) => n + s.words, 0),
  };
  const render: RenderScene = (body, options) => ({
    markdown:
      body
        .map((i) => texts[i].replace(/\{img:([^}]+)\}/g, (_m, key: string) => `![[${options.imageLink(key)}]]`))
        .join("\n\n") + "\n",
    omittedComments: 0,
  });
  return { plan, texts, render };
}

export function readResult(images: Record<string, ReadImage> = {}): Pick<ReadResult, "from" | "images" | "omissions"> {
  return { from: "docx", images: new Map(Object.entries(images)), omissions: NO_OMISSIONS };
}

/** A three-chapter novel in two parts; chapters 2 and 3 share a POV title (gotcha 21). */
export function sampleSpec(): PlanSpec {
  return {
    acts: ["Part One", "Part Two"],
    opening: [{ title: "Opening", text: "A dedication for the harbor." }],
    chapters: [
      {
        title: "Chapter 1: Salt",
        act: 0,
        scenes: [
          { title: "Chapter 1: Salt – 1", text: "She didn't look back." },
          { title: "Chapter 1: Salt – 2", text: "By noon the harbor was empty." },
        ],
      },
      { title: "Anna", act: 1, scenes: [{ title: "Anna", text: "Anna woke early." }] },
      { title: "Anna", act: 1, scenes: [{ title: "Anna", text: "Anna slept late." }] },
    ],
    segments: [
      { title: "Contents", kind: "contents", position: "front", text: "Chapter 1 ... 3" },
      { title: "Acknowledgments", kind: "back-matter", position: "back", text: "Thanks to everyone." },
    ],
  };
}
