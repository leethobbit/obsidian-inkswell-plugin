/**
 * What a click on a scene does in the sidebar and in Write's side column.
 *
 * "Open scenes from the sidebar in" picks what a plain click does; Ctrl/Cmd is
 * always the other one, so whichever the writer chose, both are one click away.
 * A middle click always opens a new tab.
 */

import { Keymap } from "obsidian";

export type SceneClick = "plain" | "mod" | "middle";

/** Inkswell's Write; the note tab you have open; a new tab. */
export type SceneDestination = "write" | "here" | "tab";

export function sceneDestination(target: "write" | "tab", click: SceneClick): SceneDestination {
  if (click === "middle") return "tab";
  if (target === "write") return click === "mod" ? "tab" : "write";
  return click === "mod" ? "write" : "here";
}

/** Click, Ctrl/Cmd-click, middle click and Enter on `el` all call `open`.
 *  `Keymap.isModEvent` is Cmd on macOS, where Ctrl-click is the context menu. */
export function onSceneClick(el: HTMLElement, open: (click: SceneClick) => void): void {
  const kind = (e: MouseEvent | KeyboardEvent): SceneClick => (Keymap.isModEvent(e) ? "mod" : "plain");
  el.addEventListener("click", (e) => open(kind(e)));
  el.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target === el) open(kind(e));
  });
  // A middle button press would start Windows' autoscroll.
  el.addEventListener("mousedown", (e) => {
    if (e.button === 1) e.preventDefault();
  });
  el.addEventListener("auxclick", (e) => {
    if (e.button !== 1) return;
    e.preventDefault();
    open("middle");
  });
}
