/**
 * Plan → Runway (serials only; docs/plans/2026-12-serial-plan-pane.md): the
 * chapter sequence seen from the posted line. The last few posted chapters show
 * for context, then every chapter still to come with the day it goes up,
 * grouped under arcs. Synopses are typed into the rows and threads toggled from
 * them; arcs are planned, edited and started here and from chapter menus.
 * Chapters nobody has read yet are dragged into order, or moved from their menu.
 *
 * Everything shown first comes from the metadata cache (`readReleaseState`);
 * word counts are filled in afterwards (ProjectStats, cached by mtime), and a
 * newer render drops an older pass. Synopsis edits save on `change` (blur),
 * never `input`, marked as self-writes so the host soft-refreshes in place.
 */

import { App, Menu, TFile, setIcon } from "obsidian";
import { formatDate, formatNumber, t, tp } from "../i18n";
import { preserveFocus, tagField } from "../lib/focus-preserve";
import { tryFileOp } from "../lib/notify";
import { attachRowMenu } from "../lib/row-menu";
import { moveUnit } from "../outliner/apply-outline";
import { promptNewScene } from "../outliner/create-scene";
import type { Plotline } from "../outliner/plotgrid";
import { resolveActive } from "../projects/active-project";
import { ProjectStats } from "../projects/project-stats";
import { ProjectStore } from "../projects/project-store";
import { addSceneMenuItems } from "../scenes/scene-actions";
import { SCENE_STATUSES, SceneStatus, statusBadge, statusLabel, updateSceneList, writeSceneMeta } from "../scenes/scene-meta";
import { renderEmptyStateAction } from "../views/panel-kit";
import { Arc, ArcGroup, ArcState } from "../serial/arcs";
import { addArcItems, arcLayoutOf, promptNewArc } from "../serial/arc-actions";
import { ReleaseState, readReleaseState, withWords } from "../serial/release-data";
import { releaseDate } from "../serial/release-summary";
import { Slot, UnitMove, dropSlot, firstOpen, isLocked, stepSlot, unitMove } from "../serial/reorder";
import { Runway, RunwayRow, RunwaySection, buildRunway } from "../serial/runway";
import type InkswellPlugin from "../../main";

const STATE_KEYS = {
  planned: "arc.state.planned",
  current: "arc.state.current",
  complete: "arc.state.complete",
} as const satisfies Record<ArcState, string>;

/** A dragged chapter: `{ project, scene }`, a scene title of it. */
const DRAG_TYPE = "inkswell/runway-chapter";

/** Every arc's run of chapters, with the first position one can move to. */
interface Places {
  groups: ArcGroup[];
  open: number;
}

export class RunwayPanel {
  private container: HTMLElement | null = null;
  /** Show every posted chapter (kept for the view's lifetime). */
  private showAll = false;
  /** Bumped by every render: an async pass from an older render stops. */
  private generation = 0;
  /** Words per scene path from the last pass (null until one finished). */
  private words: Map<string, number> | null = null;
  /** The draft `words` was counted for: another draft's counts are never shown. */
  private wordsFor: string | null = null;
  /** Word cells of the current paint, filled in place once counts arrive (no repaint). */
  private wordCells: { el: HTMLElement; at: number }[] = [];
  private arcWordCells: { el: HTMLElement; start: number; end: number }[] = [];

  constructor(
    private app: App,
    private plugin: InkswellPlugin,
    private store: ProjectStore,
    private stats: ProjectStats,
    private openScene: (path: string) => void
  ) {}

  /** Re-render in place after our own writes (a synopsis, a thread, an arc). */
  softRefresh(): void {
    if (this.container?.isConnected) {
      preserveFocus(this.container, () => this.render(this.container as HTMLElement));
    }
  }

  render(container: HTMLElement): void {
    this.container = container;
    container.empty();
    container.addClass("inkswell-runway");
    const gen = ++this.generation;

    const projects = this.store.getProjects();
    const active = resolveActive(projects, this.plugin.activeProject.get());
    const read = active ? readReleaseState(this.app, projects, active) : null;
    if (!read) {
      container.createDiv({ cls: "inkswell-stats__muted", text: t("runway.noProject") });
      return;
    }
    if (this.wordsFor !== read.project.vaultPath) this.words = null;
    const body = container.createDiv({ cls: "inkswell-runway__body" });
    const state = this.words ? withWords(read, this.wordsOf(read, this.words)) : read;
    this.paint(body, state);
    this.showWords(state);
    void this.fillWords(read, gen);
  }

  private paint(parent: HTMLElement, state: ReleaseState): void {
    this.wordCells = [];
    this.arcWordCells = [];
    const project = state.project;
    if (state.units.length === 0) {
      renderEmptyStateAction(parent, t("runway.empty"), [
        { label: t("runway.planNext"), cta: true, onClick: () => this.planNext(state) },
      ]);
      return;
    }
    const layout = arcLayoutOf(project, state.units);
    const runway = buildRunway(state.releases, layout, state.settings, state.today, this.showAll);

    const top = parent.createDiv({ cls: "inkswell-runway__top" });
    if (runway.hidden > 0 || this.showAll) {
      const toggle = top.createEl("button", {
        text: this.showAll ? t("runway.hideEarlier") : tp("runway.showEarlier", runway.hidden),
      });
      toggle.type = "button";
      toggle.onclick = () => {
        this.showAll = !this.showAll;
        this.rerender();
      };
    }
    if ((state.settings.status ?? "ongoing") === "ongoing" && !state.settings.schedule) {
      top.createDiv({ cls: "inkswell-stats__muted", text: t("runway.noSchedule") });
    }

    const plotlines = project.inkswell?.plotlines ?? [];
    const open = firstOpen(state.releases);
    const anyArc = layout.groups.some((g) => g.arc) || layout.planned.length > 0 || layout.missing.length > 0;
    for (const section of runway.sections) {
      const box = parent.createDiv({ cls: "inkswell-runway__arc" });
      if (anyArc) this.header(box, state, section);
      for (const row of section.rows) this.row(box, state, row, plotlines, open);
    }
    this.lastLine(parent, state, runway);

    for (const arc of [...layout.planned, ...layout.missing]) {
      const box = parent.createDiv({ cls: "inkswell-runway__arc is-planned" });
      this.plannedHeader(box, state, arc, layout.missing.includes(arc));
    }

    const foot = parent.createDiv({ cls: "inkswell-runway__foot" });
    const next = foot.createEl("button", { cls: "mod-cta", text: t("runway.planNext") });
    next.type = "button";
    next.setAttribute("aria-label", t("runway.planNext.aria"));
    next.onclick = () => this.planNext(state);
    const arc = foot.createEl("button", { text: t("arc.plan") });
    arc.type = "button";
    arc.setAttribute("aria-label", t("arc.plan.aria"));
    arc.onclick = () => promptNewArc(this.plugin, project);
  }

  // --- Arc headers ------------------------------------------------------------

  private header(parent: HTMLElement, state: ReleaseState, section: RunwaySection): void {
    const arc = section.group.arc;
    const head = parent.createDiv({ cls: "inkswell-runway__archead" });
    const line = head.createDiv({ cls: "inkswell-runway__arcline" });
    line.createSpan({ cls: "inkswell-runway__arctitle", text: arc ? arc.title : t("arc.none") });
    const first = state.units[section.group.start].number;
    const last = state.units[section.group.end - 1].number;
    line.createSpan({
      cls: "inkswell-runway__arcmeta",
      text: first === last ? t("arc.rangeSingle", { from: formatNumber(first) }) : t("arc.range", { from: formatNumber(first), to: formatNumber(last) }),
    });
    const counts: string[] = [];
    if (arc?.targetChapters) {
      counts.push(t("arc.chaptersOfTarget", { count: formatNumber(section.total), target: formatNumber(arc.targetChapters) }));
    }
    counts.push(t("arc.chapters", { posted: formatNumber(section.posted), total: formatNumber(section.total) }));
    line.createSpan({ cls: "inkswell-runway__arcmeta", text: counts.join(" · ") });
    this.arcWordCells.push({
      el: line.createSpan({ cls: "inkswell-runway__arcmeta" }),
      start: section.group.start,
      end: section.group.end,
    });
    if (arc) {
      line.createSpan({ cls: `inkswell-runway__arcstate is-${section.state}`, text: t(STATE_KEYS[section.state]) });
      this.arcMenuButton(line, state, arc);
      if (arc.summary) head.createDiv({ cls: "inkswell-runway__arcsummary", text: arc.summary });
    }
  }

  private plannedHeader(parent: HTMLElement, state: ReleaseState, arc: Arc, missing: boolean): void {
    const head = parent.createDiv({ cls: "inkswell-runway__archead" });
    const line = head.createDiv({ cls: "inkswell-runway__arcline" });
    line.createSpan({ cls: "inkswell-runway__arctitle", text: arc.title });
    if (arc.targetChapters) {
      line.createSpan({
        cls: "inkswell-runway__arcmeta",
        text: t("arc.chaptersOfTarget", { count: formatNumber(0), target: formatNumber(arc.targetChapters) }),
      });
    }
    line.createSpan({ cls: "inkswell-runway__arcstate is-planned", text: t("arc.state.planned") });
    this.arcMenuButton(line, state, arc);
    if (arc.summary) head.createDiv({ cls: "inkswell-runway__arcsummary", text: arc.summary });
    if (missing) head.createDiv({ cls: "inkswell-runway__warning", text: t("arc.missing") });
  }

  private arcMenuButton(parent: HTMLElement, state: ReleaseState, arc: Arc): void {
    const btn = parent.createEl("button", { cls: "clickable-icon inkswell-runway__arcmenu" });
    btn.type = "button";
    setIcon(btn, "more-horizontal");
    btn.setAttribute("aria-label", t("arc.actions"));
    btn.onclick = (e) => {
      const menu = new Menu();
      addArcItems(menu, this.plugin, state.project, arc);
      menu.showAtMouseEvent(e);
    };
  }

  // --- Chapter rows -------------------------------------------------------------

  private row(
    parent: HTMLElement,
    state: ReleaseState,
    r: RunwayRow,
    plotlines: readonly Plotline[],
    open: number
  ): void {
    if (r.postedLineBefore) this.marker(parent, "is-posted", t("runway.postedLine"));
    const unit = r.release.unit;
    const files = unit.indices.map((i) => state.files[i]);
    const firstFile = files.find((f): f is TFile => f !== null) ?? null;
    const sceneTitle = state.project.scenes[unit.indices[0]]?.title ?? unit.title;

    const row = parent.createDiv({ cls: "inkswell-runway__row" });
    row.toggleClass("is-posted", r.date.kind === "posted");
    const main = row.createDiv({ cls: "inkswell-runway__main" });
    const grip = main.createSpan({ cls: "inkswell-runway__grip" });
    if (!isLocked(r.release)) {
      setIcon(grip, "grip-vertical");
      this.wireDrag(row, main, state.project.vaultPath, sceneTitle);
    }
    if (r.at >= open - 1) this.wireDrop(row, state.project.vaultPath, sceneTitle, r.at < open);
    main.createSpan({ cls: "inkswell-runway__num", text: formatNumber(unit.number) });
    const title = main.createEl("a", { cls: "inkswell-runway__title", text: unit.title, href: "#" });
    title.setAttribute("aria-label", t("serial.row.open", { title: unit.title }));
    title.draggable = false; // else the browser drags the link, not the chapter
    title.onclick = (e) => {
      e.preventDefault();
      if (firstFile) this.openScene(firstFile.path);
    };

    const status = lowestStatus(unit.indices.map((i) => state.metas[i]?.status));
    const badgeCell = main.createSpan({ cls: "inkswell-runway__status" });
    if (status) {
      const o = this.plugin.settings.listOverrides["scene.status"];
      badgeCell.createSpan({
        cls: `inkswell-status inkswell-status--${status}`,
        text: statusBadge(status, o),
        attr: { "aria-label": statusLabel(status, o) },
      });
    }

    this.wordCells.push({ el: main.createSpan({ cls: "inkswell-runway__words" }), at: r.at });

    const date = main.createSpan({ cls: `inkswell-runway__date is-${r.date.kind}` });
    if (r.date.kind === "posted") date.setText(t("runway.date.posted", { date: formatDate(r.date.date) }));
    else if (r.date.kind === "projected") date.setText(t("runway.date.projected", { date: releaseDate(r.date.date) }));
    else if (r.date.kind === "gap") date.setText(t("runway.date.gap"));

    if (firstFile) {
      attachRowMenu(row, main, () => {
        const menu = new Menu();
        const project = this.store.getProject(state.project.vaultPath) ?? state.project;
        addSceneMenuItems(menu, this.app, project, sceneTitle, firstFile, { includeOpen: true, plugin: this.plugin });
        this.addMoveItems(menu, state.project.vaultPath, sceneTitle);
        return menu;
      });
    }

    const detail = row.createDiv({ cls: "inkswell-runway__detail" });
    this.synopses(detail, state, unit.indices);
    this.threads(detail, state, unit.indices, plotlines);

    if (r.bufferEndAfter) this.marker(parent, "is-buffer", t("runway.bufferEnd"));
  }

  // --- Reordering ---------------------------------------------------------------

  /** Drag a chapter by its top line (the synopsis below stays selectable text). */
  private wireDrag(row: HTMLElement, handle: HTMLElement, project: string, scene: string): void {
    handle.draggable = true;
    handle.addEventListener("dragstart", (e) => {
      row.addClass("is-dragging");
      e.dataTransfer?.setData(DRAG_TYPE, JSON.stringify({ project, scene }));
      if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
    });
    handle.addEventListener("dragend", () => row.removeClass("is-dragging"));
  }

  /** Take a drop above or below the row by its half; `below` = always below (the
   *  last chapter readers have seen: nothing goes ahead of it). */
  private wireDrop(row: HTMLElement, project: string, target: string, below: boolean): void {
    const isAfter = (e: DragEvent): boolean => {
      const r = row.getBoundingClientRect();
      return below || e.clientY > r.top + r.height / 2;
    };
    const clearHints = () => row.removeClasses(["is-drop-above", "is-drop-below"]);
    row.addEventListener("dragover", (e) => {
      if (!e.dataTransfer?.types.includes(DRAG_TYPE)) return;
      e.preventDefault();
      clearHints();
      row.addClass(isAfter(e) ? "is-drop-below" : "is-drop-above");
    });
    row.addEventListener("dragleave", clearHints);
    row.addEventListener("drop", (e) => {
      clearHints();
      const raw = e.dataTransfer?.getData(DRAG_TYPE);
      if (!raw) return;
      e.preventDefault();
      const dragged = JSON.parse(raw) as { project: string; scene: string };
      if (dragged.project !== project) return; // only within a serial
      const after = isAfter(e);
      void this.move(project, dragged.scene, ({ groups, open }, unitOf) => {
        const at = unitOf(target);
        return at < 0 ? null : dropSlot(groups, at, after, open);
      });
    });
  }

  /** Move up / Move down, one place at a time: also what touch has for dragging. */
  private addMoveItems(menu: Menu, project: string, scene: string): void {
    const steps = [
      { down: false, title: t("outline.menu.moveUp"), icon: "arrow-up" },
      { down: true, title: t("outline.menu.moveDown"), icon: "arrow-down" },
    ];
    const pick =
      (down: boolean) =>
      ({ groups, open }: Places, unitOf: (title: string) => number): Slot | null =>
        stepSlot(groups, unitOf(scene), down, open);
    const possible = steps.filter((s) => this.plan(project, scene, pick(s.down)) !== null);
    if (possible.length === 0) return;
    menu.addSeparator();
    for (const s of possible) {
      menu.addItem((i) =>
        i
          .setTitle(s.title)
          .setIcon(s.icon)
          .onClick(() => void this.move(project, scene, pick(s.down)))
      );
    }
  }

  /** The move of the chapter holding `scene` to the place `pick` chooses, on the
   *  serial as it is now (never the painted rows). Null = nothing to do. */
  private plan(
    path: string,
    scene: string,
    pick: (places: Places, unitOf: (title: string) => number) => Slot | null
  ): { state: ReleaseState; move: UnitMove } | null {
    const project = this.store.getProject(path);
    const state = project ? readReleaseState(this.app, this.store.getProjects(), project) : null;
    if (!state) return null;
    const titles = state.project.scenes.map((s) => s.title);
    const unitOf = (title: string): number => {
      const i = titles.indexOf(title);
      return state.units.findIndex((u) => u.indices.includes(i));
    };
    const from = unitOf(scene);
    if (from < 0 || isLocked(state.releases[from])) return null;
    const slot = pick({ groups: arcLayoutOf(state.project, state.units).groups, open: firstOpen(state.releases) }, unitOf);
    const move = slot && unitMove(state.units, titles, from, slot);
    return move ? { state, move } : null;
  }

  private async move(
    path: string,
    scene: string,
    pick: (places: Places, unitOf: (title: string) => number) => Slot | null
  ): Promise<void> {
    const planned = this.plan(path, scene, pick);
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!planned || !(file instanceof TFile)) return;
    await moveUnit(this.app, file, planned.state.project, planned.move, t("runway.moveFailed"), (p) =>
      this.plugin.selfWrites.mark(p)
    );
  }

  /** One synopsis input per counted scene of the chapter (labelled when there are several). */
  private synopses(row: HTMLElement, state: ReleaseState, indices: readonly number[]): void {
    const box = row.createDiv({ cls: "inkswell-runway__synopses" });
    for (const i of indices) {
      const file = state.files[i];
      if (!file) continue;
      const line = box.createDiv({ cls: "inkswell-runway__synopsis" });
      if (indices.length > 1) {
        line.createSpan({
          cls: "inkswell-runway__scene",
          text: t("runway.synopsis.scene", { scene: state.project.scenes[i].title }),
        });
      }
      // A textarea, never an <input>: an input silently drops line breaks, so
      // one edit here would flatten a synopsis written with several lines in
      // the Inspector or by hand. CSS grows it with its text (field-sizing);
      // the line count is the fallback where that isn't supported. No JS
      // measuring: hundreds of rows would each force a layout.
      const input = line.createEl("textarea", { cls: "inkswell-runway__input" });
      tagField(input, `runway:synopsis:${file.path}`);
      input.placeholder = t("runway.synopsis.placeholder");
      input.value = state.metas[i]?.synopsis ?? "";
      input.rows = Math.min(4, Math.max(1, input.value.split("\n").length));
      input.onchange = () => {
        this.plugin.selfWrites.mark(file.path);
        void tryFileOp(
          () => writeSceneMeta(this.app, file, { synopsis: input.value.trim() }),
          t("runway.synopsis.saveFailed")
        );
      };
    }
  }

  /** The chapter's thread chips, and a + menu to tag or untag it. */
  private threads(row: HTMLElement, state: ReleaseState, indices: readonly number[], plotlines: readonly Plotline[]): void {
    const files = indices.map((i) => state.files[i]).filter((f): f is TFile => f !== null);
    if (files.length === 0) return;
    const tagged = new Set<string>();
    for (const i of indices) for (const p of state.metas[i]?.plotlines ?? []) tagged.add(p);
    const box = row.createDiv({ cls: "inkswell-runway__threads" });
    const color = new Map(plotlines.map((p) => [p.title, p.color] as const));
    for (const title of tagged) {
      const chip = box.createSpan({ cls: "inkswell-chip inkswell-runway__thread", text: title });
      const c = color.get(title);
      if (c) chip.style.borderLeft = `3px solid ${c}`;
    }
    const add = box.createEl("button", { cls: "clickable-icon inkswell-runway__addthread" });
    add.type = "button";
    setIcon(add, "plus");
    add.setAttribute("aria-label", t("runway.threads.add"));
    add.onclick = (e) => {
      const menu = new Menu();
      const titles = [...plotlines.map((p) => p.title), ...[...tagged].filter((x) => !color.has(x))];
      if (titles.length === 0) {
        menu.addItem((i) => i.setTitle(t("runway.threads.none")).setDisabled(true));
      }
      for (const title of titles) {
        const on = tagged.has(title);
        menu.addItem((i) =>
          i
            .setTitle(title)
            .setChecked(on)
            .onClick(() => void this.toggleThread(files, title, on))
        );
      }
      menu.showAtMouseEvent(e);
    };
  }

  /** Tag the chapter's first scene with `title`, or untag every scene of it. */
  private async toggleThread(files: TFile[], title: string, on: boolean): Promise<void> {
    const targets = on ? files : files.slice(0, 1);
    for (const f of targets) this.plugin.selfWrites.mark(f.path);
    await tryFileOp(async () => {
      for (const f of targets) {
        await updateSceneList(this.app, f, "plotlines", (cur) =>
          on ? cur.filter((x) => x !== title) : cur.includes(title) ? cur : [...cur, title]
        );
      }
    }, t("runway.threads.saveFailed"));
  }

  private marker(parent: HTMLElement, cls: string, text: string): void {
    parent.createDiv({ cls: `inkswell-runway__marker ${cls}`, text });
  }

  /** Every chapter posted: the posted line goes after the last one. */
  private lastLine(parent: HTMLElement, state: ReleaseState, runway: Runway): void {
    const total = state.releases.length;
    if (total > 0 && runway.summary.posted === total && runway.summary.next === null) {
      this.marker(parent, "is-posted", t("runway.postedLine"));
    }
  }

  private planNext(state: ReleaseState): void {
    const project = this.store.getProject(state.project.vaultPath) ?? state.project;
    promptNewScene(this.app, this.store, this.plugin.settings, project);
  }

  private rerender(): void {
    if (this.container) this.render(this.container);
  }

  // --- Filled in afterwards ---------------------------------------------------

  private async fillWords(read: ReleaseState, gen: number): Promise<void> {
    if (!this.plugin.settings.showWordCounts) return;
    const words = new Map<string, number>();
    for (const f of read.files) {
      if (f) words.set(f.path, await this.stats.sceneWords(f.path));
      if (gen !== this.generation) return;
    }
    const changed = !this.words || !sameMap(words, this.words);
    this.words = words;
    this.wordsFor = read.project.vaultPath;
    // Fill the cells in place: rebuilding hundreds of rows (each with an
    // input) just to change numbers blocked the UI for ~300 ms on 600 chapters.
    if (changed) this.showWords(withWords(read, this.wordsOf(read, words)));
  }

  /** Write the word counts of `state` into the current paint's cells (blank until counted). */
  private showWords(state: ReleaseState): void {
    const on = !!this.words && this.plugin.settings.showWordCounts;
    for (const { el, at } of this.wordCells) {
      const rel = state.releases[at];
      if (!on || !rel) {
        el.setText("");
        continue;
      }
      el.setText(
        rel.target > 0
          ? t("serial.row.wordsOfTarget", { words: formatNumber(rel.words), target: formatNumber(rel.target) })
          : formatNumber(rel.words)
      );
      el.toggleClass("is-met", rel.target > 0 && rel.words >= rel.target);
    }
    for (const { el, start, end } of this.arcWordCells) {
      let sum = 0;
      for (let i = start; i < end; i++) sum += state.releases[i]?.words ?? 0;
      el.setText(on ? tp("serial.release.words", sum) : "");
    }
  }

  private wordsOf(state: ReleaseState, words: ReadonlyMap<string, number>): number[] {
    return state.files.map((f) => (f ? words.get(f.path) ?? 0 : 0));
  }
}

/** The least advanced status among a chapter's scenes (scenes without one are skipped). */
function lowestStatus(statuses: readonly (SceneStatus | undefined)[]): SceneStatus | undefined {
  let best: SceneStatus | undefined;
  for (const s of statuses) {
    if (!s) continue;
    if (!best || SCENE_STATUSES.indexOf(s) < SCENE_STATUSES.indexOf(best)) best = s;
  }
  return best;
}

function sameMap(a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>): boolean {
  if (a.size !== b.size) return false;
  for (const [k, v] of a) if (b.get(k) !== v) return false;
  return true;
}
