// @vitest-environment happy-dom
/**
 * Which menu a right-click in Write opens. Obsidian's own menu (the spelling
 * corrections) only comes when nobody claims the click, and only finds the
 * misspelled word when Shift hasn't stretched the selection first.
 */
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Platform } from "obsidian";
import { createSceneEditor } from "../src/views/scene-editor";

let view: EditorView | null = null;

function editor(onContextMenu = vi.fn()) {
  const parent = document.body.appendChild(document.createElement("div"));
  const outside = vi.fn();
  parent.addEventListener("contextmenu", outside);
  view = createSceneEditor({ parent, doc: "She recieved it.", onChange: () => {}, onBlur: () => {}, onContextMenu });
  const fire = (type: string, init: MouseEventInit) => {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true, button: 2, ...init });
    view!.contentDOM.dispatchEvent(e);
    return e;
  };
  return { fire, onContextMenu, outside, view };
}

afterEach(() => {
  view?.destroy();
  view = null;
  document.body.innerHTML = "";
  (Platform as { isMobileApp: boolean }).isMobileApp = false;
});

describe("right-click in Write", () => {
  it("opens Write's menu and nothing else", () => {
    const { fire, onContextMenu } = editor();
    expect(fire("mousedown", {}).defaultPrevented).toBe(false);
    expect(fire("contextmenu", {}).defaultPrevented).toBe(true);
    expect(onContextMenu).toHaveBeenCalledOnce();
  });

  it("with Shift, leaves the click to Obsidian and keeps the selection as it was", () => {
    const { fire, onContextMenu, outside, view } = editor();
    view.dispatch({ selection: { anchor: 16 } });
    expect(fire("mousedown", { shiftKey: true }).defaultPrevented).toBe(true);
    expect(view.hasFocus).toBe(true);
    expect(view.state.selection.main).toMatchObject({ from: 16, to: 16 });
    expect(fire("contextmenu", { shiftKey: true }).defaultPrevented).toBe(false);
    expect(onContextMenu).not.toHaveBeenCalled();
    expect(outside).not.toHaveBeenCalled();
  });

  it("opens Write's menu from the keyboard's menu key, Shift or not", () => {
    const { fire } = editor();
    expect(fire("contextmenu", { shiftKey: true, button: 0 }).defaultPrevented).toBe(true);
  });

  it("opens Write's menu on phones and tablets, with or without Shift", () => {
    (Platform as { isMobileApp: boolean }).isMobileApp = true;
    const { fire, onContextMenu } = editor();
    expect(fire("contextmenu", { shiftKey: true }).defaultPrevented).toBe(true);
    expect(onContextMenu).toHaveBeenCalledOnce();
  });
});
