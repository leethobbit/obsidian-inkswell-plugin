/**
 * Keep focus, caret, and in-flight text alive across a DOM rebuild.
 *
 * Inline form fields (codex profile, scene meta) are recreated wholesale when
 * their panel re-renders. If that happens while the user is typing, the fresh
 * element is seeded from (possibly stale) frontmatter with the caret at 0 —
 * on mobile that manifests as text entering backwards. Rebuilds that must
 * happen (chip lists refreshing, an external change landing mid-edit) get
 * wrapped in `preserveFocus`, which re-finds the recreated field by its
 * stable tag and restores what the user had.
 *
 * Fields opt in via `tagField(el, "scope:key")` — the tag must be unique
 * within the rebuilt subtree.
 */

/** How much of the field's state can be carried across the rebuild.
 *  `setSelectionRange` THROWS on inputs that don't support selection
 *  (number, checkbox, date…), so caret restore is opt-in by input type. */
type RestoreMode = "text" | "value" | "focus";

/** Input types where value + caret restore are both valid. */
const SELECTABLE_TYPES = new Set(["text", "search", "url", "tel", "password"]);

interface SavedField {
  /** The focused element itself (the rebuild may remove it). */
  el: HTMLElement;
  key: string;
  mode: RestoreMode;
  value: string;
  selectionStart: number | null;
  selectionEnd: number | null;
  scrollTop: number;
}

/** Stamp a stable identity on a rebuilt-able field so it can be re-found. */
export function tagField(el: HTMLElement, key: string): void {
  el.dataset.inkswellField = key;
}

function modeFor(el: HTMLElement): RestoreMode {
  if (el.instanceOf(HTMLTextAreaElement)) return "text";
  if (el.instanceOf(HTMLInputElement)) {
    if (SELECTABLE_TYPES.has(el.type)) return "text";
    // Number and date inputs keep an uncommitted value across a rebuild; they
    // have no caret to restore.
    if (el.type === "number" || el.type === "date") return "value";
  }
  return "focus"; // selects, checkboxes, anything else
}

/** Value/selection live only on inputs and textareas. Obsidian's `instanceOf`
 *  is used throughout — plain `instanceof` breaks across popout windows. */
function asText(el: HTMLElement): HTMLInputElement | HTMLTextAreaElement | null {
  if (el.instanceOf(HTMLInputElement)) return el;
  if (el.instanceOf(HTMLTextAreaElement)) return el;
  return null;
}

function capture(scope: HTMLElement): SavedField | null {
  const ae = scope.doc.activeElement;
  if (!ae?.instanceOf(HTMLElement) || !scope.contains(ae)) return null;
  const key = ae.dataset.inkswellField;
  if (!key) return null;
  const mode = modeFor(ae);
  const text = asText(ae);
  return {
    el: ae,
    key,
    mode,
    value: text ? text.value : "",
    selectionStart: mode === "text" && text ? text.selectionStart : null,
    selectionEnd: mode === "text" && text ? text.selectionEnd : null,
    scrollTop: text ? text.scrollTop : 0,
  };
}

function restore(scope: HTMLElement, saved: SavedField): void {
  const el = Array.from(
    scope.querySelectorAll<HTMLElement>("[data-inkswell-field]")
  ).find((c) => c.dataset.inkswellField === saved.key);
  if (!el) return;
  const text = asText(el);
  if (saved.mode !== "focus" && text) {
    // The live value wins over the recreated one: the user may have typed
    // text that never hit `onchange`, and the rebuild seeded the element from
    // frontmatter that doesn't have it yet. Dropping keystrokes is worse than
    // briefly shadowing an external edit.
    if (text.value !== saved.value) text.value = saved.value;
  }
  // On touch devices focusing a <select> opens its native picker — refocusing
  // the rebuilt one after a pick reopened the menu, bound to the select the
  // rebuild just removed, so it couldn't be used (#47). A date input's picker
  // is the same kind of native dialog. Desktop keeps focus for keyboard flow;
  // focusing either there opens nothing.
  const picker = el.tagName === "SELECT" || (el.instanceOf(HTMLInputElement) && el.type === "date");
  if (picker && scope.doc.body.classList.contains("is-mobile")) return;
  el.focus({ preventScroll: true });
  if (saved.mode === "text" && text) {
    const end = saved.value.length;
    const from = Math.min(saved.selectionStart ?? end, end);
    const to = Math.min(saved.selectionEnd ?? end, end);
    text.setSelectionRange(from, to);
    text.scrollTop = saved.scrollTop;
  }
}

/** Each field {@link commitFocusedField} blurred, with that commit's number. */
const committedAt = new WeakMap<HTMLElement, number>();
let commits = 0;

/**
 * Run `rebuild` (which may tear down and recreate everything under `scope`),
 * then hand focus, caret, and any un-committed text back to the field the
 * user was in. A no-op when nothing tagged inside `scope` is focused.
 */
export function preserveFocus(scope: HTMLElement, rebuild: () => void): void {
  const saved = capture(scope);
  const before = commits;
  rebuild();
  // A rebuild that committed the field on purpose ({@link commitFocusedField}:
  // it now shows another scene, or the field went away) leaves it committed.
  // Restoring would carry its text into whatever field now has the same tag,
  // e.g. one scene's synopsis into the next scene's.
  if (saved && (committedAt.get(saved.el) ?? 0) <= before) restore(scope, saved);
}

/**
 * Commit the focused field's pending edit before `scope` is torn down: if the
 * active element is an input/textarea/select inside `scope`, blur it, which
 * fires its `change` event synchronously when the value differs. Needed for
 * autosave-on-change forms hosted in modals — Escape / backdrop-click empties
 * the modal DOM without a blur, silently dropping whatever was typed into the
 * still-focused field. The same goes for a view closing or the app quitting,
 * and for a panel region rebuilt to show something else (Write's side column):
 * removing the focused element fired no blur in older Chromium, and WebKit is
 * unverified. (Chromium 142, desktop Obsidian 1.12.7, fires change, blur and
 * focusout on removal, measured 2026-12-24; don't drop this commit for that:
 * phones and older builds still need it.) (Explicit-submit
 * dialogs where Escape means CANCEL must NOT call this.) An enclosing
 * {@link preserveFocus} doesn't hand focus back to a field committed here.
 */
export function commitFocusedField(scope: HTMLElement): void {
  const ae = scope.doc.activeElement;
  if (!ae?.instanceOf(HTMLElement) || !scope.contains(ae)) return;
  if (
    ae.instanceOf(HTMLInputElement) ||
    ae.instanceOf(HTMLTextAreaElement) ||
    ae.instanceOf(HTMLSelectElement)
  ) {
    committedAt.set(ae, ++commits);
    ae.blur();
  }
}
