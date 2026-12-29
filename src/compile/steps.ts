/**
 * Built-in compile steps and the registry the compile UI/engine resolve against.
 *
 * Add a step here and register it in {@link STEP_REGISTRY} to make it available;
 * see AGENTS.md "Adding a compile step".
 */

import { splitFrontmatter, stripFrontmatter as stripLeadingFrontmatter } from "../lib/frontmatter";
import { stripPlaceholders } from "../lib/placeholders";
import { convertHtmlAlignment, htmlAlignApplies } from "./html-align";
import { chapterHeadings, readNumbering } from "./chapter-numbers";
import { separateLines } from "./line-paragraphs";
import { CompileScene, CompileStep, ManuscriptStep, SceneStep } from "./types";

const OBSIDIAN_COMMENT_RE = /%%[\s\S]*?%%/g;

// --- Link syntax (see `flattenLinks`) -------------------------------------
// Any embed: `![[target]]`, `![[target|alias-or-size]]`, `![[target#heading]]`.
// Captures target (up to `#`/`|`) and the optional alias. Must run before the
// plain-wikilink pass or that pass would leave a dangling `!` behind.
export const EMBED_RE = /!\[\[([^\]|#]*)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/g;
// Plain wikilink: target stops at `#` or `|`; the `#heading`/`#^block` part is
// captured so `[[#Heading]]` (same-note link, empty target) can still show text.
// Deliberately different from wordcount.ts's WIKILINK_RE, which keeps the whole
// inner text for counting — here we want what the reader should SEE.
const WIKILINK_RE = /\[\[([^\]|#]*)(?:#([^\]|]*))?(?:\|([^\]]*))?\]\]/g;
// Inline markdown link `[text](url "title")` — not a reference link
// (`[text][ref]`). Images (`![alt](src)`) also match; the replacer leaves them
// alone by checking the character before the match. No lookbehind: a regex
// LITERAL with one is a parse error on iOS < 16.4, so main.js wouldn't load.
const MD_LINK_RE = /\[([^\][]*)\]\((?:<[^>]*>|[^\s()]*(?:\([^\s()]*\)[^\s()]*)*)(?:\s+(?:"[^"]*"|'[^']*'))?\)/g;
const IMAGE_EXT_RE = /\.(?:png|jpe?g|gif|svg|webp|bmp|avif)$/i;
// An Obsidian image alias that's really a size hint: `300` or `300x200`.
const SIZE_ALIAS_RE = /^\d+(?:x\d+)?$/;

/** True when an embed target is an image file (kept, as a markdown image). */
export function isImageEmbedTarget(target: string): boolean {
  return IMAGE_EXT_RE.test(target.trim());
}

/**
 * Rewrite every link in `text` to what a reader should see (pure — shared by
 * the compile step and, for the count, preflight):
 *   `[[Note|Alias]]` → `Alias`, `[[Note]]` → `Note`, `[[Note#H]]` → `Note`,
 *   `[[#Heading]]` → `Heading`, `[text](url)` → `text`,
 *   `![[map.png|alt]]` → `![alt](map.png)` (an image the exporter can embed),
 *   any other `![[…]]` (note/PDF transclusion) → removed.
 */
export function flattenLinkSyntax(text: string): string {
  return text
    .replace(EMBED_RE, (_m, target: string, alias: string | undefined) => {
      const path = target.trim();
      if (!isImageEmbedTarget(path)) return "";
      const alt = alias && !SIZE_ALIAS_RE.test(alias.trim()) ? alias.trim() : "";
      const dest = /\s/.test(path) ? `<${path}>` : path;
      return `![${alt}](${dest})`;
    })
    .replace(
      WIKILINK_RE,
      (_m, target: string, heading: string | undefined, alias: string | undefined) => {
        if (alias !== undefined && alias.trim()) return alias;
        if (target.trim()) return target;
        // `[[#Heading]]` / `[[#^block]]`: nothing else to show but the fragment.
        return (heading ?? "").replace(/^\^/, "");
      }
    )
    .replace(MD_LINK_RE, (m: string, text: string, at: number, src: string) =>
      src[at - 1] === "!" ? m : text
    );
}

/** Remove a leading YAML frontmatter block from each scene. Shares the ONE
 *  splitter (lib/frontmatter), which requires the block to parse as a YAML
 *  mapping — a scene opening with a `---` divider keeps its opening prose in
 *  the compiled manuscript instead of losing it as fake "frontmatter". */
const stripFrontmatter: SceneStep = {
  id: "strip-frontmatter",
  description: "Strip YAML frontmatter from each scene",
  kind: "scene",
  run: (scenes) =>
    scenes.map((s) => ({ ...s, contents: stripLeadingFrontmatter(s.contents) })),
};

/** Remove Obsidian `%% ... %%` comments from each scene. */
const removeComments: SceneStep = {
  id: "remove-comments",
  description: "Remove %% Obsidian comments %% from each scene",
  kind: "scene",
  run: (scenes) =>
    scenes.map((s) => ({
      ...s,
      contents: s.contents.replace(OBSIDIAN_COMMENT_RE, ""),
    })),
};

/**
 * Remove drafting to-do markers ([TODO:], [NOTE:], [RESEARCH:], [DIALOGUE:],
 * [SCENE:], and the writer's own from Customize — hidden ones included) from
 * each scene. These are "defer everything" placeholders, never part of the
 * finished manuscript — without this step they ship verbatim.
 */
const removeTodos: SceneStep = {
  id: "remove-todos",
  description: "Remove to-do markers ([TODO], [NOTE], your own…) — unfinished spots",
  kind: "scene",
  run: (scenes, _options, ctx) =>
    scenes.map((s) => ({ ...s, contents: stripPlaceholders(s.contents, ctx.markers) })),
};

/**
 * Flatten link syntax to reader-visible text in each scene: `[[Note|Alias]]`
 * and `[text](url)` both become just the text; image embeds become markdown
 * images (so pandoc/HTML can include them); note embeds are dropped (preflight
 * warns about those). Nothing here resolves against the vault — syntax only.
 * Default-on; on by migration for projects configured before it existed
 * (see `resolveCompileValue`).
 */
const flattenLinks: SceneStep = {
  id: "flatten-links",
  description: "Flatten links to plain text ([[wikilinks]] and [markdown](links))",
  kind: "scene",
  run: (scenes) =>
    scenes.map((s) => ({ ...s, contents: flattenLinkSyntax(s.contents) })),
};

/** The step's id, for the check and the notice that offer to turn it on. */
export const LINE_PARAGRAPHS_STEP = "line-paragraphs";

/**
 * Give every line its own paragraph, for scenes typed with one Enter between
 * paragraphs (#104; see `line-paragraphs.ts`). OFF by default, because it
 * changes how verse and letters in an existing book come out: the pre-export
 * check and the notice after a compile point the writers who need it here.
 */
const lineParagraphs: SceneStep = {
  id: LINE_PARAGRAPHS_STEP,
  description: "Treat every line as its own paragraph — for scenes with no blank lines between paragraphs",
  kind: "scene",
  run: (scenes) =>
    scenes.map((s) => {
      const { frontmatter, body } = splitFrontmatter(s.contents);
      return { ...s, contents: frontmatter + separateLines(body) };
    }),
};

/**
 * Rewrite HTML alignment blocks (`<p align="right">…</p>`, `<div align>`,
 * `<center>`) as pandoc fenced divs carrying a Word paragraph style, so the
 * text keeps its lines and a nameable style in docx/pdf — pandoc's writers for
 * those targets drop raw HTML outright. No-op for md/html/epub, where the raw
 * HTML renders natively (see `html-align.ts`). Default-on since config v3.
 */
const htmlAlign: SceneStep = {
  id: "html-align",
  description: "Convert HTML alignment (<p align>, <center>) to Word paragraph styles — pandoc Word/PDF only",
  kind: "scene",
  run: (scenes, _options, ctx) => {
    if (!htmlAlignApplies(ctx)) return scenes;
    return scenes.map((s) => ({ ...s, contents: convertHtmlAlignment(s.contents) }));
  },
};

/** Prepend a markdown heading (scene title) to each scene. */
const prependTitle: SceneStep = {
  id: "prepend-title",
  description: "Prepend the scene title as a heading",
  kind: "scene",
  run: (scenes, options) => {
    const level = clampLevel(options.level);
    const hashes = "#".repeat(level);
    return scenes.map((s) => ({
      ...s,
      contents: `${hashes} ${s.title}\n\n${s.contents.replace(/^\s+/, "")}`,
    }));
  },
};

/**
 * Group scenes into chapters by their `chapter` frontmatter: emit one chapter
 * heading per run of same-chapter scenes, with a scene-break glyph between scenes
 * inside a chapter. A scene flagged `chapterStart` opens a new chapter even when
 * the one before it has the same name (#58). Scenes with no chapter pass through
 * unheaded. With `number` set, headings are numbered by position
 * (`chapter-numbers.ts`, #93). This is the alternative to `prepend-title` for
 * multi-scene-per-chapter manuscripts — enable one or the other, not both.
 */
const groupByChapter: SceneStep = {
  id: "group-by-chapter",
  description: "Group scenes into chapters (heading per chapter, scene breaks between)",
  kind: "scene",
  run: (scenes, options) => {
    const hashes = "#".repeat(clampLevel(options.level));
    const sceneBreak =
      typeof options.sceneBreak === "string" && options.sceneBreak.trim()
        ? options.sceneBreak.trim()
        : "* * *";

    // Collapse consecutive same-chapter scenes into one group (preserving order).
    const groups: { chapter?: string; scenes: CompileScene[] }[] = [];
    for (const s of scenes) {
      const ch = s.chapter?.trim() || undefined;
      const last = groups[groups.length - 1];
      if (last && ch !== undefined && last.chapter === ch && !s.chapterStart) last.scenes.push(s);
      else groups.push({ chapter: ch, scenes: [s] });
    }

    // Numbers come from position among the headed chapters (#93), so a
    // chapter moved while revising is numbered right on the next compile.
    const titled = groups.filter((g) => g.chapter !== undefined).map((g) => g.chapter as string);
    const headings = chapterHeadings(titled, readNumbering(options));
    let next = 0;

    return groups.map((g) => {
      const body = g.scenes
        .filter((s) => !s.omitted)
        .map((s) => s.contents.replace(/^\s+/, ""))
        .join(`\n\n${sceneBreak}\n\n`);
      const text = g.chapter !== undefined ? headings[next++] : undefined;
      // Counted for its number, but not part of this compile (#112).
      if (g.scenes.every((s) => s.omitted)) {
        return { title: text ?? g.scenes[0].title, indent: 0, contents: "", omitted: true };
      }
      const heading = text ? `${hashes} ${text}\n\n` : "";
      return { title: text ?? g.scenes[0].title, indent: 0, contents: heading + body };
    });
  },
};

/** Collapse 3+ consecutive blank lines and trim leading/trailing whitespace. */
const trimBlankLines: ManuscriptStep = {
  id: "trim-blank-lines",
  description: "Collapse excess blank lines and trailing whitespace",
  kind: "manuscript",
  run: (manuscript) =>
    manuscript
      .replace(/[ \t]+$/gm, "") // strip trailing whitespace per line
      .replace(/\n{3,}/g, "\n\n") // collapse 3+ blank lines
      .replace(/^\s+|\s+$/g, "") + "\n",
};

export const BUILTIN_STEPS: CompileStep[] = [
  stripFrontmatter,
  removeComments,
  removeTodos,
  flattenLinks,
  lineParagraphs,
  htmlAlign,
  prependTitle,
  groupByChapter,
  trimBlankLines,
];

export const STEP_REGISTRY: Map<string, CompileStep> = new Map(
  BUILTIN_STEPS.map((s) => [s.id, s])
);

/** A stored heading level as the steps read it (1 to 6, 1 when it isn't a number). */
export function clampLevel(raw: unknown): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n)) return 1;
  return Math.max(1, Math.min(6, Math.floor(n)));
}

export type { CompileScene };
