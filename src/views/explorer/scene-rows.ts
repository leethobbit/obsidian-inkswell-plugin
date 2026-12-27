/**
 * Scene-row rendering for the Explorer panel's scene tree: status badge,
 * drag-reorder, indent/unindent, touch move up/down, and the per-scene
 * context menu. Extracted from explorer-view.ts.
 */

import { App, Menu, TFile } from "obsidian";
import { t } from "../../i18n";
import { attachRowMenu } from "../../lib/row-menu";
import { tryFileOp } from "../../lib/notify";
import { sceneFacts } from "../../outliner/apply-outline";
import { removeSceneFromIndex, updateScenes } from "../../projects/index-writer";
import { ProjectStats } from "../../projects/project-stats";
import {
  indentScene,
  moveScene,
  unindentScene,
} from "../../projects/scene-tree";
import { Project } from "../../projects/types";
import {
  deleteScene,
  editSynopsis,
  openScene,
  openSceneOnModClick,
  renameScene,
} from "../../scenes/scene-actions";
import { EditSceneModal } from "../../scenes/edit-scene-modal";
import { readSceneMeta, statusLabel } from "../../scenes/scene-meta";
import { addReleaseMenuItems } from "../../serial/release-menu";
import type InkswellPlugin from "../../../main";

export class SceneRows {
  private app: App;
  private plugin: InkswellPlugin;
  private stats: ProjectStats;
  /** Called when a scene row is clicked — selects it (the host drives the Inspector). */
  private onSelectScene: (file: TFile) => void;

  constructor(
    app: App,
    plugin: InkswellPlugin,
    stats: ProjectStats,
    onSelectScene: (file: TFile) => void
  ) {
    this.app = app;
    this.plugin = plugin;
    this.stats = stats;
    this.onSelectScene = onSelectScene;
  }

  render(
    parent: HTMLElement,
    project: Project,
    scene: Project["scenes"][number],
    index: number,
    activeScenePath: string | null
  ): void {
    const row = parent.createDiv({ cls: "inkswell-scene" });
    row.style.paddingLeft = `${8 + scene.indent * 16}px`;
    row.draggable = true;
    if (scene.path) {
      row.dataset.scenePath = scene.path;
      if (scene.path === activeScenePath) row.addClass("is-active");
    }

    const title = row.createSpan({ cls: "inkswell-scene__title", text: scene.title });
    if (!scene.path) {
      title.addClass("inkswell-scene__missing");
      title.setAttribute("aria-label", t("home.scene.missingFile"));
    }

    // Status badge + color tint from the scene's own frontmatter.
    if (scene.path) {
      const file = this.app.vault.getAbstractFileByPath(scene.path);
      if (file instanceof TFile) {
        const meta = readSceneMeta(this.app, file);
        if (meta.color) row.style.borderLeft = `3px solid ${meta.color}`;
        if (meta.inactive) row.addClass("is-inactive");
        if (meta.status) {
          row.createSpan({
            cls: `inkswell-status inkswell-status--${meta.status}`,
            text: statusLabel(meta.status, this.plugin.settings.listOverrides["scene.status"]),
          });
        }
      }
    }

    if (this.plugin.settings.showWordCounts && scene.path) {
      const wc = row.createSpan({ cls: "inkswell-scene__count" });
      void this.stats.sceneWords(scene.path).then((w) => wc.setText(`${w}`));
    }

    // Click selects the scene (the host shows it in the Inspector). Ctrl/Cmd- or
    // middle-click opens it in a regular tab; so does the menu's first item.
    row.onclick = () => {
      if (!scene.path) return;
      const file = this.app.vault.getAbstractFileByPath(scene.path);
      if (file instanceof TFile) this.onSelectScene(file);
    };
    openSceneOnModClick(row, this.app, scene.path);

    // Right-click (desktop) / "⋯" tap (touch) → scene menu. On touch the menu
    // also carries Move up / Move down (drag-drop doesn't fire on touch).
    attachRowMenu(row, row, () => {
      const menu = this.sceneMenu(project, index);
      this.addReorderItems(menu, project, index);
      return menu;
    });

    this.wireDrag(row, project, index);
  }

  private sceneMenu(project: Project, index: number): Menu {
    const menu = new Menu();
    const file = this.indexFile(project);
    if (!file) return menu;

    const scene = project.scenes[index];
    const sceneFile = scene?.path ? this.app.vault.getAbstractFileByPath(scene.path) : null;
    if (sceneFile instanceof TFile) {
      menu.addItem((i) =>
        i.setTitle(t("common.openInNewTab")).setIcon("file-text").onClick(() => openScene(this.app, sceneFile))
      );
      menu.addSeparator();
    }

    menu.addItem((i) =>
      i
        .setTitle(t("home.scene.indent"))
        .setIcon("indent")
        .onClick(() =>
          void tryFileOp(
            () => this.reorder(file, (s) => indentScene(s, index)),
            t("home.scene.indentFailed")
          )
        )
    );
    menu.addItem((i) =>
      i
        .setTitle(t("home.scene.unindent"))
        .setIcon("outdent")
        .onClick(() =>
          void tryFileOp(
            () => this.reorder(file, (s) => unindentScene(s, index)),
            t("home.scene.unindentFailed")
          )
        )
    );
    // Scene-content actions (edit synopsis, rename, delete) when the file exists.
    if (scene && sceneFile instanceof TFile) {
      menu.addSeparator();
      menu.addItem((i) =>
        i
          .setTitle(t("scene.menu.edit"))
          .setIcon("settings-2")
          .onClick(() => new EditSceneModal(this.app, sceneFile, project, this.plugin).open())
      );
      menu.addItem((i) =>
        i
          .setTitle(t("scene.menu.editSynopsis"))
          .setIcon("text")
          .onClick(() => void editSynopsis(this.app, sceneFile, (p) => this.plugin.selfWrites.mark(p)))
      );
      menu.addItem((i) =>
        i
          .setTitle(t("scene.menu.rename"))
          .setIcon("pencil")
          .onClick(() =>
            void renameScene(this.app, project, scene.title, sceneFile, (p) =>
              this.plugin.selfWrites.mark(p)
            )
          )
      );
      // Serial stories only: the posting actions (same as every other scene menu).
      addReleaseMenuItems(menu, this.plugin, project, scene.title);
    }

    menu.addSeparator();
    menu.addItem((i) =>
      i
        .setTitle(t("home.scene.removeFromProject"))
        .setIcon("link-2-off")
        .onClick(() => {
          if (scene?.title) {
            // Removing a scene from the index also drops its own fingerprint
            // entry, so the notify batch names BOTH paths — mark both or the
            // coverage check voids the soft refresh.
            this.plugin.selfWrites.mark(file.path);
            if (scene.path) this.plugin.selfWrites.mark(scene.path);
            void tryFileOp(
              () => removeSceneFromIndex(this.app, file, scene.title),
              t("home.scene.removeFailed")
            );
          }
        })
    );
    if (scene && sceneFile instanceof TFile) {
      menu.addItem((i) =>
        i
          .setTitle(t("scene.menu.delete"))
          .setIcon("trash")
          .onClick(() => void deleteScene(this.app, project, scene.title, sceneFile))
      );
    }
    return menu;
  }

  private wireDrag(row: HTMLElement, project: Project, index: number): void {
    // Positional drop: the pointer's vertical position within the row picks
    // above (top half) vs below (bottom half), and the indicator line matches
    // exactly where the scene lands. (Same model as Plan → Outline.) The old
    // whole-row indicator drew a bottom line but always inserted into the row's
    // slot — i.e. ABOVE it — so the hint was a full item off from the result.
    const isAfter = (e: DragEvent): boolean => {
      const r = row.getBoundingClientRect();
      return e.clientY > r.top + r.height / 2;
    };
    const clearHints = () => row.removeClasses(["is-drop-above", "is-drop-below"]);

    row.addEventListener("dragstart", (e) => {
      row.addClass("is-dragging");
      e.dataTransfer?.setData(
        "inkswell/scene",
        JSON.stringify({ project: project.vaultPath, index })
      );
      if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
    });
    row.addEventListener("dragend", () => {
      row.removeClass("is-dragging");
      clearHints();
    });
    row.addEventListener("dragover", (e) => {
      e.preventDefault();
      clearHints();
      row.addClass(isAfter(e) ? "is-drop-below" : "is-drop-above");
    });
    row.addEventListener("dragleave", clearHints);
    row.addEventListener("drop", (e) => {
      e.preventDefault();
      clearHints();
      const raw = e.dataTransfer?.getData("inkswell/scene");
      if (!raw) return;
      const payload = JSON.parse(raw) as { project: string; index: number };
      if (payload.project !== project.vaultPath) return; // only within a project
      const file = this.indexFile(project);
      if (!file) return;
      // Below this row → insert before the next row; above → take this row's slot.
      const to = isAfter(e) ? index + 1 : index;
      void tryFileOp(
        () => this.move(file, project, payload.index, to),
        t("home.scene.reorderFailed")
      );
    });
  }

  /**
   * Touch fallback for drag-reorder (drag events don't fire on touch): Move up /
   * Move down, routed through the same `moveScene`/`updateScenes` write path the
   * drop handler uses, so behavior (and nesting) stays identical.
   */
  private addReorderItems(menu: Menu, project: Project, index: number): void {
    const file = this.indexFile(project);
    if (!file) return;
    const last = project.scenes.length - 1;
    if (index <= 0 && index >= last) return; // nothing to move
    menu.addSeparator();
    if (index > 0) {
      menu.addItem((i) =>
        i
          .setTitle(t("home.scene.moveUp"))
          .setIcon("arrow-up")
          .onClick(() =>
            void tryFileOp(
              () => this.move(file, project, index, index - 1),
              t("home.scene.moveFailed")
            )
          )
      );
    }
    if (index < last) {
      menu.addItem((i) =>
        i
          .setTitle(t("home.scene.moveDown"))
          .setIcon("arrow-down")
          .onClick(() =>
            void tryFileOp(
              // moveScene's `to` is a PRE-removal slot: to = index + 1 splices
              // the scene right back where it was (no-op). One step down =
              // insert before the element two slots down.
              () => this.move(file, project, index, index + 2),
              t("home.scene.moveFailed")
            )
          )
      );
    }
  }

  /**
   * A reorder-shaped index write, marked as a self-write first so the host
   * soft-refreshes the scene list in place — a full body rebuild would reset
   * the dashboard's scroll position on every move.
   */
  private reorder(
    file: TFile,
    transform: Parameters<typeof updateScenes>[2],
    move?: Parameters<typeof updateScenes>[4]
  ): Promise<void> {
    this.plugin.selfWrites.mark(file.path);
    return updateScenes(this.app, file, transform, undefined, move);
  }

  /** Move the scene at `from` to the slot `to`, naming it so a serial's arcs stay where they are. */
  private move(file: TFile, project: Project, from: number, to: number): Promise<void> {
    return this.reorder(
      file,
      (s) => moveScene(s, from, to),
      { moved: (before) => before.slice(from, from + 1).map((s) => s.title), facts: sceneFacts(this.app, project) }
    );
  }

  private indexFile(project: Project): TFile | null {
    const f = this.app.vault.getAbstractFileByPath(project.vaultPath);
    return f instanceof TFile ? f : null;
  }
}
