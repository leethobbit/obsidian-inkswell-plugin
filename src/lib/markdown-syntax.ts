/**
 * Pure Markdown syntax scanner for the manuscript editor — no CodeMirror or
 * Obsidian imports, so it's unit-testable in a plain Node environment (like
 * `wordcount.ts` and the prompt picker).
 *
 * Given the document text and the current selection ranges (in absolute doc
 * offsets), it returns a flat list of "intents" describing how to decorate the
 * text. The CM adapter (`views/scene-editor.ts`) maps each intent to a decoration:
 *   - "style" → a mark with the given CSS class (italic/bold/heading/etc.)
 *   - "hide"  → a replace that collapses the range (used for syntax markers)
 *   - "line"  → a line class (block classification for manuscript CSS)
 *
 * Live-Preview behavior lives here: a construct's content is always styled, but
 * its markers (`*`, `**`, backticks, heading `#`s, quote `>`) are HIDDEN unless a
 * selection sits on/touches that construct — then they're revealed (dimmed) so you
 * can edit them. Reveal is per-span for inline constructs and per-line for block
 * markers, matching Obsidian.
 *
 * Raw HTML (allowlist in `lib/html-tags.ts`) follows the same model: tags are
 * markers — block tags (`<p>`, `<div>`, `<center>`, `<hr>`) reveal per line,
 * inline tags (`<b>`, `<br>`…) per span — and an aligned block (`<p align="right">`,
 * `<div style="text-align: center">`, `<center>`) classifies every line through
 * its close tag (or a blank line, which ends an HTML block as in CommonMark) with
 * `cm-md-line-align-<side>`. Tag interiors are protected so `class="a_b"` and
 * `color="*red*"` never emphasise. Known limitation (shared with wikilinks):
 * emphasis that STRADDLES a tag pair (`*a <b>x</b> c*`) is not styled.
 *
 * Backslash escapes are honoured as reading view and compile honour them: an
 * escaped character (`\*`, `\_`, `` \` ``, `\[`, `\<`…) never opens or closes a
 * construct (`maskEscapes`). To-do markers are still matched on the raw text,
 * as compile's strip step matches them.
 *
 * To-do markers (`[TODO: …]`, `[DIALOGUE: …]`, etc. — see
 * `lib/placeholders.ts`) are styled as whole-token marks (never hidden, so the
 * cursor edits inside them normally) and their interiors are protected from
 * emphasis/code scanning so `[DIALOGUE: he *runs*]` isn't half-italicised.
 */

import { Align, htmlTagRe, isBlockHtmlTag, tagAlignment } from "./html-tags";
import { DEFAULT_MARKERS, MarkerSet, markerClass, scanPlaceholders } from "./placeholders";
import { scanWikilinks } from "./wikilinks";

export interface Sel {
  from: number;
  to: number;
}

export interface SyntaxIntent {
  from: number;
  to: number;
  /**
   * "style" → CM mark with `cls`; "hide" → CM replace (collapse the range);
   * "line" → CM line decoration with `cls` (zero-width, at the line start —
   * classifies the whole line for block-level CSS such as manuscript indents).
   */
  type: "style" | "hide" | "line";
  cls?: string;
  /** Extra DOM attributes for a "style" mark (e.g. `data-link` on a wikilink). */
  attrs?: Record<string, string>;
}

/**
 * Block classification of one line, for the cross-line "first paragraph" rule.
 * "html" = a line inside an aligned HTML block (the paragraph after it is flush,
 * like the one after a heading). A tag-only line outside a block (`<br>`, `</p>`)
 * is "blank" so it never resets that rule.
 */
export type LineKind = "blank" | "heading" | "quote" | "hr" | "prose" | "html";

/** Cross-line scanner state: the alignment of the currently open HTML block. */
interface BlockState {
  align: Align | null;
}

const HEADING_RE = /^(#{1,6})\s+/;
const QUOTE_RE = /^\s{0,3}>\s?/;
// Thematic break: three or more of the same -, * or _ (spaces allowed between).
const HR_RE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
// Inline code: 1–3 backticks with a matching close, no inner backtick.
const CODE_RE = /(`{1,3})([^`]+?)\1/g;
// Emphasis families, longest marker first within each so `***` beats `**` beats
// `*`. Group 1/2 = asterisk marker/content, 3/4 = underscore, 5/6 = strikethrough.
const EMPH_RE =
  /(\*\*\*|\*\*|\*)(?=\S)([\s\S]*?\S)\1|(___|__|_)(?=\S)([\s\S]*?\S)\3|(~~)(?=\S)([\s\S]*?\S)\5/g;

// CommonMark's backslash-escapable set: every ASCII punctuation character.
const ESCAPABLE = new Set("!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~");
/**
 * Stand-in for an escaped character in the scan copy of a line: not
 * whitespace (so `\S` still matches it), not a word character (so the
 * underscore boundary rule reads it like punctuation) and no Markdown marker.
 */
const ESCAPED = "\u0001";

/**
 * The line with every backslash-escaped character replaced by {@link ESCAPED},
 * offsets unchanged, so the inline scanners never read `\*` or `\[` as syntax
 * (reading view and compile's `parseInline` treat them as literal text).
 * Inside a code span a backslash is literal (CommonMark), so spans are copied
 * as they are.
 */
function maskEscapes(text: string): string {
  if (!text.includes("\\")) return text;
  let out = "";
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === "\\" && i + 1 < text.length && ESCAPABLE.has(text[i + 1])) {
      out += c + ESCAPED;
      i += 2;
      continue;
    }
    if (c === "`") {
      let n = 1;
      while (text[i + n] === "`") n++;
      const ticks = "`".repeat(n);
      let close = text.indexOf(ticks, i + n);
      // The closing run must be exactly as long as the opening one.
      while (close >= 0 && text[close + n] === "`") {
        let skip = close;
        while (text[skip] === "`") skip++;
        close = text.indexOf(ticks, skip);
      }
      const end = close >= 0 ? close + n : i + n;
      out += text.slice(i, end);
      i = end;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

/** Does any selection touch [from, to] (inclusive on both edges)? */
function anyTouch(from: number, to: number, sels: Sel[]): boolean {
  return sels.some((s) => s.from <= to && s.to >= from);
}

/** Line-local overlap test (half-open), used to keep emphasis out of code spans. */
function overlapsLocal(s: number, e: number, ranges: [number, number][]): boolean {
  return ranges.some(([ps, pe]) => s < pe && e > ps);
}

/** CSS class for an emphasis content span given its marker. */
function emphasisClass(marker: string, isStrike: boolean): string {
  if (isStrike) return "cm-md-strike";
  if (marker.length === 3) return "cm-md-strong cm-md-em";
  if (marker.length === 2) return "cm-md-strong";
  return "cm-md-em";
}

/** Emit a marker range: styled (faint, visible) when revealed, else collapsed. */
function pushMarker(out: SyntaxIntent[], from: number, to: number, revealed: boolean): void {
  if (from >= to) return;
  if (revealed) out.push({ from, to, type: "style", cls: "cm-md-mark" });
  else out.push({ from, to, type: "hide" });
}

/** Zero-width line-classifying intent at the line start. */
function pushLine(out: SyntaxIntent[], base: number, cls: string): void {
  out.push({ from: base, to: base, type: "line", cls });
}

function scanLine(
  text: string,
  base: number,
  sels: Sel[],
  out: SyntaxIntent[],
  seedProtected: [number, number][],
  state: BlockState
): LineKind {
  const lineFrom = base;
  const lineTo = base + text.length;
  const lineTouched = anyTouch(lineFrom, lineTo, sels);
  // Seeded with placeholder-token interiors so emphasis/code never style inside them.
  const protectedSpans: [number, number][] = [...seedProtected];
  let kind: LineKind = text.trim() ? "prose" : "blank";

  // A blank line ends an HTML block (CommonMark) — which also bounds the damage
  // of a forgotten `</p>`.
  if (kind === "blank") {
    state.align = null;
    return "blank";
  }

  if (HR_RE.test(text)) {
    pushLine(out, base, "cm-md-line-hr");
    return "hr";
  }

  // --- Block markers: revealed when the cursor is anywhere on the line ---
  const heading = HEADING_RE.exec(text);
  if (heading) {
    kind = "heading";
    pushLine(out, base, "cm-md-line-heading");
    const level = heading[1].length;
    if (heading[0].length < text.length) {
      out.push({
        from: base + heading[0].length,
        to: lineTo,
        type: "style",
        cls: `cm-md-heading cm-md-h${level}`,
      });
    }
    // When revealed, only the #'s are faint; when hidden, collapse #'s + spaces so
    // the heading text sits flush left.
    if (lineTouched) pushMarker(out, base, base + heading[1].length, true);
    else pushMarker(out, base, base + heading[0].length, false);
  }

  const quote = QUOTE_RE.exec(text);
  if (quote) {
    kind = "quote";
    pushLine(out, base, "cm-md-line-quote");
    out.push({ from: base + quote[0].length, to: lineTo, type: "style", cls: "cm-md-quote" });
    pushMarker(out, base, base + quote[0].length, lineTouched);
  }

  // Inline constructs are found on a copy with escaped characters masked
  // (`\*`, `\[`, `\<`…), offsets unchanged: an escaped marker is literal text.
  const scan = maskEscapes(text);

  // --- Inline code: protects its interior from emphasis scanning ---
  CODE_RE.lastIndex = 0;
  let code: RegExpExecArray | null;
  while ((code = CODE_RE.exec(scan)) !== null) {
    const s = code.index;
    const e = s + code[0].length;
    if (overlapsLocal(s, e, protectedSpans)) continue; // skip backticks inside a placeholder
    const ml = code[1].length;
    protectedSpans.push([s, e]);
    const revealed = anyTouch(base + s, base + e, sels);
    out.push({ from: base + s + ml, to: base + e - ml, type: "style", cls: "cm-md-code" });
    pushMarker(out, base + s, base + s + ml, revealed);
    pushMarker(out, base + e - ml, base + e, revealed);
  }

  // --- Raw HTML tags (allowlist): markers, hidden unless touched. Runs AFTER
  // code (a tag quoted in backticks stays code) and BEFORE wikilinks/emphasis
  // (attributes are protected). Block tags reveal per line, inline per span. ---
  const tagRe = htmlTagRe();
  let visible = text; // the line with every tag blanked, for the kind rules below
  let closesBlock = false;
  let sawHr = false;
  let tag: RegExpExecArray | null;
  while ((tag = tagRe.exec(scan)) !== null) {
    const s = tag.index;
    const e = s + tag[0].length;
    if (overlapsLocal(s, e, protectedSpans)) continue;
    protectedSpans.push([s, e]);
    visible = visible.slice(0, s) + " ".repeat(e - s) + visible.slice(e);
    const name = tag[2].toLowerCase();
    const closing = tag[1] === "/";
    const block = isBlockHtmlTag(name);
    if (name === "hr") {
      sawHr = true;
    } else if (block) {
      if (closing) closesBlock = true;
      else {
        const align = tagAlignment(name, tag[0]);
        if (align) state.align = align;
      }
    }
    const revealed = block ? lineTouched : anyTouch(base + s, base + e, sels);
    // A hidden tag that leads the line also swallows the whitespace after it (as
    // a hidden `# ` does), so `<p align="right"> POV` shows no stray leading space.
    let hideTo = e;
    if (!revealed && /^\s*$/.test(text.slice(0, s))) {
      hideTo = e + (/^\s*/.exec(text.slice(e))?.[0].length ?? 0);
    }
    pushMarker(out, base + s, base + hideTo, revealed);
  }

  // --- Wikilinks: styled content, hidden brackets (and `Target|` when aliased);
  // the whole link is protected so `[[snake_case]]` / `[[Note*]]` never emphasise ---
  // Found on the raw text so the link target keeps its characters; an escaped
  // opening bracket (`\[[`) means it isn't a link.
  for (const link of scanWikilinks(text)) {
    if (scan[link.from] !== "[" || scan[link.from + 1] !== "[") continue;
    if (overlapsLocal(link.from, link.to, protectedSpans)) continue;
    protectedSpans.push([link.from, link.to]);
    const revealed = anyTouch(base + link.from, base + link.to, sels);
    out.push({
      from: base + link.contentFrom,
      to: base + link.contentTo,
      type: "style",
      cls: "cm-md-link",
      attrs: { "data-link": link.linktext },
    });
    pushMarker(out, base + link.from, base + link.contentFrom, revealed);
    pushMarker(out, base + link.contentTo, base + link.to, revealed);
  }

  // --- Emphasis / strong / strikethrough ---
  EMPH_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = EMPH_RE.exec(scan)) !== null) {
    const s = m.index;
    const e = s + m[0].length;
    if (overlapsLocal(s, e, protectedSpans)) continue;

    const marker = m[1] ?? m[3] ?? m[5];
    const ml = marker.length;
    // Underscore emphasis must stand on word boundaries so `snake_case` and
    // `a_b_c` in prose don't accidentally italicise.
    if (marker[0] === "_") {
      const before = s > 0 ? scan[s - 1] : " ";
      const after = e < scan.length ? scan[e] : " ";
      if (/\w/.test(before) || /\w/.test(after)) continue;
    }

    const cls = emphasisClass(marker, m[5] !== undefined);
    const revealed = anyTouch(base + s, base + e, sels);
    out.push({ from: base + s + ml, to: base + e - ml, type: "style", cls });
    pushMarker(out, base + s, base + s + ml, revealed);
    pushMarker(out, base + e - ml, base + e, revealed);
  }

  // --- HTML block classification: every line of an aligned block (opening and
  // closing lines included) carries the alignment class; the block closes AFTER
  // this line when its close tag was seen. Tag-only lines outside a block
  // (`<br>`, `</p>`) report "blank" so they never reset the first-paragraph rule.
  if (state.align) {
    pushLine(out, base, `cm-md-line-align-${state.align}`);
    if (kind === "prose") kind = "html";
  }
  if (closesBlock) state.align = null;
  if (sawHr && !visible.trim()) {
    pushLine(out, base, "cm-md-line-hr");
    kind = "hr";
  } else if (kind === "prose" && !visible.trim()) {
    kind = "blank";
  }
  return kind;
}

/**
 * Scan `text` and produce decoration intents in absolute doc offsets, sorted by
 * start. `selections` drives marker hide/reveal (pass [] for "no cursor").
 */
export function buildSyntaxIntents(
  text: string,
  selections: Sel[],
  markers: MarkerSet = DEFAULT_MARKERS
): SyntaxIntent[] {
  const out: SyntaxIntent[] = [];

  // Placeholder tokens: whole-token styled marks (never hidden/atomic). Tokens are
  // single-line, so each falls entirely within one line for protection purposes.
  const placeholders = scanPlaceholders(text, markers);
  for (const p of placeholders) {
    out.push({ from: p.from, to: p.to, type: "style", cls: markerClass(markers.byId.get(p.kind)) });
  }

  let base = 0;
  // The last non-blank line's kind; null at document start. A prose line that
  // follows nothing, a heading, a thematic break, or an aligned HTML block is a
  // section's FIRST paragraph (`cm-md-line-first`) — manuscript typography
  // leaves it unindented, which pure CSS can't express because a blank line
  // breaks sibling adjacency.
  let prevSignificant: LineKind | null = null;
  const state: BlockState = { align: null };
  // Split on \n; a trailing \r (CRLF docs) stays in the line text and counts
  // toward its length, so absolute offsets remain correct.
  for (const line of text.split("\n")) {
    const lineTo = base + line.length;
    const seed: [number, number][] = [];
    for (const p of placeholders) {
      if (p.from < lineTo && p.to > base) {
        seed.push([Math.max(p.from, base) - base, Math.min(p.to, lineTo) - base]);
      }
    }
    const kind = scanLine(line, base, selections, out, seed, state);
    if (kind === "prose") {
      if (
        prevSignificant === null ||
        prevSignificant === "heading" ||
        prevSignificant === "hr" ||
        prevSignificant === "html"
      ) {
        pushLine(out, base, "cm-md-line-first");
      }
    }
    if (kind !== "blank") prevSignificant = kind;
    base += line.length + 1;
  }
  out.sort((a, b) => a.from - b.from || a.to - b.to);
  return out;
}
