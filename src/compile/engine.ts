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
  TAbstractFile,
  TFile,
  normalizePath,
} from "obsidian";
import { t } from "../i18n";
import { appLanguage } from "../i18n/detect";
import type { MarkerSet } from "../lib/placeholders";
import { Project, isMultiScene } from "../projects/types";
import { chapterRuns, countedRuns } from "../outliner/outline";
import { readSceneMeta } from "../scenes/scene-meta";
import { sanitizeSegment } from "../settings/folders";
import { countWords } from "../lib/wordcount";
import { assembleManuscript } from "./assemble";
import {
  AuthorDetails,
  ZIP_MARKER,
  buildDocx,
  isOwnCompile,
  resolveManuscriptOptions,
  withZipComment,
} from "./docx";
import { COMPILE_MARKER, bytesFingerprint, isOwnText, stampText } from "./output-ownership";
import { CompileExcerpt, sameOutputName } from "./excerpt";
import { chapterHeadingLevel } from "./config";
import { buildEpub } from "./epub";
import { runPandoc } from "./pandoc";
import { pandocMetadataArgs } from "./pandoc-meta";
import { paragraphsLostToJoining } from "./preflight";
import { LINE_PARAGRAPHS_STEP } from "./steps";
import { CompileConfig, CompileScene } from "./types";

export interface CompileResult {
  /** Vault-relative path written, or absolute path for pandoc output. */
  outputPath: string;
  wordCountSource: string;
  /** Built-in Word and EPUB only: what didn't make it into the file as-is. */
  builtIn?: { unsupported: number; skippedImages: string[] };
  /** Word, PDF and EPUB only: paragraphs run together because the scenes have
   *  no blank lines between them (#104). Absent when there were none. */
  runTogether?: number;
}

export { assembleManuscript };

/**
 * Ownership marker on the first line of md/html compile output (stamped with a
 * fingerprint: see output-ownership.ts), so a later compile can tell "my
 * previous output, untouched — replace it" from a note the writer made or
 * edited (never silently destroyed). Invisible in rendered Markdown and in browsers.
 */
export { COMPILE_MARKER };

/** The compile output would overwrite a note Inkswell didn't produce. */
export class OutputExistsError extends Error {
  constructor(readonly path: string) {
    super(t("compile.error.outputExists", { path }));
  }
}

export interface CompileOptions {
  /** Replace even a marker-less existing file (the user confirmed; the caller
   *  is responsible for backing the displaced note up first). */
  allowOverwrite?: boolean;
  /** The vault's effective to-do markers (`markerSet(settings.listOverrides.markers)`);
   *  the shipped five when omitted. */
  markers?: MarkerSet;
  /** Settings `authorName` / `authorContact`, for the Word and EPUB title pages. */
  author?: AuthorDetails;
  /** Compile only these scenes, under their own file name (#112). A single-note
   *  book has no scenes to pick from and ignores it. */
  excerpt?: CompileExcerpt;
}

/** Load scene contents, assemble, render, and write. Returns the output path. */
export async function runCompile(
  app: App,
  project: Project,
  config: CompileConfig,
  opts: CompileOptions = {}
): Promise<CompileResult> {
  const excerpt = isMultiScene(project.draft) ? opts.excerpt : undefined;
  const scenes = await loadScenes(app, project, excerpt?.paths);
  const included = scenes.filter((s) => !s.omitted);
  if (included.length === 0) {
    // Shown to the writer in the "Compile failed" notice, so it's translated here.
    throw new Error(t("compile.error.noScenes"));
  }
  const manuscript = assembleManuscript(scenes, config, undefined, opts.markers);
  // Markdown and HTML keep a single line break; the other writers join the lines.
  const joins = config.format !== "md" && config.format !== "html";
  const lost =
    joins && !config.sceneSteps.some((s) => s.id === LINE_PARAGRAPHS_STEP)
      ? paragraphsLostToJoining(included.map((s) => s.contents), opts.markers)
      : 0;
  const runTogether = lost > 0 ? { runTogether: lost } : {};

  // Defense in depth: the panel sanitizes on input, but the config is
  // hand-editable frontmatter — a name containing "/" would resolve the output
  // to a SIBLING path (e.g. a scene file) instead of a note in the project folder.
  const fullName = sanitizeSegment(config.targetBasename) || "manuscript";
  const basename = excerpt ? sanitizeSegment(excerpt.basename) : fullName;
  // Our own previous output is replaced without asking, so a few chapters under
  // the manuscript's name would silently take the full manuscript's place.
  if (excerpt && (!basename || sameOutputName(basename, fullName))) {
    throw new Error(t("compile.chapters.sameName", { name: fullName }));
  }
  const indexFolder = folderOf(project.vaultPath);
  const base = normalizePath(indexFolder ? `${indexFolder}/${basename}` : basename);

  if (config.format === "md") {
    const path = `${base}.md`;
    await writeOutput(app, path, stampText(`${COMPILE_MARKER}\n${manuscript}`), opts);
    return { outputPath: path, wordCountSource: manuscript };
  }

  if (config.format === "html") {
    const html = await renderHtml(app, manuscript, project.vaultPath);
    const path = `${base}.html`;
    await writeOutput(app, path, stampText(html), opts);
    return { outputPath: path, wordCountSource: manuscript };
  }

  if (config.format === "docx") {
    const words = countWords(manuscript);
    // "END" closes the book, so chapters taken out of it don't get one.
    const partial = included.length < scenes.length;
    const options = resolveManuscriptOptions(
      partial ? { ...config.docx, endMarker: false } : config.docx,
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
      builtIn: { unsupported: built.unsupported, skippedImages: built.skippedImages },
      ...runTogether,
    };
  }

  // The Word byline (a pen name, when set) is the author of the e-book too.
  const author = config.docx?.byline?.trim() || opts.author?.name || "";

  if (config.format === "epub") {
    const { title } = project.draft;
    const cover = project.inkswell?.overview?.cover?.trim();
    const built = await buildEpub(
      manuscript,
      {
        title,
        author,
        language: config.epub?.language?.trim() || appLanguage(),
        // The file's own path: some chapters (#112) are a book of their own.
        identity: [base, title, author].join("\n"),
        chapterLevel: chapterHeadingLevel(config),
        cover,
      },
      // The cover is stored as a vault path, not as a link.
      (src) =>
        src === cover
          ? readBytes(app, app.vault.getAbstractFileByPath(src))
          : readImage(app, src, project.vaultPath)
    );
    const path = `${base}.epub`;
    await writeBinaryOutput(app, path, built.bytes, opts);
    return {
      outputPath: path,
      wordCountSource: manuscript,
      builtIn: { unsupported: built.unsupported, skippedImages: built.skippedImages },
      ...runTogether,
    };
  }

  // pandoc writes the file itself (Node fs). The same rule as the other formats
  // holds: an existing output that isn't provably our untouched previous one
  // throws OutputExistsError (the panel backs it up, then compiles again with
  // allowOverwrite); afterwards the new file is marked as ours.
  if (!config.pandoc) {
    throw new Error("Pandoc output selected but no pandoc options configured.");
  }
  const pandocPath = `${base}.${config.pandoc.extension}`;
  const existing = app.vault.getAbstractFileByPath(pandocPath);
  if (existing && !(existing instanceof TFile)) {
    throw new Error(t("compile.error.folderExists", { path: pandocPath }));
  }
  if (existing instanceof TFile && !opts.allowOverwrite) {
    const current = new Uint8Array(await app.vault.readBinary(existing));
    if (!isOwnCompile(current) && recordedOutput(app, pandocPath) !== bytesFingerprint(current)) {
      throw new OutputExistsError(pandocPath);
    }
  }
  // An EPUB needs the book's title and author, or readers list it as untitled.
  const meta = pandocMetadataArgs(
    config.pandoc.to,
    { title: project.draft.title, author },
    config.pandoc.extraArgs
  );
  const outputPath = await runPandoc(app, manuscript, base, {
    ...config.pandoc,
    extraArgs: [...meta, ...config.pandoc.extraArgs],
  });
  await markPandocOutput(app, pandocPath);
  return { outputPath, wordCountSource: manuscript, ...runTogether };
}

/** Per-device record of the bytes a pandoc compile wrote, for outputs that
 *  can't carry a mark of their own (PDF). Device-local on purpose: the file
 *  itself is the shared state, and an unknown record only means "ask once". */
const outputKey = (app: App, path: string): string =>
  `inkswell-compile-output:${app.vault.getName()}:${path}`;

function recordedOutput(app: App, path: string): string | null {
  try {
    return window.localStorage.getItem(outputKey(app, path));
  } catch {
    return null;
  }
}

/** Mark a fresh pandoc output as ours: a ZIP (docx, epub, odt) gets the archive
 *  comment built-in Word uses; anything else gets this device's fingerprint record. */
async function markPandocOutput(app: App, path: string): Promise<void> {
  const adapter = app.vault.adapter;
  const bytes = new Uint8Array(await adapter.readBinary(path));
  const stamped = withZipComment(bytes, ZIP_MARKER);
  if (stamped) {
    const data = stamped.buffer.slice(stamped.byteOffset, stamped.byteOffset + stamped.byteLength) as ArrayBuffer;
    await adapter.writeBinary(path, data);
    return;
  }
  try {
    window.localStorage.setItem(outputKey(app, path), bytesFingerprint(bytes));
  } catch {
    /* no record: the next compile asks once */
  }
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
    if (!opts.allowOverwrite && !isOwnText(await app.vault.read(existing))) {
      throw new OutputExistsError(path);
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
 * Binary twin of {@link writeOutput}, for the built-in .docx and .epub. Our own previous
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
  return readBytes(
    app,
    app.metadataCache.getFirstLinkpathDest(link, sourcePath) ??
      app.vault.getAbstractFileByPath(normalizePath(link))
  );
}

async function readBytes(app: App, file: TAbstractFile | null): Promise<Uint8Array | null> {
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

/**
 * The book's scenes in order, archived and missing ones left out. With `only`,
 * the other scenes are still listed but `omitted` (and not read), because
 * chapter numbers are worked out over the whole book.
 */
async function loadScenes(app: App, project: Project, only?: ReadonlySet<string>): Promise<CompileScene[]> {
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
    const omitted = only !== undefined && !only.has(file.path);
    const contents = omitted ? "" : await app.vault.cachedRead(file);
    out.push({
      title: scene.title,
      indent: scene.indent,
      contents,
      chapter: chapters[i],
      ...(starts.has(i) ? { chapterStart: true } : {}),
      ...(omitted ? { omitted: true } : {}),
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
