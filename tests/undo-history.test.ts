/**
 * #86: a scene's undo history survives switching scenes. Write builds a new
 * editor per visit; the panel keeps the old editor's history in EditorPlaces
 * with the exact text it belongs to, and seeds the next editor with it.
 */
import { describe, expect, it } from "vitest";
import { redo, undo, undoDepth } from "@codemirror/commands";
import { EditorState, Transaction } from "@codemirror/state";
import { EditorPlaces } from "../src/views/editor-place";
import { historyExtension, undoHistoryOf } from "../src/views/undo-history";

function run(state: EditorState, cmd: typeof undo): EditorState {
  let next = state;
  cmd({ state, dispatch: (tr: Transaction) => (next = tr.state) });
  return next;
}

/** An editor state as Write builds it: a doc and (maybe) a kept history. */
const editorFor = (doc: string, kept: unknown = null) =>
  EditorState.create({ doc, extensions: [historyExtension(kept)] });

describe("undo history across editors", () => {
  it("a new editor for the same text can undo what the old one did", () => {
    let a = editorFor("The lamp was lit. The door was shut.");
    a = a.update({ changes: { from: 17, to: 36, insert: "" }, userEvent: "delete.cut" }).state;
    expect(a.doc.toString()).toBe("The lamp was lit.");

    let b = editorFor(a.doc.toString(), undoHistoryOf(a));
    expect(undoDepth(b)).toBe(1);
    b = run(b, undo);
    expect(b.doc.toString()).toBe("The lamp was lit. The door was shut.");
    b = run(b, redo);
    expect(b.doc.toString()).toBe("The lamp was lit.");
  });

  it("has nothing to carry when there is nothing to undo or redo", () => {
    expect(undoHistoryOf(editorFor("Untouched."))).toBeNull();
  });

  it("an editor without a kept history starts empty", () => {
    expect(undoDepth(editorFor("Fresh."))).toBe(0);
  });
});

describe("EditorPlaces undo memory", () => {
  it("hands a history back only for the exact text it was recorded on", () => {
    const places = new EditorPlaces<null, string>();
    places.rememberUndo("A.md", "after the cut", "H");
    expect(places.recallUndo("A.md", "after the cut")).toBe("H");
    expect(places.recallUndo("A.md", "after the cut")).toBe("H"); // not handed out once
    expect(places.recallUndo("B.md", "after the cut")).toBeNull();
  });

  it("drops a history whose scene changed meanwhile (a sync, an edit in a tab)", () => {
    const places = new EditorPlaces<null, string>();
    places.rememberUndo("A.md", "text", "H");
    expect(places.recallUndo("A.md", "text, edited elsewhere")).toBeNull();
    expect(places.recallUndo("A.md", "text")).toBeNull();
  });

  it("a later empty history replaces an older one", () => {
    const places = new EditorPlaces<null, string>();
    places.rememberUndo("A.md", "text", "H");
    places.rememberUndo("A.md", "text", null);
    expect(places.recallUndo("A.md", "text")).toBeNull();
  });

  it("keeps only the most recent scenes, and forget() clears one", () => {
    const places = new EditorPlaces<null, string>(200, 2);
    places.rememberUndo("A.md", "a", "HA");
    places.rememberUndo("B.md", "b", "HB");
    places.rememberUndo("A.md", "a", "HA2"); // A is now the newest
    places.rememberUndo("C.md", "c", "HC"); // evicts B, the oldest
    expect(places.recallUndo("B.md", "b")).toBeNull();
    expect(places.recallUndo("A.md", "a")).toBe("HA2");
    places.forget("C.md");
    expect(places.recallUndo("C.md", "c")).toBeNull();
  });

  it("end to end: switch away and back, then undo the cut", () => {
    const places = new EditorPlaces<null>();
    let a = editorFor("Keep this. Cut this.");
    a = a.update({ changes: { from: 10, to: 20, insert: "" }, userEvent: "delete.cut" }).state;
    places.rememberUndo("A.md", a.doc.toString(), undoHistoryOf(a)); // leaving scene A
    // ...scene B is edited meanwhile; A's saved text on disk is unchanged...
    const onDisk = "Keep this.";
    let back = editorFor(onDisk, places.recallUndo("A.md", onDisk));
    back = run(back, undo);
    expect(back.doc.toString()).toBe("Keep this. Cut this.");
  });
});
