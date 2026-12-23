/**
 * Where an import's files go (pure, Obsidian-free): titles → file names, names
 * unique within the import, the book's folder, and every path a run creates, in
 * creation order (plan docs/plans/2026-12-docx-import.md §6.7, §7 D2/D4/D5).
 *
 * Nothing here looks at the vault: the folder choice takes a `taken`
 * predicate, and import-io checks every path this returns against the vault
 * (case-insensitively) before the first write.
 *
 * Vault text is never localized (AGENTS.md): names come from the source, the
 * duplicate suffix is numeric (" 2"), and the few fixed names are English.
 */

import { joinPath, sanitizeSegment } from "../settings/folders";
import type { ImportPlan, PlanScene } from "./types";

/** Basename of the note holding skipped front/back matter and the import's counts (D7). */
export const IMPORT_NOTES_NAME = "Import notes";
/** Subfolder of the book folder that copied images go into (decision 6). */
export const IMAGES_FOLDER = "Images";
/** File names are cut to about this many characters (Windows path limits). */
export const MAX_NAME_LENGTH = 100;

// Device names Windows refuses as a file name, alone or before a first dot.
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?=$|\s*\.)/i;

/** Text with control characters turned into spaces and whitespace runs collapsed. */
export function collapseWhitespace(text: string): string {
  let out = "";
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    out += code < 32 || code === 127 ? " " : ch;
  }
  return out.replace(/\s+/g, " ").trim();
}

/**
 * A title as a file name (§6.7): `\s*:\s*` → " - ", `[`/`]` → `(`/`)`, `#^|`
 * removed (links break on them), then `sanitizeSegment`, NFC, cut at
 * {@link MAX_NAME_LENGTH}. Windows device names (`Con`, `Aux`…) get a `_`.
 * Returns "" when no letter or digit is left (`***`, `§`): callers fall back
 * to a numbered name.
 */
export function fileNameFor(title: string, max = MAX_NAME_LENGTH): string {
  let name = collapseWhitespace(title.normalize("NFC"))
    .replace(/\s*:\s*/g, " - ")
    .replace(/\[/g, "(")
    .replace(/\]/g, ")")
    .replace(/[#^|]/g, "");
  name = sanitizeSegment(collapseWhitespace(name));
  const chars = Array.from(name);
  if (chars.length > max) name = sanitizeSegment(chars.slice(0, max).join(""));
  name = name.replace(WINDOWS_RESERVED, "$1_");
  return /[\p{L}\p{N}]/u.test(name) ? name.normalize("NFC") : "";
}

/** File systems on Windows and macOS fold case: names are compared folded. */
export const foldName = (name: string): string => name.normalize("NFC").toLowerCase();

/**
 * Names claimed in one folder, compared case-insensitively. A clash gets " 2",
 * " 3"… before the extension (the snapshot naming rule).
 */
export class NameClaims {
  private taken = new Set<string>();

  constructor(initial: Iterable<string> = []) {
    for (const name of initial) this.taken.add(foldName(name));
  }

  has(fileName: string): boolean {
    return this.taken.has(foldName(fileName));
  }

  /** Claim `stem` + `ext` (ext with its dot, or ""), suffixed when taken. Returns the stem used. */
  claim(stem: string, ext = ""): string {
    for (let n = 1; ; n++) {
      const candidate = n === 1 ? stem : `${stem} ${n}`;
      const key = foldName(candidate + ext);
      if (this.taken.has(key)) continue;
      this.taken.add(key);
      return candidate;
    }
  }
}

/**
 * The book's folder: `<base>/<name>`, or `<name> 2`, `<name> 3`… when `taken`
 * says the path is in use (D2: never write into an existing folder).
 */
export function chooseBookFolder(baseFolder: string, name: string, taken: (path: string) => boolean): string {
  for (let n = 1; ; n++) {
    const candidate = joinPath(baseFolder, n === 1 ? name : `${name} ${n}`);
    if (!taken(candidate)) return candidate;
  }
}

/**
 * A scene folder setting made safe: each segment sanitized (so `..` can't
 * climb out of the book folder), "" or "/" meaning the book folder itself.
 */
export function cleanSceneFolder(sceneFolder: string): string {
  const parts = sceneFolder
    .split(/[\\/]+/)
    .map((p) => sanitizeSegment(p))
    .filter(Boolean);
  return parts.length ? parts.join("/") : "/";
}

/** A scene of the plan, placed: its note's name is its title in `longform.scenes`. */
export interface PlannedScene {
  scene: PlanScene;
  /** The note's basename, which is the scene's title in the index. */
  title: string;
  path: string;
  /** Index into {@link ImportPaths.chapters}; absent for a chapterless scene. */
  chapter?: number;
}

/** A populated chapter, manuscript order: written to `inkswell.chapters` with its anchor. */
export interface PlannedChapter {
  /** Verbatim (whitespace collapsed), e.g. "Chapter 1: Salt"; never a file name. */
  title: string;
  /** Index into {@link ImportPaths.acts}. */
  act?: number;
  /** Title of the chapter's first scene (`firstScene`, gotcha 21). */
  firstScene: string;
}

export interface PlannedImage {
  key: string;
  path: string;
}

export interface ImportPaths {
  /** Index basename and `longform.title` (createProject's rule: the sanitized title). */
  name: string;
  folder: string;
  /** `longform.sceneFolder`: relative to the book folder, "/" = the book folder. */
  sceneFolderSetting: string;
  /** Vault path of the scene folder. */
  sceneFolder: string;
  index: string;
  importNotes: string;
  imagesFolder: string;
  /** Folders a run creates inside the book folder, the book folder first. */
  folders: string[];
  scenes: PlannedScene[];
  chapters: PlannedChapter[];
  /** Act titles, `ImportPlan.acts` order. */
  acts: string[];
  images: PlannedImage[];
  /** Every file a run may create, in creation order (D5): scenes, images, Import notes, index LAST. */
  files: string[];
}

export interface PathInput {
  plan: ImportPlan;
  title: string;
  /** The book's folder (from {@link chooseBookFolder}, after the vault check). */
  folder: string;
  /** Scene folder setting, relative to the book folder ("/" or "" = the book folder). */
  sceneFolder: string;
  /** `ReadResult.images` as key → file name. */
  images?: Iterable<{ key: string; name: string }>;
}

/** Scenes in manuscript order with the chapter each sits in (undefined = chapterless). */
export function scenesInOrder(plan: ImportPlan): { scene: PlanScene; chapter?: number }[] {
  const out: { scene: PlanScene; chapter?: number }[] = [];
  const covered = new Set<number>();
  const cover = (s: PlanScene) => s.body.forEach((i) => covered.add(i));
  for (const s of plan.opening) cover(s);
  plan.chapters.forEach((c) => c.scenes.forEach(cover));

  // A kept segment the splitter didn't turn into a scene would be lost (D7):
  // it becomes a chapterless scene at its end of the book.
  const kept = (position: "front" | "back") =>
    plan.segments
      .filter((g) => g.action === "keep" && g.position === position && g.body.some((i) => !covered.has(i)))
      .map((g): PlanScene => ({ start: g.start, title: g.title, body: g.body, words: g.words, firstLine: "", flags: [] }));

  for (const scene of [...kept("front"), ...plan.opening]) out.push({ scene });
  plan.chapters.forEach((c, chapter) => c.scenes.forEach((scene) => out.push({ scene, chapter })));
  for (const scene of kept("back")) out.push({ scene });
  return out;
}

/** Split a file name into stem and extension (with its dot); no dot → no extension. */
function splitExt(name: string): { stem: string; ext: string } {
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || dot === name.length - 1) return { stem: name, ext: "" };
  return { stem: name.slice(0, dot), ext: name.slice(dot).toLowerCase() };
}

/**
 * Every path an import writes, from the plan. Pure and deterministic, so the
 * preview can show it and the run creates exactly it. Throws only on a title
 * that leaves no file name (callers check {@link fileNameFor} first).
 */
export function planImportPaths(input: PathInput): ImportPaths {
  const name = fileNameFor(input.title);
  if (!name) throw new Error("Import title leaves no file name");
  const folder = input.folder;
  const sceneFolderSetting = cleanSceneFolder(input.sceneFolder);
  const sceneFolder = sceneFolderSetting === "/" ? folder : joinPath(folder, sceneFolderSetting);
  const index = joinPath(folder, `${name}.md`);
  const importNotes = joinPath(folder, `${IMPORT_NOTES_NAME}.md`);
  const imagesFolder = joinPath(folder, IMAGES_FOLDER);

  // Scene names are unique in their folder; when that is the book folder, the
  // index and Import notes are in it too (claimed first, so a scene yields).
  const sceneNames = new NameClaims(sceneFolder === folder ? [`${name}.md`, `${IMPORT_NOTES_NAME}.md`] : []);

  const chapterTitle = (i: number): string => collapseWhitespace(input.plan.chapters[i].title) || `Chapter ${i + 1}`;
  const acts = input.plan.acts.map((a, i) => collapseWhitespace(a.title) || `Part ${i + 1}`);

  const scenes: PlannedScene[] = [];
  const chapters: PlannedChapter[] = [];
  const chapterSlot = new Map<number, number>();
  scenesInOrder(input.plan).forEach(({ scene, chapter }, i) => {
    const stem = fileNameFor(scene.title) || `Scene ${i + 1}`;
    const title = sceneNames.claim(stem, ".md");
    const planned: PlannedScene = { scene, title, path: joinPath(sceneFolder, `${title}.md`) };
    if (chapter !== undefined) {
      let slot = chapterSlot.get(chapter);
      if (slot === undefined) {
        slot = chapters.length;
        chapterSlot.set(chapter, slot);
        const act = input.plan.chapters[chapter].act;
        chapters.push({
          title: chapterTitle(chapter),
          ...(act !== undefined && act >= 0 && act < acts.length ? { act } : {}),
          firstScene: title,
        });
      }
      planned.chapter = slot;
    }
    scenes.push(planned);
  });

  const imageNames = new NameClaims();
  const images: PlannedImage[] = [];
  let n = 0;
  for (const img of input.images ?? []) {
    n++;
    const { stem, ext } = splitExt(img.name);
    const safeStem = fileNameFor(stem) || `image-${n}`;
    const used = imageNames.claim(safeStem, ext);
    images.push({ key: img.key, path: joinPath(imagesFolder, `${used}${ext}`) });
  }

  const folders = [folder];
  if (sceneFolder !== folder) {
    // Every level of a nested scene folder ("Drafts/One"), parents first.
    const parts = sceneFolderSetting.split("/");
    for (let i = 1; i <= parts.length; i++) folders.push(joinPath(folder, parts.slice(0, i).join("/")));
  }
  if (images.length) folders.push(imagesFolder);

  return {
    name,
    folder,
    sceneFolderSetting,
    sceneFolder,
    index,
    importNotes,
    imagesFolder,
    folders: [...new Set(folders)],
    scenes,
    chapters,
    acts,
    images,
    files: [...scenes.map((s) => s.path), ...images.map((i) => i.path), importNotes, index],
  };
}

/** The first path two entries share, compared case-insensitively, or null (D4: the plan against itself). */
export function firstClash(paths: readonly string[]): string | null {
  const seen = new Set<string>();
  for (const p of paths) {
    const key = foldName(p);
    if (seen.has(key)) return p;
    seen.add(key);
  }
  return null;
}
