/**
 * Tiny helpers for working with Obsidian frontmatter, whose values arrive
 * untyped (the metadata cache and `processFrontMatter` hand us `any`). Narrowing
 * through these keeps the rest of the codebase free of unsafe `any` access.
 */

import { parseYaml, stringifyYaml } from "obsidian";
import type { App, DataWriteOptions, TFile } from "obsidian";
import { trackWrite } from "./pending-writes";

/** Narrow an unknown frontmatter value to a plain object (empty if not one). */
export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

/**
 * Where a leading `---` fence pair sits, by OBSIDIAN's rule (FileManager's fence
 * finder, read from the 1.15.1 app bundle): `---` + newline at offset 0, closed
 * by the first later line that is exactly `---` followed by a newline or the end
 * of the text. An empty pair (`---\n---\n`) counts. No YAML check: that's the
 * caller's job. `from`/`to` bound the inner text (`to` = the closing fence's
 * first dash); `end` is just past the closing fence's newline.
 */
interface Fence {
  from: number;
  to: number;
  end: number;
}

const OPEN_FENCE = /^---\r?\n/;

function findFence(text: string): Fence | null {
  const open = OPEN_FENCE.exec(text);
  if (!open) return null;
  const from = open[0].length;
  const close = /---(\r?\n|$)/g;
  close.lastIndex = from;
  for (let m = close.exec(text); m; m = close.exec(text)) {
    if (text.charAt(m.index - 1) === "\n") return { from, to: m.index, end: close.lastIndex };
  }
  return null;
}

/**
 * What the text between a fence pair is. `mapping` = real frontmatter (a YAML
 * mapping, or nothing but whitespace, which Obsidian reads as no properties);
 * `prose` = it parses, but to a scalar/array/null: a novelist's body-leading `---`
 * scene divider, never properties; `invalid` = it doesn't parse as YAML at all.
 */
type Inner =
  | { kind: "mapping"; data: Record<string, unknown> }
  | { kind: "prose" }
  | { kind: "invalid"; error: unknown };

function classifyInner(inner: string): Inner {
  if (inner.trim() === "") return { kind: "mapping", data: {} };
  let parsed: unknown;
  try {
    parsed = parseYaml(inner);
  } catch (error) {
    return { kind: "invalid", error };
  }
  return parsed && typeof parsed === "object" && !Array.isArray(parsed)
    ? { kind: "mapping", data: parsed as Record<string, unknown> }
    : { kind: "prose" };
}

export interface SplitNote {
  /** The leading frontmatter block verbatim (incl. fences + trailing newline), or "". */
  frontmatter: string;
  /** Everything after the frontmatter block — the prose body. */
  body: string;
}

/**
 * Split a note into its frontmatter block and body. No frontmatter → all body.
 *
 * A leading fenced block only counts as frontmatter when its content parses as
 * a YAML MAPPING — Obsidian's own rule. Without that check, a novelist's
 * body-leading `---` scene divider was swallowed as "frontmatter": the opening
 * passage became invisible in the Write editor, unsearchable, and silently
 * missing from compiled output. Prose, scalars, arrays, and invalid YAML
 * between the fences all fall through to "no frontmatter, all body" — matching
 * how Obsidian renders such notes (raw text).
 *
 * One definition for "peel the leading `---…---` block off a note and keep the
 * body" — shared by the Write editor (whose document IS the body, so offsets/line
 * numbers must line up), the Todos sweep, preflight, and cross-scene search. Both
 * halves are returned so a write path can reattach the exact frontmatter bytes
 * after rewriting the body.
 */
export function splitFrontmatter(text: string): SplitNote {
  const { frontmatter, body } = parseNote(text);
  return { frontmatter, body };
}

/**
 * {@link splitFrontmatter} plus the parsed frontmatter mapping (`{}` when the
 * note has none). For a decision that must see the file as it is NOW: the
 * metadata cache is empty for a moment while a just-saved note re-indexes.
 */
export function parseNote(text: string): SplitNote & { data: Record<string, unknown> } {
  const fence = findFence(text);
  const inner = fence ? classifyInner(text.slice(fence.from, fence.to)) : null;
  if (!fence || inner?.kind !== "mapping") return { frontmatter: "", body: text, data: {} };
  return { frontmatter: text.slice(0, fence.end), body: text.slice(fence.end), data: inner.data };
}

/**
 * `text` after `edit` changes its frontmatter: the same splice Obsidian's
 * `processFrontMatter` does (new YAML between the existing fences, body bytes
 * untouched; a block left with no keys is removed; a note with none gets one
 * prepended), with ONE difference: a leading fence pair only counts as
 * frontmatter when {@link parseNote} says so.
 *
 * Obsidian's own writer takes ANY leading `---…---` pair as frontmatter. On a
 * scene that opens with a `---` divider, its parser reads the opening passage as
 * a YAML string, hands the callback `{}`, and then writes the new keys over that
 * passage, or (no keys left) deletes it with both dividers. Here such a pair is
 * prose: a new block is prepended and the passage stays.
 *
 * Also:
 * - Unchanged keys → the text comes back byte-identical (no YAML reformatting,
 *   comments kept).
 * - Removing the last key never leaves a note whose first line is `---`: that
 *   would turn the body's opening passage into "properties" for every other
 *   tool, so an empty block is kept instead.
 * - A block that isn't valid YAML throws (the parse error), as Obsidian does:
 *   nothing is written.
 */
export function applyFrontmatterEdit(text: string, edit: (fm: Record<string, unknown>) => void): string {
  const fence = findFence(text);
  const inner = fence ? classifyInner(text.slice(fence.from, fence.to)) : null;
  if (inner?.kind === "invalid") throw inner.error;
  const real = fence && inner?.kind === "mapping" ? fence : null;
  const fm = inner?.kind === "mapping" ? inner.data : {};
  const before = JSON.stringify(fm);
  edit(fm);
  const empty = Object.keys(fm).length === 0;
  if (real) {
    if (JSON.stringify(fm) === before) return text;
    if (!empty) return text.slice(0, real.from) + stringifyYaml(fm) + text.slice(real.to);
    const rest = text.slice(real.end);
    return OPEN_FENCE.test(rest) ? text.slice(0, real.from) + text.slice(real.to) : rest;
  }
  return empty ? text : `---\n${stringifyYaml(fm)}---\n${text}`;
}

/**
 * THE way Inkswell edits a note's frontmatter: {@link applyFrontmatterEdit} as
 * one atomic `vault.process` (read → edit → write, no await between). Never call
 * `fileManager.processFrontMatter` (lint-banned): on a scene that opens with a
 * `---` divider it replaces or deletes the opening passage.
 */
export async function writeFrontmatter(
  app: App,
  file: TFile,
  edit: (fm: Record<string, unknown>) => void,
  options?: DataWriteOptions
): Promise<void> {
  if (file.extension !== "md") return;
  // Tracked: an inline field's save is fire-and-forget, and quit waits for it.
  await trackWrite(app.vault.process(file, (text) => applyFrontmatterEdit(text, edit), options));
}

/** The body of a note with any leading frontmatter block removed. */
export function stripFrontmatter(text: string): string {
  return splitFrontmatter(text).body;
}

/**
 * `text` with its body replaced and its frontmatter block kept BYTE-FOR-BYTE
 * (no YAML re-serialization — so a template's `codex-fields`, tags, and
 * formatting survive a body edit exactly). A note with no frontmatter becomes
 * just `body`.
 */
export function replaceBody(text: string, body: string): string {
  return splitFrontmatter(text).frontmatter + body;
}
