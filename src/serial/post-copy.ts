/**
 * Copy for posting (serial-works plan D7): one release unit's text, ready to
 * paste into a site's chapter editor. Pure: the I/O and the dialog are
 * `copy-modal.ts`.
 *
 * A FIXED pipeline, deliberately not the compile config: posted text is public
 * and stays up, so it must come out the same whatever the writer has done to
 * their compile steps. Per scene: `%% comments %%` and HTML comments out, to-do
 * markers out (the vault's whole set, hidden ones included; gotcha 22), links
 * flattened to what a reader sees, embeds and images out (a vault path means
 * nothing on a site). Each cut closes the gap it leaves (`cut`), so the text
 * reads as if the marker had never been typed. The scenes
 * join with a scene break, and the markdown becomes the Word writer's blocks
 * (`parseManuscript`, with a single newline kept as a line break, as Obsidian
 * shows it), rendered as a small HTML allowlist or as plain text. Never
 * Obsidian's `MarkdownRenderer`: its output carries classes and link markup
 * the sites don't want, and this path is testable and mobile-safe.
 *
 * A heading at the very top of the unit is left out and handed back: it's the
 * chapter title, and every site has its own field for that.
 */

import { BlocksHtmlOptions, blocksHtml, escapeHtml } from "../compile/blocks-html";
import { Block, Run, parseManuscript } from "../compile/docx/blocks";
import { EMBED_RE, flattenLinkSyntax, isImageEmbedTarget } from "../compile/steps";
import { MarkerSet, findUnknownMarkers, scanPlaceholders } from "../lib/placeholders";
import { countWords } from "../lib/wordcount";
import { postedFingerprint } from "./posted";

/** `rich` = HTML plus a plain-text fallback on the clipboard; `html` = the HTML source as text. */
export type CopyFormat = "rich" | "html" | "plain";

export const COPY_FORMATS: readonly CopyFormat[] = ["rich", "html", "plain"];

/** A stored format choice; anything unknown is rich text. */
export function parseCopyFormat(raw: unknown): CopyFormat {
  return raw === "html" || raw === "plain" ? raw : "rich";
}

export interface PostingScene {
  path: string;
  /** The scene's body as read, frontmatter already split off (`parseNote`). */
  body: string;
}

export interface PreparedPost {
  /** The allowlisted HTML (`p`, `br`, `em`, `strong`, `u`, `s`, `code`, `hr`, `blockquote`, `ul`, `ol`, `li`, `h1`–`h6`). */
  html: string;
  plain: string;
  words: number;
  /** The heading that opened the unit, left out of the copy; null when there was none. */
  heading: string | null;
  /** To-do markers left out of the copy, as typed, in manuscript order. */
  todos: string[];
  /** Keywords of marker-shaped tokens the vault doesn't know (`[CHEKC: …]`): copied as written. */
  unknownMarkers: string[];
  /** Images left out. */
  images: number;
  /**
   * `postedFingerprint` of each scene's body AS COPIED, by path: what "Mark as
   * posted" stores after this copy, so an edit made after copying still shows
   * as "Edited since posting".
   */
  hashes: Map<string, string>;
}

const COMMENT_RE = /%%[\s\S]*?%%/g;
const HTML_COMMENT_RE = /<!--[\s\S]*?-->/g;
// A markdown image the writer typed, stand-alone or inline (embeds are cut
// before links are flattened, so none is made from an `![[…]]`).
const IMAGE_RE = /!\[[^\]]*\]\(\s*(?:<[^>]*>|[^\s)]+)(?:\s+"[^"]*")?\s*\)/g;
const SCENE_BREAK = "* * *";

const SPACE_RE = /[ \t]/;
const LINE_END_RE = /^[\r\n]?$/;
/** Emphasis delimiters a cut can sit against (`*in [TODO: x]*`). */
const EMPHASIS_RE = /[*_~]/;
/** Punctuation that closes onto the word before it, in any language. */
const CLOSING_RE = /[.,;:!?…)\]}”’]/;

/**
 * Every match of the global `re` taken out of `text`, closing the gap each
 * leaves so the sentence reads as if it had never been typed: "in [TODO: x]
 * the" → "in the", "the room [TODO: x]." → "the room.", and an emphasis
 * delimiter keeps hugging its word ("*in [TODO: x]*" → "*in*"; a space inside
 * one would make the asterisks show), and a line the cut leaves empty inside
 * a paragraph goes too. Only a space or line break touching the cut goes:
 * spacing the writer typed anywhere else is copied as typed.
 */
function cut(text: string, re: RegExp, onCut?: (m: RegExpExecArray) => void): string {
  let out = "";
  let from = 0;
  re.lastIndex = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (!m[0]) {
      re.lastIndex++;
      continue;
    }
    onCut?.(m);
    out += text.slice(from, m.index);
    from = m.index + m[0].length;
    // A cut that empties a line between two lines of text takes the line out
    // with it: left blank, it would split the paragraph in two.
    const lineStart = out.lastIndexOf("\n") + 1;
    if (lineStart > 0 && !out.slice(lineStart).trim()) {
      let k = from;
      while (k < text.length && SPACE_RE.test(text[k])) k++;
      const nl = text.startsWith("\r\n", k) ? 2 : text[k] === "\n" ? 1 : 0;
      if (nl) {
        const prevLine = out.slice(out.lastIndexOf("\n", lineStart - 2) + 1, lineStart - 1);
        const nextEnd = text.indexOf("\n", k + nl);
        const nextLine = text.slice(k + nl, nextEnd < 0 ? text.length : nextEnd);
        if (prevLine.trim() && nextLine.trim()) {
          out = out.slice(0, lineStart);
          from = k + nl;
          continue;
        }
      }
    }
    const prev = out.charAt(out.length - 1);
    if (SPACE_RE.test(prev)) {
      let j = from;
      while (j < text.length && EMPHASIS_RE.test(text[j])) j++;
      const next = text.charAt(j);
      // "in [x] the": the space after goes.
      if (j === from && SPACE_RE.test(next)) from++;
      // "room [x].", "*in [x]* the", "end [x]⏎": the space before goes.
      else if (LINE_END_RE.test(next) || SPACE_RE.test(next) || CLOSING_RE.test(next)) out = out.slice(0, -1);
    } else if (EMPHASIS_RE.test(prev) && SPACE_RE.test(text.charAt(from))) {
      // "a *[x] word*": the opening delimiter keeps hugging its word.
      let i = out.length;
      while (i > 0 && EMPHASIS_RE.test(out[i - 1])) i--;
      const before = out.charAt(i - 1);
      if (LINE_END_RE.test(before) || SPACE_RE.test(before)) from++;
    }
  }
  return out + text.slice(from);
}

/** Build the copy of one release unit from its scenes, in manuscript order. */
export function preparePost(scenes: readonly PostingScene[], markers: MarkerSet): PreparedPost {
  const todos: string[] = [];
  const unknown = new Set<string>();
  const hashes = new Map<string, string>();
  let images = 0;
  const parts: string[] = [];

  for (const scene of scenes) {
    hashes.set(scene.path, postedFingerprint(scene.body));
    const prose = cut(scene.body, COMMENT_RE);
    for (const m of scanPlaceholders(prose, markers)) todos.push(prose.slice(m.from, m.to));
    for (const k of findUnknownMarkers(prose, markers)) unknown.add(k);
    let md = cut(cut(prose, HTML_COMMENT_RE), markers.re);
    md = cut(md, EMBED_RE, (m) => {
      if (isImageEmbedTarget(m[1])) images++;
    });
    md = cut(flattenLinkSyntax(md), IMAGE_RE, () => images++);
    if (md.trim()) parts.push(md.trim());
  }

  const { blocks } = parseManuscript(parts.join(`\n\n${SCENE_BREAK}\n\n`), { lineBreaks: "hard" });
  let heading: string | null = null;
  const first = blocks[0];
  if (first?.kind === "heading") {
    heading = runsPlain(first.runs).trim() || null;
    blocks.shift();
  }
  const plain = blocksPlain(blocks);
  return {
    html: blocksHtml(blocks, POST_HTML),
    plain,
    words: countWords(plain),
    heading,
    todos,
    unknownMarkers: [...unknown],
    images,
    hashes,
  };
}

// --- HTML ---------------------------------------------------------------------

/** What the sites' editors take: `align` rather than a style, a rule for a scene break. */
const POST_HTML: BlocksHtmlOptions = {
  escape: escapeHtml,
  paragraph: (b) => (b.align && b.align !== "left" ? ` align="${b.align}"` : ""),
  sceneBreak: "<hr />",
  // Images were taken out before parsing.
};

// --- Plain text ---------------------------------------------------------------

function runsPlain(runs: readonly Run[]): string {
  return runs.map((r) => ("br" in r ? "\n" : r.text)).join("");
}

/**
 * Paragraphs apart by a blank line, line breaks kept: what plain-text fields and
 * AO3's HTML tab both read as paragraphs. A list's items sit on consecutive
 * lines, two spaces of indent per level.
 */
function blocksPlain(blocks: readonly Block[]): string {
  const out: string[] = [];
  let afterItem = false;
  for (const b of blocks) {
    if (b.kind === "para" && b.list) {
      const item = `${"  ".repeat(b.list.depth)}${b.list.marker} ${runsPlain(b.runs)}`;
      if (afterItem) out[out.length - 1] += `\n${item}`;
      else out.push(item);
      afterItem = true;
      continue;
    }
    afterItem = false;
    if (b.kind === "heading") out.push(runsPlain(b.runs));
    else if (b.kind === "sceneBreak") out.push(SCENE_BREAK);
    else if (b.kind === "para") out.push(runsPlain(b.runs));
  }
  return out.join("\n\n");
}
