/**
 * Plan → Structure → Tree: the Act › Chapter › Scene outliner (the "Tree" view of
 * the Structure sub-tab, alongside Board and Grid).
 *
 * This tree is the authoritative structure. Dragging a scene into a chapter (or a
 * chapter into an act) writes the derived outputs via {@link applyOutline}: the
 * scene's `chapter`/`act` strings AND the manuscript order (`longform.scenes`),
 * so the book reads in outline order and chapters stay contiguous. Nesting is
 * optional — a chapter can be act-less (shown where it reads, between the acts)
 * and a scene chapter-less (the "Unassigned scenes" bucket). An edit moves only
 * what it names; everything else keeps its place in the manuscript (#102).
 *
 * Scope note: read/written on the **focused draft** (each draft owns its own
 * structure — scenes and their order are per-draft), unlike book-level overview/goals.
 */

import { App, Menu, TFile, setIcon } from "obsidian";
import { formatNumber, t, tp } from "../i18n";
import { tagField } from "../lib/focus-preserve";
import { numberRepeats } from "../lib/labels";
import { attachRowMenu } from "../lib/row-menu";
import { ActiveProject, resolveActive } from "../projects/active-project";
import { ProjectStore } from "../projects/project-store";
import { Project, isMultiScene } from "../projects/types";
import { addSceneMenuItems, confirmDelete, openSceneOnModClick, promptText } from "../scenes/scene-actions";
import { readSceneMeta } from "../scenes/scene-meta";
import { renderEmptyState, renderEmptyStateAction } from "../views/panel-kit";
import { applyOutline, currentOutline } from "../outliner/apply-outline";
import { promptNewScene } from "../outliner/create-scene";
import { sortProjectByChapter } from "../outliner/sort-actions";
import {
  ActNode,
  ChapterNode,
  OutlineTree,
  SceneRef,
  buildOutline,
  newActNode,
  newChapterNode,
  sceneSlotForChapter,
  topLevel,
} from "../outliner/outline";
import {
  OutlineOp,
  opAddAct,
  opAddChapter,
  opDeleteAct,
  opDeleteChapter,
  opMoveAct,
  opMoveChapter,
  opMoveChapterOutside,
  opMoveScene,
  opRenameAct,
  opRenameChapter,
  opSetChapterTarget,
  replayPending,
  sameOutline,
} from "../outliner/outline-ops";
import type InkswellPlugin from "../../main";

type DragKind = "scene" | "chapter" | "act";
/** Where a drop lands on its target: over or under it, or inside it. */
type DropSpot = "above" | "below" | "into";

/** Top half of a row = above it, bottom half = below it. */
const halves = (y: number): DropSpot => (y > 0.5 ? "below" : "above");

export class OutlinePanel {
  private app: App;
  private plugin: InkswellPlugin;
  private store: ProjectStore;
  private active: ActiveProject;
  private tree: OutlineTree = { acts: [], looseChapters: [], unassignedScenes: [], reading: [] };
  private project: Project | null = null;
  /** Paths of archived scenes: listed dimmed, left out of the counts (#83). */
  private archived = new Set<string>();
  private container: HTMLElement | null = null;
  /** Collapsed act/chapter ids (`act:<id>` / `ch:<id>`) — in-memory view state
   *  that survives host re-renders, because panels are constructed once
   *  (same pattern as PlotGridPanel.collapsedActs). */
  private collapsed = new Set<string>();
  /** Edits run one at a time (see commit). */
  private writing: Promise<void> = Promise.resolve();
  /** Per index path, this panel's edits not yet seen in the store. */
  private pending = new Map<string, OutlineOp[]>();
  /** Store subscription that prunes `pending`; held only while it's non-empty. */
  private unwatch: (() => void) | null = null;

  constructor(app: App, plugin: InkswellPlugin, store: ProjectStore, active: ActiveProject) {
    this.app = app;
    this.plugin = plugin;
    this.store = store;
    this.active = active;
  }

  render(container: HTMLElement): void {
    this.container = container;
    container.empty();
    container.addClass("inkswell-outline");

    const project = resolveActive(this.store.getProjects(), this.active.get());
    if (!project || !isMultiScene(project.draft)) {
      renderEmptyState(
        container,
        project ? t("outline.multiSceneOnly") : t("outline.noProjects")
      );
      return;
    }
    this.project = project;
    this.tree = this.build(project);

    // Toolbar
    const bar = container.createDiv({ cls: "inkswell-outline__bar" });
    const addAct = bar.createEl("button", { text: t("outline.addAct") });
    addAct.onclick = () => void this.addAct();
    const addChapter = bar.createEl("button", { text: t("outline.addChapter") });
    addChapter.onclick = () => void this.addChapter(null);
    const addScene = bar.createEl("button", { text: t("outline.addScene") });
    addScene.setAttribute("aria-label", t("outline.addScene.aria"));
    addScene.onclick = () => this.addScene(null);
    // One-shot reorder by each scene's chapter number (#44) — not a mode.
    const sort = bar.createEl("button", { text: t("outline.sortByChapter") });
    sort.setAttribute("aria-label", t("outline.sortByChapter.aria"));
    sort.onclick = () => void sortProjectByChapter(this.app, this.plugin, project);

    // Nothing to arrange yet: point at the natural upstream step rather than an
    // empty tree with two lonely buttons.
    if (
      project.scenes.length === 0 &&
      this.tree.acts.length === 0 &&
      this.tree.looseChapters.length === 0
    ) {
      renderEmptyStateAction(
        container,
        t("outline.empty"),
        [{ label: t("plan.goToBeats"), cta: true, onClick: () => void this.plugin.openBeats() }]
      );
      return;
    }

    // Word/scene counts per chapter node (async fill), keyed by chapter id —
    // two chapters may share a title (#58).
    const fills = new Map<string, (m: { words: number; scenes: number } | undefined) => void>();

    const parts = topLevel(this.tree);
    for (const part of parts) {
      if (part.kind === "act") {
        this.gap(container, part.act.id);
        this.renderAct(container, part.act, fills);
        continue;
      }
      // A project that doesn't use acts at all shouldn't see an "Act" concept
      // — its chapters are simply the top level. The bucket label only earns
      // its place when acts exist and these chapters sit outside them (#40).
      const label = this.tree.acts.length > 0 ? t("outline.looseChapters") : null;
      const last = part.chapters[part.chapters.length - 1].id;
      const box = this.bucket(container, label, (kind, id) => {
        if (kind === "chapter") this.commit(opMoveChapter(id, null, last, true));
      });
      for (const c of part.chapters) this.renderChapter(box, c, null, fills);
    }
    if (parts[parts.length - 1]?.kind === "act") this.gap(container, null);
    if (this.tree.unassignedScenes.length > 0) {
      const box = this.bucket(container, t("outline.unassignedScenes"), (kind, id) => {
        if (kind === "scene") this.commit(opMoveScene(id, null, null));
      });
      for (const s of this.tree.unassignedScenes) this.renderScene(box, s, null);
    }

    void this.fillCounts(fills);
  }

  // --- Build / counts ------------------------------------------------------

  private build(project: Project): OutlineTree {
    this.archived = new Set(
      project.scenes.filter((s) => s.inactive && s.path).map((s) => s.path as string)
    );
    const scenes = project.scenes.map((s) => {
      const f = s.path ? this.app.vault.getAbstractFileByPath(s.path) : null;
      const meta = f instanceof TFile ? readSceneMeta(this.app, f) : {};
      return { title: s.title, path: s.path, indent: s.indent, chapter: meta.chapter, act: meta.act };
    });
    return buildOutline(project.inkswell?.acts, project.inkswell?.chapters, scenes);
  }

  /** Sum each chapter node's own scenes (mtime-cached per scene). */
  private async fillCounts(
    fills: Map<string, (m: { words: number; scenes: number } | undefined) => void>
  ): Promise<void> {
    for (const c of this.allChapters()) {
      const fill = fills.get(c.id);
      if (!fill) continue;
      const counted = c.scenes.filter((s) => !s.path || !this.archived.has(s.path));
      let words = 0;
      for (const s of counted) words += await this.plugin.stats.sceneWords(s.path);
      fill({ words, scenes: counted.length });
    }
  }

  // --- Rendering -----------------------------------------------------------

  private renderAct(
    container: HTMLElement,
    act: ActNode,
    fills: Map<string, (m: { words: number; scenes: number } | undefined) => void>
  ): void {
    const box = container.createDiv({ cls: "inkswell-outline__act" });
    const collapsed = this.collapsed.has(`act:${act.id}`);
    const row = box.createDiv({ cls: "inkswell-outline__row is-act" });
    this.grip(row);
    this.chevron(row, `act:${act.id}`);
    row.createSpan({ cls: "inkswell-outline__name", text: act.title });
    if (collapsed && act.chapters.length > 0) {
      row.createSpan({
        cls: "inkswell-outline__meta",
        text: tp("common.chapters", act.chapters.length),
      });
    }
    const addCh = row.createEl("button", { cls: "inkswell-outline__mini", text: t("outline.addChapter") });
    addCh.onclick = () => void this.addChapter(act.id);

    this.draggable(row, "act", act.id);
    // Act row accepts act-reorder (above/below this one) and chapter drops
    // (appended into this act) — so a collapsed act is still a drop target. Its
    // top edge belongs to the gap above: a chapter dropped there stays outside.
    this.dropZone(
      row,
      (kind, id, spot) => {
        if (kind === "act") this.commit(opMoveAct(id, act.id, spot === "below"));
        else if (kind !== "chapter") return;
        else if (spot === "above") this.commit(opMoveChapterOutside(id, act.id));
        else this.commit(opMoveChapter(id, act.id, null));
      },
      (kind, y) => (kind === "act" ? halves(y) : y < 1 / 3 ? "above" : "into")
    );
    attachRowMenu(row, row, () => this.actMenu(act));

    if (collapsed) return;
    const body = box.createDiv({ cls: "inkswell-outline__children" });
    // Empty act still accepts chapter drops.
    this.dropZone(body, (kind, id) => {
      if (kind === "chapter") this.commit(opMoveChapter(id, act.id, null));
    });
    if (act.chapters.length === 0) {
      body.createDiv({ cls: "inkswell-outline__empty", text: t("outline.dropChapters") });
    }
    for (const c of act.chapters) this.renderChapter(body, c, act.id, fills);
  }

  private renderChapter(
    parent: HTMLElement,
    chapter: ChapterNode,
    actId: string | null,
    fills: Map<string, (m: { words: number; scenes: number } | undefined) => void>
  ): void {
    const box = parent.createDiv({ cls: "inkswell-outline__chapter" });
    const collapsed = this.collapsed.has(`ch:${chapter.id}`);
    const row = box.createDiv({ cls: "inkswell-outline__row is-chapter" });
    this.grip(row);
    this.chevron(row, `ch:${chapter.id}`);
    const name = row.createDiv({ cls: "inkswell-outline__name" });
    name.createSpan({ text: chapter.title });
    const meta = name.createSpan({ cls: "inkswell-outline__meta", text: "…" });

    const bar = row.createDiv({ cls: "inkswell-progress inkswell-outline__progress" });
    const fill = bar.createDiv({ cls: "inkswell-progress__fill" });
    if (!chapter.targetWords) bar.addClass("is-empty");

    const target = row.createEl("input", { type: "number", cls: "inkswell-outline__target" });
    tagField(target, `outline:target:${chapter.id}`);
    target.min = "0";
    target.placeholder = t("outline.target");
    target.value = chapter.targetWords ? String(chapter.targetWords) : "";
    target.onchange = () => {
      const n = Math.floor(Number(target.value));
      this.setTarget(chapter.id, Number.isFinite(n) && n > 0 ? n : 0);
    };

    const addSc = row.createEl("button", { cls: "inkswell-outline__mini", text: t("outline.addScene") });
    addSc.onclick = () => this.addScene(chapter);

    this.draggable(row, "chapter", chapter.id);
    // Chapter row accepts chapter-reorder (above/below this one, same act) and
    // scene drops (appended into this chapter) — a collapsed chapter still
    // accepts scene drops via its header.
    this.dropZone(
      row,
      (kind, id, spot) => {
        if (kind === "chapter") this.commit(opMoveChapter(id, actId, chapter.id, spot === "below"));
        else if (kind === "scene") this.commit(opMoveScene(id, chapter.id, null));
      },
      (_kind, y) => halves(y)
    );
    attachRowMenu(row, row, () => this.chapterMenu(chapter, actId));

    if (!collapsed) {
      const body = box.createDiv({ cls: "inkswell-outline__children" });
      this.dropZone(body, (kind, id) => {
        if (kind === "scene") this.commit(opMoveScene(id, chapter.id, null));
      });
      if (chapter.scenes.length === 0) {
        body.createDiv({ cls: "inkswell-outline__empty", text: t("outline.dropScenes") });
      }
      for (const s of chapter.scenes) this.renderScene(body, s, chapter.id);
    }

    // Fill counts + progress once the word counts resolve.
    fills.set(chapter.id, (m) => {
      const words = m?.words ?? 0;
      const scenes = m?.scenes ?? 0;
      meta.setText(
        chapter.targetWords
          ? tp("outline.chapter.metaTarget", scenes, {
              words: formatNumber(words),
              target: formatNumber(chapter.targetWords),
            })
          : tp("outline.chapter.meta", scenes, { words: formatNumber(words) })
      );
      if (chapter.targetWords) {
        fill.style.width = `${Math.max(0, Math.min(100, (words / chapter.targetWords) * 100))}%`;
        bar.toggleClass("is-done", words >= chapter.targetWords);
      }
    });
  }

  private renderScene(parent: HTMLElement, scene: SceneRef, chapterId: string | null): void {
    const row = parent.createDiv({ cls: "inkswell-outline__row is-scene" });
    if (scene.path && this.archived.has(scene.path)) row.addClass("is-inactive");
    this.grip(row);
    const name = row.createSpan({ cls: "inkswell-outline__name inkswell-outline__scene", text: scene.title });
    if (scene.path) {
      name.addClass("is-link");
      // Open the scene in the Write editor (not a plain note tab).
      name.onclick = () => this.plugin.openSceneInWrite(scene.path!);
      openSceneOnModClick(name, this.app, scene.path);
    }
    this.draggable(row, "scene", scene.title);
    // Scene row accepts scene-reorder — placed above or below this one (by drop
    // position), into the same chapter.
    this.dropZone(
      row,
      (kind, id, spot) => {
        if (kind === "scene") this.commit(opMoveScene(id, chapterId, scene.title, spot === "below"));
      },
      (_kind, y) => halves(y)
    );
    attachRowMenu(row, row, () => this.sceneMenu(scene));
  }

  /** A labelled bucket container that is itself a drop target. */
  private bucket(
    container: HTMLElement,
    label: string | null,
    onDrop: (kind: DragKind, id: string) => void
  ): HTMLElement {
    const box = container.createDiv({ cls: "inkswell-outline__bucket" });
    if (label) box.createDiv({ cls: "inkswell-outline__subhead", text: label });
    const body = box.createDiv({ cls: "inkswell-outline__children" });
    this.dropZone(body, onDrop);
    return body;
  }

  /** The space above an act (null = below the last one): a chapter dropped here
   *  stays outside the acts, at this point in the book. */
  private gap(container: HTMLElement, beforeActId: string | null): void {
    this.dropZone(container.createDiv({ cls: "inkswell-outline__gap" }), (kind, id) => {
      if (kind === "chapter") this.commit(opMoveChapterOutside(id, beforeActId));
    });
  }

  private grip(row: HTMLElement): void {
    setIcon(row.createSpan({ cls: "inkswell-outline__grip" }), "grip-vertical");
  }

  /** Chevron that toggles an act/chapter's collapsed state and re-renders. */
  private chevron(row: HTMLElement, key: string): void {
    const isCollapsed = this.collapsed.has(key);
    const chev = row.createSpan({ cls: "inkswell-outline__chev" });
    setIcon(chev, isCollapsed ? "chevron-right" : "chevron-down");
    chev.setAttribute("aria-label", isCollapsed ? t("outline.expand") : t("outline.collapse"));
    chev.onclick = (e) => {
      e.stopPropagation();
      if (isCollapsed) this.collapsed.delete(key);
      else this.collapsed.add(key);
      this.rerender();
    };
  }

  private rerender(): void {
    if (this.container?.isConnected) this.render(this.container);
  }

  // --- Drag-and-drop primitives -------------------------------------------

  private draggable(el: HTMLElement, kind: DragKind, id: string): void {
    el.draggable = true;
    el.addEventListener("dragstart", (e) => {
      el.addClass("is-dragging");
      e.dataTransfer?.setData(`inkswell/outline-${kind}`, id);
      if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
    });
    el.addEventListener("dragend", () => el.removeClass("is-dragging"));
  }

  /** `spotAt` picks where a drop lands from the pointer's height within the
   *  element (0 = top edge, 1 = bottom edge). */
  private dropZone(
    el: HTMLElement,
    onDrop: (kind: DragKind, id: string, spot: DropSpot) => void,
    spotAt: (kind: DragKind, y: number) => DropSpot = () => "into"
  ): void {
    const spotOf = (kind: DragKind, e: DragEvent): DropSpot => {
      const r = el.getBoundingClientRect();
      return spotAt(kind, (e.clientY - r.top) / (r.height || 1));
    };
    const clearHints = () =>
      el.removeClasses(["is-drop-target", "is-drop-above", "is-drop-below"]);
    el.addEventListener("dragover", (e) => {
      const kind = this.draggedKind(e);
      if (!kind || !e.dataTransfer) return;
      e.preventDefault();
      e.stopPropagation();
      clearHints();
      const spot = spotOf(kind, e);
      el.addClass(spot === "into" ? "is-drop-target" : `is-drop-${spot}`);
    });
    el.addEventListener("dragleave", clearHints);
    el.addEventListener("drop", (e) => {
      clearHints();
      const kind = this.draggedKind(e);
      if (!kind || !e.dataTransfer) return;
      const id = e.dataTransfer.getData(`inkswell/outline-${kind}`);
      if (!id) return;
      e.preventDefault();
      e.stopPropagation();
      onDrop(kind, id, spotOf(kind, e));
    });
  }

  private draggedKind(e: DragEvent): DragKind | null {
    const types = e.dataTransfer?.types ?? [];
    if (types.includes("inkswell/outline-scene")) return "scene";
    if (types.includes("inkswell/outline-chapter")) return "chapter";
    if (types.includes("inkswell/outline-act")) return "act";
    return null;
  }

  /**
   * Apply an edit to the outline as the vault has it NOW, never to the tree
   * built at render: the host doesn't re-render while a field here has focus
   * (a chapter target), and writing that tree back undid another device's
   * scene moves and planned chapters (data-safety #43). Edits run one at a
   * time; this panel's earlier edits the store doesn't show yet are replayed
   * first ({@link replayPending}), so a quick second edit can't undo the first.
   */
  private commit(op: OutlineOp): void {
    const path = this.project?.vaultPath;
    if (!path) return;
    this.writing = this.writing.then(() => this.write(path, op));
  }

  private async write(path: string, op: OutlineOp): Promise<void> {
    const project = this.store.getProject(path);
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!project || !isMultiScene(project.draft) || !(file instanceof TFile)) return;
    const { base, pending } = replayPending(currentOutline(this.app, project), this.pending.get(path) ?? []);
    const next = op(base);
    if (sameOutline(next, base)) {
      this.setPending(path, pending);
      return;
    }
    this.setPending(path, [...pending, op]);
    if (this.project?.vaultPath === path) this.tree = next;
    // Self-write marks → the host soft-refreshes the structure panel in place,
    // so repeated drags don't reset the scroll position to the top each time.
    const ok = await applyOutline(this.app, file, project, next, op.moved?.(base) ?? [], (p) => this.plugin.selfWrites.mark(p));
    if (!ok) this.setPending(path, (this.pending.get(path) ?? []).filter((p) => p !== op));
  }

  /**
   * Record the edits still pending for `path`. While any are, every store
   * refresh drops the ones it now shows: an edit stays pending only until the
   * store has it, so a later change made elsewhere to the same chapter or
   * scene is never redone by this panel's next edit.
   */
  private setPending(path: string, ops: OutlineOp[]): void {
    if (ops.length > 0) this.pending.set(path, ops);
    else this.pending.delete(path);
    if (this.pending.size > 0 && !this.unwatch) {
      // subscribe() calls back at once, before `unwatch` is set: skip that call.
      let ready = false;
      const unsub = this.store.subscribe(() => {
        if (ready) this.prunePending();
      });
      ready = true;
      this.unwatch = unsub;
    }
    if (this.pending.size === 0 && this.unwatch) {
      this.unwatch();
      this.unwatch = null;
    }
  }

  private prunePending(): void {
    for (const [path, ops] of [...this.pending]) {
      const project = this.store.getProject(path);
      const left = project && isMultiScene(project.draft) ? replayPending(currentOutline(this.app, project), ops).pending : [];
      if (left.length !== ops.length) this.setPending(path, left);
    }
  }

  // --- Row menus (also the touch fallback for drag-drop) -------------------

  private sceneMenu(scene: SceneRef): Menu {
    const menu = new Menu();
    // The same scene items as Board and Grid (#72). A scene whose file is
    // missing gets only the Move items.
    const file = scene.path ? this.app.vault.getAbstractFileByPath(scene.path) : null;
    if (file instanceof TFile && this.project) {
      addSceneMenuItems(menu, this.app, this.project, scene.title, file, {
        includeOpen: true,
        plugin: this.plugin,
      });
    }
    menu.addSeparator();
    const chapters = this.allChapters();
    const labels = numberRepeats(chapters.map((c) => c.title)); // chapters may share a name (#58)
    chapters.forEach((c, k) => {
      menu.addItem((i) =>
        i.setTitle(t("outline.moveTo", { name: labels[k] })).onClick(() => this.commit(opMoveScene(scene.title, c.id, null)))
      );
    });
    menu.addItem((i) =>
      i.setTitle(t("outline.moveToUnassigned")).onClick(() => this.commit(opMoveScene(scene.title, null, null)))
    );
    return menu;
  }

  private chapterMenu(chapter: ChapterNode, actId: string | null): Menu {
    const menu = new Menu();
    menu.addItem((i) => i.setTitle(t("outline.menu.newScene")).setIcon("plus").onClick(() => this.addScene(chapter)));
    menu.addItem((i) => i.setTitle(t("outline.menu.rename")).setIcon("pencil").onClick(() => void this.renameChapter(chapter)));
    menu.addItem((i) => i.setTitle(t("common.delete")).setIcon("trash").onClick(() => void this.deleteChapter(chapter)));
    menu.addSeparator();
    for (const a of this.tree.acts) {
      if (a.id === actId) continue;
      menu.addItem((i) =>
        i.setTitle(t("outline.moveTo", { name: a.title })).onClick(() => this.commit(opMoveChapter(chapter.id, a.id, null)))
      );
    }
    if (actId !== null) {
      menu.addItem((i) =>
        i.setTitle(t("outline.moveToNoAct")).onClick(() => this.commit(opMoveChapter(chapter.id, null, null)))
      );
    }
    return menu;
  }

  private actMenu(act: ActNode): Menu {
    const menu = new Menu();
    menu.addItem((i) => i.setTitle(t("outline.menu.rename")).setIcon("pencil").onClick(() => void this.renameAct(act)));
    menu.addItem((i) => i.setTitle(t("common.delete")).setIcon("trash").onClick(() => void this.deleteAct(act)));
    const idx = this.tree.acts.findIndex((a) => a.id === act.id);
    if (idx > 0) {
      const before = this.tree.acts[idx - 1];
      menu.addItem((i) => i.setTitle(t("outline.menu.moveUp")).setIcon("arrow-up").onClick(() => this.commit(opMoveAct(act.id, before.id))));
    }
    if (idx < this.tree.acts.length - 1) {
      const after = this.tree.acts[idx + 2]?.id ?? null; // insert before the act two down = after the next
      menu.addItem((i) => i.setTitle(t("outline.menu.moveDown")).setIcon("arrow-down").onClick(() => this.commit(opMoveAct(act.id, after))));
    }
    return menu;
  }

  private allChapters(): ChapterNode[] {
    return [...this.tree.acts.flatMap((a) => a.chapters), ...this.tree.looseChapters];
  }

  // --- Create / rename / delete / target -----------------------------------

  /**
   * Create a scene without leaving the Tree. With a chapter, the scene is tagged
   * into it and inserted after its last scene (same convention as the Grid's
   * "New scene here…"). An empty chapter's first scene goes where the chapter
   * sits (first in the book for a prologue) and becomes its anchor, so it can't
   * fold into a same-named chapter just before it (#58). With null, it lands
   * unassigned.
   */
  private addScene(chapter: ChapterNode | null): void {
    if (!this.project) return;
    const empty = chapter !== null && chapter.scenes.length === 0;
    promptNewScene(this.app, this.store, this.plugin.settings, this.project, {
      afterTitle: chapter
        ? empty
          ? sceneSlotForChapter(this.tree, chapter.id)
          : chapter.scenes[chapter.scenes.length - 1]?.title
        : undefined,
      meta: chapter ? { chapter: chapter.title } : undefined,
      anchorChapter: empty ? chapter.id : undefined,
    });
  }

  private async addAct(): Promise<void> {
    const name = await promptText(this.app, { title: t("outline.newAct"), value: "", multiline: false, cta: t("common.add") });
    if (!name?.trim()) return;
    this.commit(opAddAct(newActNode(name.trim())));
  }

  private async addChapter(actId: string | null): Promise<void> {
    const name = await promptText(this.app, { title: t("outline.newChapter"), value: "", multiline: false, cta: t("common.add") });
    if (!name?.trim()) return;
    this.commit(opAddChapter(newChapterNode(name.trim()), actId));
  }

  private async renameChapter(chapter: ChapterNode): Promise<void> {
    const input = await promptText(this.app, { title: t("outline.renameChapter"), value: chapter.title, multiline: false, cta: t("common.rename") });
    const title = input?.trim();
    if (!title || title === chapter.title) return;
    this.commit(opRenameChapter(chapter.id, title));
  }

  private async renameAct(act: ActNode): Promise<void> {
    const input = await promptText(this.app, { title: t("outline.renameAct"), value: act.title, multiline: false, cta: t("common.rename") });
    const title = input?.trim();
    if (!title || title === act.title) return;
    this.commit(opRenameAct(act.id, title));
  }

  private async deleteChapter(chapter: ChapterNode): Promise<void> {
    const ok = await confirmDelete(
      this.app,
      chapter.scenes.length > 0
        ? tp("outline.deleteChapter.withScenes", chapter.scenes.length, { name: chapter.title })
        : t("outline.deleteChapter", { name: chapter.title })
    );
    if (!ok) return;
    // Move its scenes to unassigned, then drop the chapter node.
    this.commit(opDeleteChapter(chapter.id));
  }

  private async deleteAct(act: ActNode): Promise<void> {
    const ok = await confirmDelete(
      this.app,
      act.chapters.length > 0
        ? tp("outline.deleteAct.withChapters", act.chapters.length, { name: act.title })
        : t("outline.deleteAct", { name: act.title })
    );
    if (!ok) return;
    this.commit(opDeleteAct(act.id));
  }

  /** Target lives on the chapter config; it goes through the outline so the
   *  write path stays single. 0 clears it. */
  private setTarget(chapterId: string, value: number): void {
    this.commit(opSetChapterTarget(chapterId, value));
  }
}
