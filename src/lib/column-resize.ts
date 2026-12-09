/**
 * A draggable divider for a column on the RIGHT of it: drag (dragging left
 * widens the column), double-click to go back to the default, or focus it and
 * use the arrow keys (Home resets). Write's side panel, Home's scene details and
 * the Codex entry pane share it (#84). The caller owns the width: it clamps,
 * applies (usually one CSS variable, so a drag re-lays-out without rebuilding
 * anything) and saves.
 */

export interface ColumnResize {
  /** Accessible name of the divider. */
  label: string;
  /** The column's rendered width now, in px. */
  current: () => number;
  /** Show `width` (null = the default). `done`: a gesture ended, so save it. */
  set: (width: number | null, done: boolean) => void;
  /** Px per arrow-key press. */
  step: number;
}

export function wireColumnResize(handle: HTMLElement, r: ColumnResize): void {
  handle.setAttribute("role", "separator");
  handle.setAttribute("aria-orientation", "vertical");
  handle.setAttribute("aria-label", r.label);
  handle.tabIndex = 0;

  let drag: { x: number; width: number; last: number | null } | null = null;
  handle.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    // Keep the caret where it is, and don't start a text selection.
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, width: r.current(), last: null };
    handle.classList.add("is-dragging");
  });
  handle.addEventListener("pointermove", (e) => {
    if (!drag) return;
    drag.last = drag.width + (drag.x - e.clientX);
    r.set(drag.last, false);
  });
  const end = () => {
    if (!drag) return;
    const last = drag.last;
    drag = null;
    handle.classList.remove("is-dragging");
    // A click without a move changes nothing, so there's nothing to save.
    if (last !== null) r.set(last, true);
  };
  handle.addEventListener("pointerup", end);
  handle.addEventListener("pointercancel", end);
  handle.addEventListener("dblclick", () => r.set(null, true));
  handle.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft") r.set(r.current() + r.step, true);
    else if (e.key === "ArrowRight") r.set(r.current() - r.step, true);
    else if (e.key === "Home") r.set(null, true);
    else return;
    e.preventDefault();
  });
}
