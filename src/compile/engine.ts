/**
 * Compile engine.
 *
 * `assembleManuscript` is the pure core (no Obsidian) — gather → scene steps →
 * join → manuscript steps → string — and is what the unit tests exercise.
 * `runCompile` is the I/O wrapper that loads scene contents, renders the output
 * format, and writes the result.
 */

import {
  App,
  Component,
  FileSystemAdapter,
  MarkdownRenderer,
  TFile,
  normalizePath,
} from "obsidian";
import { t } from "../i18n";
import type { MarkerSet } from "../lib/placeholders";
import { Project, isMultiScene } from "../projects/types";
import { chapterRuns, countedRuns } from "../outliner/outline";
import { readSceneMeta } from "../scenes/scene-meta";
import { sanitizeSegment } from "../settings/folders";
import { countWords } from "../lib/wordcount";
import { assembleManuscript } from "./assemble";
import { AuthorDetails, buildDocx, isOwnCompile, resolveManuscriptOptions } from "./docx";
import { runPandoc } from "./pandoc";
import { pandocMetadataArgs } from "./pandoc-meta";
import { CompileConfig, CompileScene } from "./types";

export interface CompileResult {
  /** Vault-relative path written, or absolute path for pandoc output. */
  outputPath: string;
  wordCountSource: string;
  /** Built-in Word only: what didn't make it into the document as-is. */
  docx?: { unsupported: number; skippedImages: string[] };
}

export { assembleManuscript };

/**
 * Ownership marker stamped on the first line of md/html compile output, so a
 * later compile can distinguish "my previous output — replace it" from a
 * hand-written note that happens to share the configured name (which must
 * never be silently destroyed). Invisible in rendered Markdown and in browsers.
 */
export const COMPILE_MARKER = "<!-- inkswell:compile -->";

/** The compile output would overwrite a note Inkswell didn't produce. */
export class OutputExistsError extends Error {
  constructor(readonly path: string) {
    super(
      `"${path}" already exists and doesn't look like a previous Inkswell compile. ` +
        `Rename the output (Publish → Compile → Output file name) or confirm the overwrite there.`
    );
  }
}

export interface CompileOptions {
  /** Replace even a marker-less existing file (the user confirmed; the caller
   *  is responsible for backing the displaced note up first). */
  allowOverwrite?: boolean;
  /** The vault's effective to-do markers (`markerSet(settings.listOverrides.markers)`);
   *  the shipped five when omitted. */
  markers?: MarkerSet;
  /** Settings `authorName` / `authorContact`, for the built-in Word title page. */
  author?: AuthorDetails;
}

/** Load scene contents, assemble, render, and write. Returns the output path. */
export async function runCompile(
  app: App,
  project: Project,
  config: CompileConfig,
  opts: CompileOptions = {}
): Promise<CompileResult> {
  const scenes = await loadScenes(app, project);
  if (scenes.length === 0) {
    // Shown to the writer in the "Compile failed" notice, so it's translated here.
    throw new Error(t("compile.error.noScenes"));
  }
  const manuscript = assembleManuscript(scenes, config, undefined, opts.markers);

  // Defense in depth: the panel sanitizes on input, but the config is
  // hand-editable frontmatter — a name containing "/" would resolve the output
  // to a SIBLING path (e.g. a scene file) instead of a note in the project folder.
  const basename = sanitizeSegment(config.targetBasename) || "manuscript";
  const indexFolder = folderOf(project.vaultPath);
  const base = normalizePath(indexFolder ? `${indexFolder}/${basename}` : basename);

  if (config.format === "md") {
    const path = `${base}.md`;
    await writeOutput(app, path, `${COMPILE_MARKER}\n${manuscript}`, opts);
    return { outputPath: path, wordCountSource: manuscript };
  }

  if (config.format === "html") {
    const html = await renderHtml(app, manuscript, project.vaultPath);
    const path = `${base}.html`;
    await writeOutput(app, path, html, opts);
    return { outputPath: path, wordCountSource: manuscript };
  }

  if (config.format === "docx") {
    const words = countWords(manuscript);
    const options = resolveManuscriptOptions(
      config.docx,
      opts.author ?? { name: "", contact: "" },
      project.draft.title,
      words
    );
    const built = await buildDocx(manuscript, options, words, (src) =>
      readImage(app, src, project.vaultPath)
    );
    const path = `${base}.docx`;
    await writeBinaryOutput(app, path, built.bytes, opts);
    return {
      outputPath: path,
      wordCountSource: manuscript,
      docx: { unsupported: built.unsupported, skippedImages: built.skippedImages },
    };
  }

  // pandoc — writes binary output itself (docx/pdf/epub, never .md), so the
  // vault-note overwrite guard doesn't apply on this path.
  if (!config.pandoc) {
    throw new Error("Pandoc output selected but no pandoc options configured.");
  }
  // An EPUB needs the book's title and author, or readers list it as untitled.
  // The Word byline (a pen name, when set) is the author here too.
  const meta = pandocMetadataArgs(
    config.pandoc.to,
    {
      title: project.draft.title,
      author: config.docx?.byline?.trim() || opts.author?.name || "",
    },
    config.pandoc.extraArgs
  );
  const outputPath = await runPandoc(app, manuscript, base, {
    ...config.pandoc,
    extraArgs: [...meta, ...config.pandoc.extraArgs],
  });
  return { outputPath, wordCountSource: manuscript };
}

/**
 * Write compile output through the vault API (NOT `adapter.write`) so the file
 * shows up in Obsidian's file index and metadata cache immediately. An existing
 * file is replaced ONLY when it carries the compile marker (it's our previous
 * output) or the caller explicitly allowed the overwrite after confirmation —
 * a hand-written note at the configured path throws instead of being destroyed.
 */
async function writeOutput(
  app: App,
  path: string,
  content: string,
  opts: CompileOptions
): Promise<TFile> {
  const existing = app.vault.getAbstractFileByPath(path);
  if (existing instanceof TFile) {
    if (!opts.allowOverwrite) {
      const head = (await app.vault.cachedRead(existing)).slice(0, 300);
      if (!head.includes("inkswell:compile")) throw new OutputExistsError(path);
    }
    await app.vault.modify(existing, content);
    return existing;
  }
  if (existing) {
    throw new Error(t("compile.error.folderExists", { path }));
  }
  return app.vault.create(path, content);
}

/**
 * Binary twin of {@link writeOutput}, for the built-in .docx. Our own previous
 * output carries the ZIP-comment marker and is replaced silently; anything
 * else (a file the writer made, or our output re-saved in Word, which drops the
 * comment — so their Word edits are at stake) throws {@link OutputExistsError}.
 * Uses the Vault API, so it works on mobile too.
 */
async function writeBinaryOutput(
  app: App,
  path: string,
  bytes: Uint8Array,
  opts: CompileOptions
): Promise<TFile> {
  const data = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const existing = app.vault.getAbstractFileByPath(path);
  if (existing instanceof TFile) {
    if (!opts.allowOverwrite) {
      const current = new Uint8Array(await app.vault.readBinary(existing));
      if (!isOwnCompile(current)) throw new OutputExistsError(path);
    }
    await app.vault.modifyBinary(existing, data);
    return existing;
  }
  if (existing) {
    throw new Error(t("compile.error.folderExists", { path }));
  }
  return app.vault.createBinary(path, data);
}

/**
 * Bytes of an image a manuscript references (`![](src)`, as `flatten-links`
 * leaves it): resolved like an Obsidian link from the project index, then as a
 * vault path. Remote URLs are never fetched — Inkswell makes no network calls.
 */
async function readImage(app: App, src: string, sourcePath: string): Promise<Uint8Array | null> {
  if (/^[a-z][a-z0-9+.-]*:/i.test(src)) return null; // http:, https:, data:, app: …
  let link = src;
  try {
    link = decodeURI(src);
  } catch {
    /* keep it raw */
  }
  const file =
    app.metadataCache.getFirstLinkpathDest(link, sourcePath) ??
    app.vault.getAbstractFileByPath(normalizePath(link));
  if (!(file instanceof TFile)) return null;
  try {
    return new Uint8Array(await app.vault.readBinary(file));
  } catch {
    return null;
  }
}

/**
 * A multi-scene book's chapters as compile sees them: each scene's file and
 * `chapter`, and the chapter runs once archived scenes are left out. Chapter
 * boundaries come from the outline's runs, not from the chapter string alone:
 * two same-named chapters side by side are still two (#58). The runs are worked
 * out on every scene first, so archiving a chapter's first scene moves its
 * heading to the next one, and archiving the scene that anchors a chapter
 * doesn't merge it into a same-named neighbour.
 */
function chapterLayout(app: App, project: Project) {
  const files = project.scenes.map((scene) => {
    const f = scene.path ? app.vault.getAbstractFileByPath(scene.path) : null;
    return f instanceof TFile ? f : null;
  });
  const chapters = files.map((f) => (f ? readSceneMeta(app, f).chapter : undefined));
  const all = chapterRuns(
    project.scenes.map((s, i) => ({ title: s.title, chapter: chapters[i] })),
    project.inkswell?.chapters
  ).runs;
  const archived = (i: number) => project.scenes[i].inactive === true;
  return { files, chapters, runs: countedRuns(all, archived), archived };
}

/**
 * The chapter titles a compile heads, in manuscript order (the Compile panel's
 * numbering preview). Empty for a single-note book.
 */
export function compiledChapterTitles(app: App, project: Project): string[] {
  if (!isMultiScene(project.draft)) return [];
  const { files, runs } = chapterLayout(app, project);
  // A chapter whose scenes are all missing files never reaches the manuscript.
  return runs.filter((r) => r.indices.some((i) => files[i])).map((r) => r.title);
}

async function loadScenes(app: App, project: Project): Promise<CompileScene[]> {
  if (!isMultiScene(project.draft)) {
    const file = app.vault.getAbstractFileByPath(project.vaultPath);
    if (!(file instanceof TFile)) return [];
    const contents = await app.vault.cachedRead(file);
    return [{ title: project.draft.title, indent: 0, contents }];
  }

  const { files, chapters, runs, archived } = chapterLayout(app, project);
  const starts = new Set(runs.map((r) => r.indices[0]));

  const out: CompileScene[] = [];
  for (const [i, scene] of project.scenes.entries()) {
    if (archived(i)) continue;
    const file = files[i];
    if (!file) continue; // missing scene file — skip
    const contents = await app.vault.cachedRead(file);
    out.push({
      title: scene.title,
      indent: scene.indent,
      contents,
      chapter: chapters[i],
      ...(starts.has(i) ? { chapterStart: true } : {}),
    });
  }
  return out;
}

/** Render markdown to a standalone HTML document using Obsidian's renderer. */
async function renderHtml(
  app: App,
  markdown: string,
  sourcePath: string
): Promise<string> {
  const component = new Component();
  const container = createDiv();
  try {
    await MarkdownRenderer.render(app, markdown, container, sourcePath, component);
    // innerHTML READ off a detached element, never a write to the live DOM:
    // it serializes MarkdownRenderer's already-sanitized output into the
    // exported HTML string. Not an injection sink.
    const body = container.innerHTML;
    // The compile marker rides in the head slice so writeOutput can recognize
    // this file as a previous compile on the next run.
    return `<!doctype html>\n${COMPILE_MARKER}\n<html>\n<head>\n<meta charset="utf-8">\n</head>\n<body>\n${body}\n</body>\n</html>\n`;
  } finally {
    component.unload();
  }
}

function folderOf(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i);
}

/** True when the vault is on a real filesystem (required for pandoc). */
export function vaultHasFilesystem(app: App): boolean {
  return app.vault.adapter instanceof FileSystemAdapter;
}
