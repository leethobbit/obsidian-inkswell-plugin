/**
 * Where the writer was in each scene (pure: no CodeMirror or Obsidian import).
 *
 * Write rebuilds its editor whenever you leave for another destination, switch
 * scenes, or a refresh can't be absorbed in place. Without this the rebuilt
 * editor opened at the top with the cursor at 0, so a trip to the Codex cost
 * you your place (#77). The Write panel records a place as it retires an
 * editor and hands it to the next editor built for the same scene.
 *
 * In memory only: it lasts as long as the Inkswell tab, like an editor tab's
 * own scroll position.
 *
 * The scene's undo history rides along (#86: a cut couldn't be undone once you
 * had switched scenes and come back). It is kept with the exact text it was
 * recorded on and handed back only for that text: undo steps are changes to
 * one particular document, and replayed on any other (a sync, an edit in a
 * normal tab) they would corrupt the scene. Fewer histories are kept than
 * places, since each holds its scene's whole text.
 */

export interface EditorPlace<S> {
  anchor: number;
  head: number;
  /** Document length when recorded. A scroll snapshot only fits that text. */
  docLength: number;
  /** The editor's own scroll position (opaque to this module), or null where
   *  something else scrolls (the stream's page). */
  scroll: S | null;
  /** Hand the keyboard back to the editor when this place is restored. */
  focus: boolean;
}

export interface RecalledPlace<S> {
  anchor: number;
  head: number;
  /** Null when there was none, or the text changed length since (a sync, an
   *  edit in another tab): the caller scrolls to the cursor instead. */
  scroll: S | null;
  focus: boolean;
}

const clamp = (n: number, max: number): number => Math.max(0, Math.min(n, max));

/** An undo history (opaque here) and the exact text it belongs to. */
interface KeptUndo<H> {
  text: string;
  history: H;
}

export class EditorPlaces<S, H = unknown> {
  /** Insertion-ordered, oldest first (a Map keeps that order). */
  private places = new Map<string, EditorPlace<S>>();
  /** Same order rule, but a shorter list: each entry holds a whole scene. */
  private undo = new Map<string, KeptUndo<H>>();

  constructor(
    private limit = 200,
    private undoLimit = 30
  ) {}

  remember(path: string, place: EditorPlace<S>): void {
    this.places.delete(path);
    this.places.set(path, place);
    while (this.places.size > this.limit) {
      const oldest = this.places.keys().next();
      if (oldest.done) break;
      this.places.delete(oldest.value);
    }
  }

  /**
   * The place recorded for `path`, fitted to a document `docLength` long.
   * `focus` is handed out once: a later rebuild of the same scene decides
   * afresh whether the editor had the keyboard.
   */
  recall(path: string, docLength: number): RecalledPlace<S> | null {
    const place = this.places.get(path);
    if (!place) return null;
    const focus = place.focus;
    place.focus = false;
    return {
      anchor: clamp(place.anchor, docLength),
      head: clamp(place.head, docLength),
      scroll: place.docLength === docLength ? place.scroll : null,
      focus,
    };
  }

  forget(path: string): void {
    this.places.delete(path);
    this.undo.delete(path);
  }

  /**
   * Keep `history` for the scene at `path`, whose editor holds `text` right
   * now. Null (nothing to undo or redo) drops any history kept before.
   */
  rememberUndo(path: string, text: string, history: H | null): void {
    this.undo.delete(path);
    if (history === null) return;
    this.undo.set(path, { text, history });
    while (this.undo.size > this.undoLimit) {
      const oldest = this.undo.keys().next();
      if (oldest.done) break;
      this.undo.delete(oldest.value);
    }
  }

  /**
   * The history kept for `path`, if the scene's text is still exactly what it
   * was recorded on; null otherwise (and the history is dropped: the scene
   * has moved on without it).
   */
  recallUndo(path: string, text: string): H | null {
    const kept = this.undo.get(path);
    if (!kept) return null;
    if (kept.text !== text) {
      this.undo.delete(path);
      return null;
    }
    return kept.history;
  }
}
