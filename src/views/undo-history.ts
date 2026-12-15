/**
 * Carrying a scene's undo history from one Write editor to the next (#86).
 *
 * Write builds a new CodeMirror editor whenever you switch scenes or come back
 * from another destination, and a new editor used to start with an empty
 * history: a cut couldn't be undone once you had looked at another scene. The
 * Write panel keeps each scene's history (`EditorPlaces.rememberUndo`, with
 * the exact text it belongs to) and seeds the next editor with it.
 *
 * No Obsidian import, so the round trip is unit-tested.
 */

import { history, historyField, redoDepth, undoDepth } from "@codemirror/commands";
import { EditorState, Extension } from "@codemirror/state";

/**
 * The editor's undo history, to hand to the next editor built for the same
 * scene; null when there's nothing to undo or redo. Opaque to callers.
 */
export function undoHistoryOf(state: EditorState): unknown {
  if (undoDepth(state) === 0 && redoDepth(state) === 0) return null;
  return state.field(historyField, false) ?? null;
}

/**
 * The history extension, seeded with a kept history when there is one. The
 * caller guarantees the history was recorded on exactly this document.
 */
export function historyExtension(kept: unknown): Extension {
  // `init` overrides the field's starting value; `history()` still supplies
  // the config and the beforeinput handlers (the Edit menu's Undo).
  // historyField is exported as StateField<unknown>, so `kept` needs no cast.
  return kept == null ? history() : [historyField.init(() => kept), history()];
}
