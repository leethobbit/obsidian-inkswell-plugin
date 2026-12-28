/**
 * Scenes companion (left sidebar by default; #53): the book's Act › Chapter ›
 * Scene outline, for jumping around and rearranging while you write,
 * Longform-style. A click opens the scene in Write or in the note tab you have
 * open (Settings → "Open scenes from the sidebar in") and Ctrl/Cmd-click in the
 * other one; right-click has the shared scene menu.
 *
 * Drag a scene or a chapter by its row, or use Move up / Move down in its menu.
 * A move is the same outline edit as in Plan → Structure, through the same
 * queue (`OutlineWriter`), so the two can be open side by side. It comes with a
 * way back: people click in this list all day, and a slip would quietly change
 * the book's order.
 */

import { Menu, Notice, TFile, WorkspaceLeaf } from "obsidian";
import type InkswellPlugin from "../../main";
import { t, tp } from "../i18n";
import { fillTemplate } from "../i18n/dom";
import { attachRowMenu } from "../lib/row-menu";
import { ChapterNode, OutlineTree, SceneRef, buildOutline, topLevel } from "../outliner/outline";
import { OutlineOp, opMoveChapter, opMoveScene } from "../outliner/outline-ops";
import { stepChapter, stepScene } from "../outliner/outline-steps";
import { CommittedEdit } from "../outliner/outline-writer";
import { Project } from "../projects/types";
import { addSceneMenuItems } from "../scenes/scene-actions";
import { onSceneClick } from "../scenes/scene-clicks";
import { SceneStatus, readSceneMeta, statusLabel } from "../scenes/scene-meta";
import { CompanionView } from "./companion-view";
import { CompanionId } from "./registry";

/** Its own type, so a row can't be dropped on another list of scenes. */
const DRAG_TYPE = "inkswell/companion-outline";

type DragKind = "scene" | "chapter";
interface Dragged {
  kind: DragKind;
  /** A scene's title or a chapter's id. */
  id: string;
  row: HTMLElement;
}

/** What a scene row shows besides its title. */
interface RowState {
  file: TFile | null;
  inactive: boolean;
  status?: SceneStatus;
}

interface Drawing {
  tree: OutlineTree;
  rows: Map<string, RowState>;
  /** Everything the list shows, as one string. */
  signature: string;
}

export class ScenesCompanionView extends CompanionView {
  /** The list as last drawn. */
  private list: { el: HTMLElement; signature: string } | null = null;
  /** The row being dragged. The list isn't redrawn under it. */
  private dragged: Dragged | null = null;
  private redrawAfterDrag = false;
  /** The element showing where a drop would land. */
  private hinted: HTMLElement | null = null;
  /** The last move's notice. Only the last move can be undone, so it's the only one up. */
  private undoNotice: Notice | null = null;

  constructor(leaf: WorkspaceLeaf, plugin: InkswellPlugin) {
    super(leaf, plugin);
  }

  protected companionId(): CompanionId {
    return "scenes";
  }

  protected opensScenes(): boolean {
    return true;
  }

  protected openInInkswell(): void {
    void this.plugin.openProjects();
  }

  /** Most saves change nothing listed here. Leaving the list alone then also
   *  keeps a click or drag that starts by leaving the editor (which saves). */
  protected updateBody(body: HTMLElement, project: Project): boolean {
    if (this.dragged?.row.isConnected) {
      this.redrawAfterDrag = true;
      return true;
    }
    this.dragged = null;
    return this.list?.el.parentElement === body && this.list.signature === this.read(project).signature;
  }

  protected renderBody(body: HTMLElement, project: Project): void {
    const el = body.createDiv();
    const { tree, rows, signature } = this.read(project);
    this.list = { el, signature };
    this.hinted = null;
    el.createDiv({ cls: "inkswell-companion__book", text: project.draft.title });
    if (project.scenes.length === 0) {
      this.empty(el, t("companion.scenes.none"));
      return;
    }
    for (const part of topLevel(tree)) {
      if (part.kind === "chapters") {
        const host = el.createDiv();
        for (const ch of part.chapters) this.renderChapter(host, project, ch, rows);
        this.listZone(host, project, "chapter", (id, anchor, after) => opMoveChapter(id, null, anchor, after));
        continue;
      }
      const { act } = part;
      const section = this.section(el, `act:${act.id}`, act.title, (host) => {
        for (const ch of act.chapters) this.renderChapter(host, project, ch, rows);
        this.listZone(host, project, "chapter", (id, anchor, after) => opMoveChapter(id, act.id, anchor, after));
      });
      this.headZone(section, project, "chapter", (id) => opMoveChapter(id, act.id));
    }
    if (tree.unassignedScenes.length > 0) {
      if (tree.acts.length > 0 || tree.looseChapters.length > 0) {
        const head = el.createDiv({ cls: "inkswell-companion__group", text: t("companion.scenes.unassigned") });
        this.dropZone(head, project, (d) => (d.kind === "scene" ? { el: head, spot: "into", op: opMoveScene(d.id, null) } : null));
      }
      const host = el.createDiv({ cls: "inkswell-companion__sectionbody" });
      for (const s of tree.unassignedScenes) this.renderScene(host, project, s, rows);
      this.listZone(host, project, "scene", (title, anchor, after) => opMoveScene(title, null, anchor, after));
    }
  }

  private read(project: Project): Drawing {
    const rows = new Map<string, RowState>();
    const scenes = project.scenes.map((s) => {
      const f = s.path ? this.app.vault.getAbstractFileByPath(s.path) : null;
      const file = f instanceof TFile ? f : null;
      const meta = file ? readSceneMeta(this.app, file) : null;
      rows.set(s.title, { file, inactive: !!meta?.inactive, status: meta?.status });
      return { title: s.title, path: s.path ?? null, indent: s.indent ?? 0, chapter: meta?.chapter, act: meta?.act };
    });
    const tree = buildOutline(project.inkswell?.acts, project.inkswell?.chapters, scenes);
    const signature = JSON.stringify([
      project.vaultPath,
      project.draft.title,
      tree,
      [...rows.values()].map((r) => [!!r.file, r.inactive, r.status]),
      this.plugin.settings.listOverrides["scene.status"],
      this.plugin.currentScene.get(),
    ]);
    return { tree, rows, signature };
  }

  private renderChapter(host: HTMLElement, project: Project, ch: ChapterNode, rows: Map<string, RowState>): void {
    const current = this.plugin.currentScene.get();
    const holdsCurrent = ch.scenes.some((s) => s.path === current);
    // Archived scenes are listed (dimmed) but not counted (#83).
    const counted = ch.scenes.filter((s) => !s.path || !rows.get(s.title)?.inactive).length;
    const section = this.section(
      host,
      `chapter:${ch.id}`,
      `${ch.title} · ${tp("companion.scenes.count", counted)}`,
      (inner) => {
        for (const s of ch.scenes) this.renderScene(inner, project, s, rows);
        this.listZone(inner, project, "scene", (title, anchor, after) => opMoveScene(title, ch.id, anchor, after));
      },
      holdsCurrent || ch.scenes.length <= 12
    );
    section.dataset.outlineId = ch.id;
    this.headZone(section, project, "scene", (title) => opMoveScene(title, ch.id));
    const head = section.querySelector("summary");
    if (!head) return;
    head.addClass("inkswell-companion__chapter");
    this.draggable(head, "chapter", ch.id);
    attachRowMenu(head, head, () => {
      const menu = new Menu();
      this.addMoves(menu, project.vaultPath, ch.title, (tree, down) => stepChapter(tree, ch.id, down));
      return menu;
    });
  }

  private renderScene(host: HTMLElement, project: Project, s: SceneRef, rows: Map<string, RowState>): void {
    const { file, inactive, status } = rows.get(s.title) ?? { file: null, inactive: false };
    const row = host.createDiv({ cls: "inkswell-companion__scenerow" });
    row.dataset.outlineId = s.title;
    if (s.indent > 0) row.addClass(`is-indent-${Math.min(s.indent, 3)}`);
    if (s.path && s.path === this.plugin.currentScene.get()) row.addClass("is-current");
    row.createSpan({ cls: "inkswell-companion__scenetitle", text: s.title });
    this.draggable(row, "scene", s.title);
    if (!file) row.addClass("is-missing");
    if (inactive) row.addClass("is-inactive");
    if (status) {
      row.createSpan({
        cls: `inkswell-status inkswell-status--${status}`,
        text: statusLabel(status, this.plugin.settings.listOverrides["scene.status"]),
      });
    }
    if (file) {
      row.setAttribute("role", "link");
      row.tabIndex = 0;
      onSceneClick(row, (click) => this.openScene(file, click));
    }
    attachRowMenu(row, row, () => {
      const menu = new Menu();
      if (file) {
        // Touch has no Ctrl/Cmd: both places are in the menu.
        menu.addItem((i) =>
          i.setTitle(t("scene.edit.openInWrite")).setIcon("pencil").onClick(() => this.plugin.openSceneInWrite(file.path))
        );
        const book = this.plugin.store.getProject(project.vaultPath) ?? project;
        addSceneMenuItems(menu, this.app, book, s.title, file, { includeOpen: true, plugin: this.plugin });
        menu.addSeparator();
      }
      this.addMoves(menu, project.vaultPath, s.title, (tree, down) => stepScene(tree, s.title, down));
      return menu;
    });
  }

  // --- Rearranging ---------------------------------------------------------------

  /** Move up / Move down; one with nowhere to go is greyed out. */
  private addMoves(
    menu: Menu,
    path: string,
    name: string,
    step: (tree: OutlineTree, down: boolean) => OutlineOp | null
  ): void {
    const plan = (down: boolean): OutlineOp | null => {
      const tree = this.plugin.outlineWriter.outline(path);
      return tree && step(tree, down);
    };
    for (const down of [false, true]) {
      menu.addItem((i) =>
        i
          .setTitle(down ? t("outline.menu.moveDown") : t("outline.menu.moveUp"))
          .setIcon(down ? "arrow-down" : "arrow-up")
          .setDisabled(plan(down) === null)
          .onClick(() => {
            const op = plan(down);
            if (op) void this.move(path, name, op);
          })
      );
    }
  }

  private async move(path: string, name: string, op: OutlineOp): Promise<void> {
    const edit = await this.plugin.outlineWriter.commit(path, op, { onlyChanges: true });
    if (edit) this.offerUndo(name, edit);
  }

  private offerUndo(name: string, edit: CommittedEdit): void {
    this.undoNotice?.hide();
    const body = createFragment((frag) => {
      fillTemplate(frag.createSpan(), t("companion.scenes.moved"), {
        title: (parent) => parent.append(name), // as text: a title may hold {braces}
        undo: (parent) => {
          const link = parent.createEl("a", { text: t("companion.scenes.undo") });
          link.onclick = (e) => {
            e.preventDefault();
            notice.hide();
            void edit.undo().then((done) => {
              if (!done) new Notice(t("companion.scenes.undoFailed"));
            });
          };
        },
      });
    });
    const notice = new Notice(body, 10000);
    this.undoNotice = notice;
  }

  private draggable(row: HTMLElement, kind: DragKind, id: string): void {
    row.draggable = true;
    row.addEventListener("dragstart", (e) => {
      this.dragged = { kind, id, row };
      row.addClass("is-dragging");
      e.dataTransfer?.setData(DRAG_TYPE, id);
      if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
    });
    row.addEventListener("dragend", () => {
      row.removeClass("is-dragging");
      this.hint(null);
      this.dragged = null;
      if (this.redrawAfterDrag) this.requestRender();
      this.redrawAfterDrag = false;
    });
  }

  /** The rows of `host` take a drop above or below themselves, by the half of
   *  the row the pointer is on; between two rows, the nearer one takes it. */
  private listZone(
    host: HTMLElement,
    project: Project,
    kind: DragKind,
    place: (id: string, anchor: string, after: boolean) => OutlineOp
  ): void {
    this.dropZone(host, project, (d, e) => {
      if (d.kind !== kind) return null;
      const rows = Array.from(host.children).filter((c): c is HTMLElement => (c as HTMLElement).dataset.outlineId !== undefined);
      const target = e.target as Node | null;
      const el =
        rows.find((r) => r.contains(target)) ??
        rows.find((r) => e.clientY < r.getBoundingClientRect().bottom) ??
        rows[rows.length - 1];
      const anchor = el?.dataset.outlineId;
      if (!el || anchor === undefined || anchor === d.id) return null;
      const box = el.getBoundingClientRect();
      const after = e.clientY > box.top + box.height / 2;
      return { el, spot: after ? "below" : "above", op: place(d.id, anchor, after) };
    });
  }

  /** A section's title takes a drop as "last in here", open or folded. */
  private headZone(section: HTMLElement, project: Project, kind: DragKind, into: (id: string) => OutlineOp): void {
    const head = section.querySelector("summary");
    if (head) this.dropZone(head, project, (d) => (d.kind === kind ? { el: head, spot: "into", op: into(d.id) } : null));
  }

  private dropZone(
    zone: HTMLElement,
    project: Project,
    landing: (d: Dragged, e: DragEvent) => { el: HTMLElement; spot: "above" | "below" | "into"; op: OutlineOp } | null
  ): void {
    zone.addEventListener("dragover", (e) => {
      const to = this.dragged && landing(this.dragged, e);
      if (!to) return; // not for this zone: the one around it may take it
      e.preventDefault();
      e.stopPropagation();
      this.hint(to.el, to.spot);
    });
    zone.addEventListener("dragleave", (e) => {
      if (!zone.contains(e.relatedTarget as Node | null)) this.hint(null);
    });
    zone.addEventListener("drop", (e) => {
      const d = this.dragged;
      const to = d && landing(d, e);
      if (!to) return;
      e.preventDefault();
      e.stopPropagation();
      this.hint(null);
      void this.move(project.vaultPath, d.kind === "scene" ? d.id : this.chapterTitle(project, d.id), to.op);
    });
  }

  private chapterTitle(project: Project, id: string): string {
    const tree = this.plugin.outlineWriter.outline(project.vaultPath);
    const all = tree ? [...tree.acts.flatMap((a) => a.chapters), ...tree.looseChapters] : [];
    return all.find((c) => c.id === id)?.title ?? "";
  }

  private hint(el: HTMLElement | null, spot: "above" | "below" | "into" = "into"): void {
    if (this.hinted && this.hinted !== el) this.hinted.removeClasses(["is-drop-above", "is-drop-below", "is-drop-target"]);
    this.hinted = el;
    if (!el) return;
    el.removeClasses(["is-drop-above", "is-drop-below", "is-drop-target"]);
    el.addClass(spot === "into" ? "is-drop-target" : `is-drop-${spot}`);
  }
}
