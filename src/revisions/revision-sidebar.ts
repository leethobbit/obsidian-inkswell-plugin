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
import { RevisionDecision } from "./types";
import { RevisionGroup, buildRevisionGroups } from "./revision-work";

/** Jump into the Write editor: markers carry body offsets, so from/to are set. */
export type RevisionJump = (path: string, from?: number, to?: number) => void;

export class RevisionSidebar implements RightPanel {
  readonly id = "revision";
  /** Read on every render of the switcher, so it follows the active catalog. */
  get label(): string {
    return t("revise.sidebar.label");
  }

  private host: HTMLElement | null = null;
  private file: TFile | null = null;
  private showApplied = false;
  /** Bumped per render so a slow marker scan can't fill a stale pane. */
  private token = 0;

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
    host.empty();
    host.addClass("inkswell-revsidebar");

    const projects = this.store.getProjects().filter((p) => p.draft.format === "scenes");
    const project = resolveActive(projects, this.active.get());
    if (!project || !isMultiScene(project.draft)) {
      host.createDiv({
        cls: "inkswell-inspector__empty",
        text: t("revise.sidebar.noProject"),
      });
      return;
    }

    // Toolbar: log a decision for the current scene + reveal applied ones.
    const bar = host.createDiv({ cls: "inkswell-revsidebar__bar" });
    const add = bar.createEl("button", { cls: "inkswell-revsidebar__add", text: t("revise.logDecision") });
    add.onclick = () => new RevisionModal(this.app, project, this.currentSceneTitle(project), "").open();
    const toggle = bar.createEl("label", { cls: "inkswell-revsidebar__toggle" });
    const cb = toggle.createEl("input", { type: "checkbox" });
    cb.checked = this.showApplied;
    cb.onchange = () => {
      this.showApplied = cb.checked;
      if (this.host) this.render(this.host, this.file);
    };
    toggle.createSpan({ text: t("revise.showApplied") });

    const listEl = host.createDiv({ cls: "inkswell-revsidebar__list" });
    listEl.createDiv({ cls: "inkswell-stats__muted", text: t("revise.scanning") });

    const token = ++this.token;
    void this.build(project).then((groups) => {
      if (token !== this.token) return; // stale: re-rendered or panel swapped away
      listEl.empty();
      if (groups.length === 0) {
        listEl.createDiv({ cls: "inkswell-stats__muted", text: t("revise.sidebar.empty") });
        return;
      }
      for (const g of groups) this.renderGroup(listEl, project, g);
    });
  }

  // --- Data ------------------------------------------------------------------

  private async build(project: Project): Promise<RevisionGroup[]> {
    const todos = await scanProjectTodos(this.app, project.scenes, this.getMarkers());
    const all = decisionsOf(project);
    const decisions = this.showApplied ? all : filterDecisions(all, { status: "pending" });
    return buildRevisionGroups(project.scenes, todos, decisions, this.file?.path ?? null);
  }

  private currentSceneTitle(project: Project): string | null {
    const path = this.file?.path;
    return (path && project.scenes.find((s) => s.path === path)?.title) || null;
  }

  // --- Rendering -------------------------------------------------------------

  private renderGroup(parent: HTMLElement, project: Project, g: RevisionGroup): void {
    const count = g.todos.length + g.decisions.length;
    // Current scene + the whole-project group stay expanded; other scenes collapse
    // (they can be a long list project-wide) — a native <details> remembers toggles.
    const expanded = g.isCurrent || g.path === null;
    const box = parent.createEl("details", { cls: "inkswell-revsidebar__group" });
    box.open = expanded;
    const summary = box.createEl("summary", { cls: "inkswell-revsidebar__scene" });
    summary.createSpan({ text: g.isCurrent ? t("revise.sidebar.thisScene", { title: g.title }) : g.title });
    if (count > 0) summary.createSpan({ cls: "inkswell-revsidebar__count", text: String(count) });

    if (count === 0) {
      box.createDiv({ cls: "inkswell-stats__muted", text: t("revise.sidebar.sceneEmpty") });
      return;
    }
    renderRevisionGroupItems(box, project, g, this.rowContext(), (path, from, to) =>
      this.onJump(path, from, to)
    );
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
