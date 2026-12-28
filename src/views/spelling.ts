/**
 * The platform spellchecker behind Write's editor. The red underlines are the
 * browser's own (the editor only sets the `spellcheck` attribute); this module
 * is the desktop side of the right-click menu: what's misspelled under the
 * pointer, what to suggest, and "Add to dictionary".
 *
 * It uses the same private exchange with Obsidian's main process that
 * Obsidian's own editor does (read from the 1.15.1 bundle; the same in 1.13.7):
 * send `context-menu`, and the NEXT native context-menu event is answered here
 * instead of opening the system menu. None of it is public API, so it all lives
 * in this file, and every failure just means a menu without suggestions.
 */

import { App } from "obsidian";
import { isMobileApp } from "../lib/platform";

interface WebContentsLike {
  replaceMisspelling(text: string): void;
  session: { addWordToSpellCheckerDictionary(word: string): boolean };
}

/** The parts of Electron used here, as Obsidian exposes them on `window`. */
interface ElectronLike {
  ipcRenderer?: {
    once(channel: string, fn: (event: unknown, reply: unknown) => void): unknown;
    removeListener(channel: string, fn: (event: unknown, reply: unknown) => void): unknown;
    send(channel: string): void;
  };
  remote?: {
    webContents: {
      fromId(id: number): WebContentsLike | undefined;
    };
  };
}

export interface Misspelling {
  word: string;
  /** Best first; empty when the dictionary has no idea. */
  suggestions: string[];
  /**
   * Have the browser swap the misspelled word at the cursor for `text`. An edit
   * made through CodeMirror redraws the line, which drops every other underline
   * on it for a second or two (measured), and the next right-click there finds
   * nothing. Does nothing when no misspelled word is at the cursor.
   */
  replace: ((text: string) => void) | null;
  /** Teach the word to this computer's dictionary (shared by every vault). */
  addToDictionary: (() => void) | null;
}

/** The main process answers in ~5 ms; past this the menu opens without suggestions. */
const REPLY_TIMEOUT_MS = 400;
/** As many as Obsidian's own menu lists. */
const MAX_SUGGESTIONS = 6;

function electron(): ElectronLike | null {
  if (isMobileApp()) return null;
  return (window as unknown as { electron?: ElectronLike }).electron ?? null;
}

/**
 * Whether {@link askMisspelling} can be used for this event. Only for a real
 * right-click: a scripted event never reaches the main process, and the request
 * would then swallow the writer's next right-click somewhere else.
 */
export function canAskMisspelling(e: MouseEvent): boolean {
  return e.isTrusted && !e.defaultPrevented && !!electron()?.ipcRenderer;
}

/**
 * What's misspelled under a right-click, or null (nothing, or no answer).
 *
 * Call it from the `contextmenu` handler itself, and never `preventDefault()`
 * that event: Electron then raises no native event, nothing answers, and the
 * request stays pending in the main process.
 */
export async function askMisspelling(e: MouseEvent): Promise<Misspelling | null> {
  const el = electron();
  const ipc = el?.ipcRenderer;
  if (!ipc) return null;
  // Obsidian's own handlers must not open a menu for this click too.
  e.stopPropagation();
  e.stopImmediatePropagation();
  const reply = await new Promise<unknown>((resolve) => {
    const onReply = (_event: unknown, value: unknown) => {
      window.clearTimeout(timer);
      resolve(value);
    };
    const timer = window.setTimeout(() => {
      ipc.removeListener("context-menu", onReply);
      resolve(null);
    }, REPLY_TIMEOUT_MS);
    ipc.once("context-menu", onReply);
    ipc.send("context-menu");
  });
  return readReply(reply, el);
}

function readReply(reply: unknown, el: ElectronLike): Misspelling | null {
  if (typeof reply !== "object" || reply === null) return null;
  const r = reply as { misspelledWord?: unknown; dictionarySuggestions?: unknown; webContentsId?: unknown };
  const word = r.misspelledWord;
  if (typeof word !== "string" || !word) return null;
  const listed = Array.isArray(r.dictionarySuggestions) ? r.dictionarySuggestions : [];
  const contents = typeof r.webContentsId === "number" ? el.remote?.webContents.fromId(r.webContentsId) : null;
  return {
    word,
    suggestions: listed.filter((s): s is string => typeof s === "string").slice(0, MAX_SUGGESTIONS),
    replace: contents ? (text) => contents.replaceMisspelling(text) : null,
    addToDictionary: contents
      ? () => {
          contents.session.addWordToSpellCheckerDictionary(word);
          // The same word again: clears its underline, as Obsidian does.
          contents.replaceMisspelling(word);
        }
      : null,
  };
}

/**
 * Obsidian's own Spellcheck switch (Settings → Editor), which also carries the
 * languages. `getConfig` isn't in the public types; without it, assume the
 * default, which is on.
 */
export function obsidianSpellcheck(app: App): boolean {
  const vault = app.vault as unknown as { getConfig?: (key: string) => unknown };
  return vault.getConfig?.("spellcheck") !== false;
}
