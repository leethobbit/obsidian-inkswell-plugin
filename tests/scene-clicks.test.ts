// @vitest-environment happy-dom
/**
 * Where a click on a scene opens it, and that opening "here" never costs the
 * writer a tab: a tab already showing the scene wins, else Obsidian's own rule
 * for its file list (`getLeaf(false)`) picks one.
 */
import { describe, expect, it, vi } from "vitest";
import { FileView } from "obsidian";
import { SceneClick, onSceneClick, sceneDestination } from "../src/scenes/scene-clicks";
import { openFileAt } from "../src/scenes/scene-actions";

describe("sceneDestination", () => {
  it("Ctrl/Cmd-click is always the place a click doesn't go", () => {
    expect(sceneDestination("write", "plain")).toBe("write");
    expect(sceneDestination("write", "mod")).toBe("tab");
    expect(sceneDestination("tab", "plain")).toBe("here");
    expect(sceneDestination("tab", "mod")).toBe("write");
  });

  it("a middle click is a new tab either way", () => {
    expect(sceneDestination("write", "middle")).toBe("tab");
    expect(sceneDestination("tab", "middle")).toBe("tab");
  });
});

describe("onSceneClick", () => {
  const wired = () => {
    const el = document.body.appendChild(document.createElement("div"));
    const inner = el.appendChild(document.createElement("button"));
    const got: SceneClick[] = [];
    onSceneClick(el, (c) => got.push(c));
    return { el, inner, got };
  };

  it("tells a click, a Ctrl/Cmd-click, a middle click and Enter apart", () => {
    const { el, got } = wired();
    el.dispatchEvent(new MouseEvent("click"));
    el.dispatchEvent(new MouseEvent("click", { ctrlKey: true }));
    el.dispatchEvent(new MouseEvent("click", { metaKey: true }));
    el.dispatchEvent(new MouseEvent("auxclick", { button: 1 }));
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true }));
    expect(got).toEqual(["plain", "mod", "mod", "middle", "plain", "mod"]);
  });

  it("ignores a right click, other keys, and Enter on a button inside the row", () => {
    const { el, inner, got } = wired();
    el.dispatchEvent(new MouseEvent("auxclick", { button: 2 }));
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
    inner.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(got).toEqual([]);
  });
});

describe("openFileAt", () => {
  const LEFT = {};
  const loaded = (path: string, navigation = true) => ({
    view: Object.assign(Object.create(FileView.prototype) as object, { file: { path }, navigation }),
    setEphemeralState: vi.fn(),
  });
  const deferred = (path: string, root: object = {}) => ({
    isDeferred: true,
    view: {},
    getRoot: () => root,
    getViewState: () => ({ type: "markdown", state: { file: path } }),
    setEphemeralState: vi.fn(),
  });
  const workspace = (...leaves: object[]) => {
    const fresh = { openFile: vi.fn() };
    const ws = {
      leftSplit: LEFT,
      rightSplit: {},
      iterateAllLeaves: (cb: (l: unknown) => void) => leaves.forEach((l) => cb(l)),
      revealLeaf: vi.fn(() => Promise.resolve()),
      setActiveLeaf: vi.fn(),
      getLeaf: vi.fn(() => fresh),
    };
    return { app: { workspace: ws } as never, ws, fresh };
  };
  const file = { path: "A.md" } as never;

  it("reuses the open note tab for 'here' and asks for a new one for 'tab'", () => {
    const { app, ws, fresh } = workspace();
    openFileAt(app, file, "here");
    expect(ws.getLeaf).toHaveBeenLastCalledWith(false);
    expect(fresh.openFile).toHaveBeenLastCalledWith(file, { active: true });
    openFileAt(app, file, "tab");
    expect(ws.getLeaf).toHaveBeenLastCalledWith("tab");
  });

  it("goes to the tab that already shows the file, at the line asked for", async () => {
    for (const existing of [loaded("A.md"), deferred("A.md")]) {
      const { app, ws } = workspace(loaded("B.md"), existing);
      openFileAt(app, file, "here", 12);
      expect(ws.getLeaf).not.toHaveBeenCalled();
      expect(ws.setActiveLeaf).toHaveBeenCalledWith(existing, { focus: true });
      await vi.waitFor(() => expect(existing.setEphemeralState).toHaveBeenCalledWith({ line: 12 }));
    }
  });

  it("isn't fooled by a pane about the file, such as Backlinks", () => {
    const { app, ws, fresh } = workspace(loaded("A.md", false), deferred("A.md", LEFT));
    openFileAt(app, file, "here");
    expect(ws.setActiveLeaf).not.toHaveBeenCalled();
    expect(fresh.openFile).toHaveBeenCalledWith(file, { active: true });
  });

  it("opens a file at a line", () => {
    const { app, fresh } = workspace();
    openFileAt(app, file, "here", 3);
    expect(fresh.openFile).toHaveBeenCalledWith(file, { active: true, eState: { line: 3 } });
  });
});
