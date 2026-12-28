/**
 * Shared row renderers for revision work — the ONE place a to-do marker row or
 * a decision row is built. Consumed by the merged Revise → Revision log panel and the
 * Write → Revision sidebar, so the two surfaces can't drift apart.
 *
 * Marker rows jump to the marker on click, and "Move to log" takes one out of
 * the prose into the log as an applied entry (#83, `move-to-log.ts`).
 * Decision rows are interactive: checkbox = applied/reopen, click text = edit
 * in the modal, row menu = Edit…/Delete. Persistence is an injected callback —
 * the hosting surface decides how a write is followed up (e.g. the Revise
 * panel marks it as a self-write for the host's soft-refresh path).
 */

import { App, Menu, setIcon, setTooltip } from "obsidian";
import { MessageKey, t } from "../i18n";
import { attachRowMenu } from "../lib/row-menu";
import { DEFAULT_MARKERS, GapHit, MarkerSet, markerLabel } from "../lib/placeholders";
import { Project } from "../projects/types";
import { SceneClick, onSceneClick } from "../scenes/scene-clicks";
import { decisionType, removeDecision, setDecisionStatus } from "./decisions";
import { RevisionModal } from "./revision-modal";
import { REVISION_TYPES, RevisionDecision, RevisionPriority } from "./types";
import { RevisionGroup } from "./revision-work";

/** Legacy priority badge: the stored value → its display label. */
const PRIORITY_LABEL: Record<RevisionPriority, MessageKey> = {
  low: "revision.priority.low",
  med: "revision.priority.med",
  high: "revision.priority.high",
};

/** Go to a marker in its scene: the surface decides where that click opens it. */
export type MarkerJump = (path: string, hit: GapHit, click: SceneClick) => void;

export interface DecisionRowContext {
  app: App;
  /**
   * Persist a decision-list transform (applied against the CURRENT stored list,
   * never a render-time snapshot). The surface adds any follow-up, e.g.
   * selfWrites marking.
   */
  persist: (
    project: Project,
    transform: (current: RevisionDecision[]) => RevisionDecision[]
  ) => void;
  /** Threaded into the modal so its saves get the same follow-up. */
  markWrite?: (path: string) => void;
  /** The effective to-do markers, resolved at render time (badge labels). */
  markers?: MarkerSet;
  /** "Move to log" on a marker row; the row has no such button without it. */
  moveToLog?: (project: Project, scene: { title: string; path: string }, hit: GapHit) => void;
}

/** One inline to-do marker: kind badge + line + excerpt; click jumps to it,
 *  and its button (when `onMove` is given) moves it into the log. */
export function renderMarkerRow(
  parent: HTMLElement,
  path: string,
  hit: GapHit,
  onJump: MarkerJump,
  markers: MarkerSet = DEFAULT_MARKERS,
  onMove?: () => void
): void {
  const row = parent.createDiv({ cls: "inkswell-todos__row" });
  // Custom markers share one badge style; shipped ones keep their own hue.
  const custom = markers.byId.get(hit.kind)?.custom ?? !markers.byId.has(hit.kind);
  row.createSpan({
    cls: `inkswell-todos__kind inkswell-todos__kind--${custom ? "custom" : hit.kind}`,
    text: markerLabel(markers, hit.kind),
  });
  row.createSpan({ cls: "inkswell-todos__line", text: t("todo.row.line", { line: hit.line }) });
  row.createSpan({ cls: "inkswell-todos__text", text: hit.excerpt });
  onSceneClick(row, (click) => onJump(path, hit, click));
  if (onMove) {
    const move = row.createEl("button", { cls: "clickable-icon inkswell-todos__move" });
    setIcon(move, "check");
    move.setAttribute("aria-label", t("todo.moveToLog"));
    setTooltip(move, t("todo.moveToLog.hint"));
    move.onclick = (e) => {
      e.stopPropagation(); // not a jump
      move.disabled = true;
      onMove();
    };
  }
}

/** One logged decision: applied checkbox, click-to-edit text, Edit…/Delete menu. */
export function renderDecisionRow(
  parent: HTMLElement,
  project: Project,
  d: RevisionDecision,
  ctx: DecisionRowContext
): void {
  const row = parent.createDiv({ cls: "inkswell-revision__row" });
  if (d.status === "applied") row.addClass("is-applied");

  const check = row.createEl("input", { type: "checkbox" });
  check.checked = d.status === "applied";
  check.setAttribute("aria-label", d.status === "applied" ? t("revision.row.reopen") : t("revision.row.markApplied"));
  check.onchange = () =>
    ctx.persist(project, (cur) =>
      setDecisionStatus(cur, d.id, check.checked ? "applied" : "pending")
    );

  const openEdit = () =>
    new RevisionModal(ctx.app, project, d.scene, "", d, ctx.markWrite).open();

  // Uniform decision row: click the text to edit it, regardless of whether it's
  // scene-anchored or project-wide (navigation lives on the scene group header).
  const body = row.createDiv({ cls: "inkswell-revision__body" });
  const textEl = body.createDiv({ cls: "inkswell-revision__text", text: d.text });
  textEl.setAttribute("aria-label", t("revision.row.edit"));
  textEl.onclick = openEdit;
  const meta = body.createDiv({ cls: "inkswell-revision__meta" });
  const type = decisionType(d);
  const typeLabel = REVISION_TYPES.find((rt) => rt.id === type)?.label ?? type;
  meta.createSpan({ cls: `inkswell-revision__type inkswell-revision__type--${type}`, text: typeLabel });
  if (d.priority) {
    const priKey = PRIORITY_LABEL[d.priority];
    meta.createSpan({
      cls: `inkswell-revision__pri inkswell-revision__pri--${d.priority}`,
      // An unknown stored value (hand-edited frontmatter) still shows as-is.
      text: priKey ? t(priKey) : d.priority,
    });
  }

  attachRowMenu(row, row, () => {
    const menu = new Menu();
    menu.addItem((i) => i.setTitle(t("revision.row.menuEdit")).setIcon("pencil").onClick(openEdit));
    menu.addSeparator();
    menu.addItem((i) =>
      i
        .setTitle(t("common.delete"))
        .setIcon("trash")
        .onClick(() => ctx.persist(project, (cur) => removeDecision(cur, d.id)))
    );
    return menu;
  });
}

/** A group's rows in canonical order: decisions first (scene-level directives
 *  you hold in mind, in the order they were logged), then markers in prose
 *  order (worked top to bottom). */
export function renderRevisionGroupItems(
  box: HTMLElement,
  project: Project,
  g: RevisionGroup,
  ctx: DecisionRowContext,
  onJump: MarkerJump
): void {
  for (const d of g.decisions) renderDecisionRow(box, project, d, ctx);
  const path = g.path;
  if (!path) return;
  const move = ctx.moveToLog;
  for (const hit of g.todos) {
    const onMove = move ? () => move(project, { title: g.title, path }, hit) : undefined;
    renderMarkerRow(box, path, hit, onJump, ctx.markers, onMove);
  }
}
