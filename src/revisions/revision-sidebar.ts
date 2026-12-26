/**
 * Write → Revision log: the "Revision log" panel in the Write tab's right-column slot.
 * Shows outstanding revision work for the whole project, grouped by scene with the
 * scene you're writing first: inline to-do markers (jump straight to them in the
 * editor) and logged Revision Log decisions (mark applied, edit, delete, or log a
 * new one) — so you can see and act on what's left without leaving Write.
 *
 * Read-mostly composition over the pure `buildRevisionGroups` + the shared
 * `scanProjectTodos`; mutations reuse the same decision ops as Revise → Revision log,
 * so the two stay in sync. Async (marker scan) with a stale-guard token.
 *
 * A scene switch or a save doesn't draw the list again (`update`): each group's
 * element stays while its signature is unchanged, and only the groups that
 * changed are drawn (`revision-list.ts`). The marker scan re-reads only the
 * scenes that changed (`todo-scan-cache.ts`), and a collapsed group's rows are
 * drawn when it's first opened.
 */

import { App, TFile } from "obsidian";
import { t } from "../i18n";
import { tryFileOp } from "../lib/notify";
import { DEFAULT_MARKERS, MarkerSet } from "../lib/placeholders";
import { ActiveProject, resolveActive } from "../projects/active-project";
import { ProjectStore } from "../projects/project-store";
import { Project, isMultiScene } from "../projects/types";
import { RightPanel } from "../views/right-panel";
import { decisionsOf, filterDecisions } from "./decisions";
import { persistRevisions } from "./revisions";
import { RevisionModal } from "./revision-modal";
import { DecisionRowContext, renderRevisionGroupItems } from "./revision-rows";
import { MoveToLogHooks, moveMarkerToLog } from "./move-to-log";
import { scanProjectTodos } from "./todos-scan";
import { TodoScanCache } from "./todo-scan-cache";
import { RevisionDecision } from "./types";
import { RevisionGroup, buildRevisionGroups } from "./revision-work";
import { bookSignature, groupSignature, placements, planGroups, uniqueKeys } from "./revision-list";

/** Jump into the Write editor: markers carry body offsets, so from/to are set. */
export type RevisionJump = (path: string, from?: number, to?: number) => void;

/** The group list on screen, kept for in-place updates. */
interface DrawnList {
  el: HTMLElement;
  /** `bookSignature` of the book it was drawn for. */
  book: string;
  /** The marker set its badges were drawn with. */
  markers: MarkerSet;
  /** Each drawn group's element and signature, by unique key. */
  groups: Map<string, { el: HTMLElement; sig: string }>;
  /** The keys in list (= DOM) order. */
  order: string[];
}

export class RevisionSidebar implements RightPanel {
  readonly id = "revision";
  /** Read on every render of the switcher, so it follows the active catalog. */
  get label(): string {
    return t("revise.sidebar.label");
  }

  private host: HTMLElement | null = null;
  private file: TFile | null = null;
  /** The book as of the latest render/update; toolbar actions read it when clicked. */
  private project: Project | null = null;
  private showApplied = false;
  /** Bumped per render/update so a slow marker scan can't fill a stale pane. */
  private token = 0;
  private list: DrawnList | null = null;
  private scanCache = new TodoScanCache();

  constructor(
    private app: App,
    private store: ProjectStore,
    private active: ActiveProject,
    private onJump: RevisionJump,
    /** The effective to-do markers, read at render time (gotcha 17). */
    private getMarkers: () => MarkerSet = () => DEFAULT_MARKERS,
    /** Write's editor, which may hold a scene "Move to log" rewrites; no
     *  "Move to log" button without it. */
    private editor?: Pick<MoveToLogHooks, "flush" | "changed" | "beforeWrite">
  ) {}

  render(host: HTMLElement, file: TFile | null): void {
    this.host = host;
    this.file = file;
    this.list = null;
    host.empty();
    host.addClass("inkswell-revsidebar");

    const project = this.resolveProject();
    this.project = project;
    if (!project) {
      host.createDiv({
        cls: "inkswell-inspector__empty",
        text: t("revise.sidebar.noProject"),
      });
      return;
    }

    // Toolbar: log a decision for the current scene + reveal applied ones.
    const bar = host.createDiv({ cls: "inkswell-revsidebar__bar" });
    const add = bar.createEl("button", { cls: "inkswell-revsidebar__add", text: t("revise.logDecision") });
    add.onclick = () => {
      const current = this.project;
      if (current) new RevisionModal(this.app, current, this.currentSceneTitle(current), "").open();
    };
    const toggle = bar.createEl("label", { cls: "inkswell-revsidebar__toggle" });
    const cb = toggle.createEl("input", { type: "checkbox" });
    cb.checked = this.showApplied;
    cb.onchange = () => {
      this.showApplied = cb.checked;
      if (this.host) this.render(this.host, this.file);
    };
    toggle.createSpan({ text: t("revise.showApplied") });

    const el = host.createDiv({ cls: "inkswell-revsidebar__list" });
    el.createDiv({ cls: "inkswell-stats__muted", text: t("revise.scanning") });
    const list: DrawnList = {
      el,
      book: bookSignature(project),
      markers: this.getMarkers(),
      groups: new Map(),
      order: [],
    };
    this.list = list;
    this.fill(project, list);
  }

  /**
   * Follow another scene or a save without drawing the list again: the groups
   * that changed are redrawn, the rest stay as they are (opened ones stay
   * open). False when the list must be drawn afresh: nothing drawn in `host`,
   * another book (or its scenes changed), another marker set.
   */
  update(host: HTMLElement, file: TFile | null): boolean {
    const list = this.list;
    if (host !== this.host || !list || list.el.parentElement !== host) return false;
    const project = this.resolveProject();
    if (!project || bookSignature(project) !== list.book || this.getMarkers() !== list.markers) {
      return false;
    }
    this.file = file;
    this.project = project;
    this.fill(project, list);
    return true;
  }

  // --- Data ------------------------------------------------------------------

  private resolveProject(): Project | null {
    const projects = this.store.getProjects().filter((p) => p.draft.format === "scenes");
    const project = resolveActive(projects, this.active.get());
    return project && isMultiScene(project.draft) ? project : null;
  }

  private fill(project: Project, list: DrawnList): void {
    const token = ++this.token;
    void this.build(project).then((groups) => {
      // Stale: updated again meanwhile, redrawn, or the panel swapped away.
      if (token !== this.token || this.list !== list) return;
      this.reconcile(list, project, groups);
    });
  }

  private async build(project: Project): Promise<RevisionGroup[]> {
    const todos = await scanProjectTodos(this.app, project.scenes, this.getMarkers(), this.scanCache);
    const all = decisionsOf(project);
    const decisions = this.showApplied ? all : filterDecisions(all, { status: "pending" });
    return buildRevisionGroups(project.scenes, todos, decisions, this.file?.path ?? null);
  }

  private currentSceneTitle(project: Project): string | null {
    const path = this.file?.path;
    return (path && project.scenes.find((s) => s.path === path)?.title) || null;
  }

  // --- Rendering -------------------------------------------------------------

  /** Make the list show `groups`, drawing only the groups that changed. */
  private reconcile(list: DrawnList, project: Project, groups: RevisionGroup[]): void {
    const el = list.el;
    if (groups.length === 0) {
      el.empty();
      el.createDiv({ cls: "inkswell-stats__muted", text: t("revise.sidebar.empty") });
      list.groups = new Map();
      list.order = [];
      return;
    }
    const keys = uniqueKeys(groups.map((g) => g.key));
    const next = groups.map((g, i) => ({ key: keys[i], sig: groupSignature(g) }));
    const drawn = new Map<string, string>();
    for (const [key, g] of list.groups) drawn.set(key, g.sig);
    const plan = planGroups(drawn, next);

    // Off the page: groups that went or changed, and the "Scanning…" / empty line.
    const kept = new Set<Element>();
    for (const key of plan.keep) {
      const g = list.groups.get(key);
      if (g) kept.add(g.el);
    }
    for (const child of Array.from(el.children)) if (!kept.has(child)) child.remove();

    const groupEls = new Map<string, { el: HTMLElement; sig: string }>();
    for (const key of plan.keep) {
      const g = list.groups.get(key);
      if (g) groupEls.set(key, g);
    }
    // New ones are appended, then moved into place with the rest.
    const draw = new Set(plan.draw);
    next.forEach((n, i) => {
      if (draw.has(n.key)) groupEls.set(n.key, { el: this.renderGroup(el, project, groups[i]), sig: n.sig });
    });
    const onScreen = [...list.order.filter((k) => plan.keep.has(k)), ...plan.draw];
    for (const p of placements(onScreen, keys)) {
      const moving = groupEls.get(p.key)?.el;
      if (!moving) continue;
      el.insertBefore(moving, p.before === null ? null : groupEls.get(p.before)?.el ?? null);
    }
    list.groups = groupEls;
    list.order = keys;
  }

  private renderGroup(parent: HTMLElement, project: Project, g: RevisionGroup): HTMLElement {
    const count = g.todos.length + g.decisions.length;
    // Current scene + the whole-project group stay expanded; other scenes collapse
    // (they can be a long list project-wide). A group keeps its element, and so
    // its open state, until it changes.
    const expanded = g.isCurrent || g.path === null;
    const box = parent.createEl("details", { cls: "inkswell-revsidebar__group" });
    box.open = expanded;
    const summary = box.createEl("summary", { cls: "inkswell-revsidebar__scene" });
    summary.createSpan({ text: g.isCurrent ? t("revise.sidebar.thisScene", { title: g.title }) : g.title });
    if (count > 0) summary.createSpan({ cls: "inkswell-revsidebar__count", text: String(count) });

    if (count === 0) {
      box.createDiv({ cls: "inkswell-stats__muted", text: t("revise.sidebar.sceneEmpty") });
      return box;
    }
    // A collapsed group's rows are drawn when it's first opened: most groups of
    // a long book never are. The click comes before the group opens, so its
    // rows are there for the first paint; `toggle` covers any other opening.
    let filled = false;
    const fill = () => {
      if (filled) return;
      filled = true;
      renderRevisionGroupItems(box, project, g, this.rowContext(), (path, from, to) =>
        this.onJump(path, from, to)
      );
    };
    if (expanded) fill();
    else {
      summary.addEventListener("click", fill);
      box.addEventListener("toggle", () => {
        if (box.open) fill();
      });
    }
    return box;
  }

  /** Row context: sidebar writes stay unmarked — in Write mode the store notify
   *  is absorbed by the editor fast path, which is the proven behavior. */
  private rowContext(): DecisionRowContext {
    const editor = this.editor;
    return {
      app: this.app,
      persist: (project, transform) => this.persist(project, transform),
      markers: this.getMarkers(),
      moveToLog: editor
        ? (project, scene, hit) => void moveMarkerToLog(this.app, project, scene, hit, editor)
        : undefined,
    };
  }

  private persist(
    project: Project,
    transform: (current: RevisionDecision[]) => RevisionDecision[]
  ): void {
    void tryFileOp(
      () => persistRevisions(this.app, project, transform),
      t("revision.saveFailed")
    );
  }
}
