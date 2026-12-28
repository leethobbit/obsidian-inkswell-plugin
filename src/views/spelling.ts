/**
 * The platform spellchecker behind Write's editor. The red underlines are the
 * browser's own (the editor only sets the `spellcheck` attribute), and the
 * corrections come from Obsidian's own menu: a right-click that nobody claims
 * makes Obsidian's main process open a system menu with suggestions, "Add to
 * Dictionary" and the clipboard. Write has a menu of its own on a right-click,
 * so Obsidian's opens with Shift.
 *
 * Write can't put the suggestions in its own menu: only Electron IPC says which
 * word is misspelled, and the community store warns users about plugins that use
 * it (1.35.0 did).
 */

import { App } from "obsidian";
import { isMobileApp } from "../lib/platform";

/**
 * Whether a mouse event is the click that opens Obsidian's menu instead of
 * Write's. For its `contextmenu`, never call `preventDefault()`: no menu opens
 * then. For its `mousedown`, do: Shift would stretch the selection to the click,
 * and a selection that isn't one misspelled word gets no suggestions.
 */
export function opensObsidianMenu(e: MouseEvent): boolean {
  return e.button === 2 && e.shiftKey && !isMobileApp();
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
