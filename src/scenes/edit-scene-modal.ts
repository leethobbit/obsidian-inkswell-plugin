/**
 * "Edit scene" modal: edit a scene's metadata (status, POV, act, etc.) from a
 * right-click menu without navigating to Write. Reuses the shared scene-meta form
 * (so it stays in lockstep with the Scene Inspector); fields autosave on change,
 * writing frontmatter only.
 *
 * The form re-renders whenever the scene's metadata changes, as the Inspector
 * does: chip fields (Characters, Location, Plotlines, the writer's own link and
 * list fields) draw from the saved value, so a pick or a removal only shows
 * once the form is rebuilt (#79). `preserveUi` carries focus, caret,
 * uncommitted text and the modal's scroll position across the rebuild, and
 * never re-focuses a menu on touch devices (#47).
 */

import { App, EventRef, Modal, Setting, TFile } from "obsidian";
import { t } from "../i18n";
import { commitFocusedField } from "../lib/focus-preserve";
import { preserveUi, tagScroller } from "../lib/scroll-preserve";
import { Project } from "../projects/types";
import { openScene } from "./scene-actions";
import { renderSceneMetaFields } from "./scene-meta-form";
import { inspectorFields, sceneStatuses } from "./scene-meta";
import { sceneFieldExtras } from "./scene-template-io";
import type InkswellPlugin from "../../main";

export class EditSceneModal extends Modal {
  private file: TFile;
  private project: Project | null;
  private plugin: InkswellPlugin | null;
  private form: HTMLElement | null = null;
  private metaRef: EventRef | null = null;

  constructor(
    app: App,
    file: TFile,
    project: Project | null = null,
    plugin: InkswellPlugin | null = null
  ) {
    super(app);
    this.file = file;
    this.project = project;
    this.plugin = plugin;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.createEl("h3", { text: t("scene.edit.heading", { name: this.file.basename }) });
    // Reuse the inspector classes so the field rows pick up existing styles.
    this.form = contentEl.createDiv({ cls: "inkswell-inspector inkswell-edit-scene" });
    this.renderForm();
    // Rebuild on the metadataCache event, not when the write resolves: the
    // cache is still stale at that point, so the new chip wouldn't be in it.
    // The modal scrolls on short screens, and the rebuild measures layout while
    // the form is half-built (autosized textareas), which clamps the scroll to
    // the top. Tag both boxes Obsidian may scroll so preserveUi restores them.
    tagScroller(this.modalEl, "edit-scene:modal");
    tagScroller(contentEl, "edit-scene:content");
    this.metaRef = this.app.metadataCache.on("changed", (file) => {
      if (file.path !== this.file.path || !this.form?.isConnected) return;
      preserveUi(this.containerEl, () => this.renderForm());
    });

    new Setting(contentEl)
      .addButton((b) =>
        b.setButtonText(t("scene.openInTab")).onClick(() => {
          this.close();
          openScene(this.app, this.file);
        })
      )
      .then((s) => {
        // Cross-panel jump to the in-plugin Write editor (only when wired).
        if (this.plugin) {
          s.addButton((b) =>
            b.setButtonText(t("scene.edit.openInWrite")).onClick(() => {
              this.close();
              this.plugin?.openSceneInWrite(this.file.path);
            })
          );
        }
      })
      .addButton((b) => b.setButtonText(t("common.done")).setCta().onClick(() => this.close()));
  }

  private renderForm(): void {
    const form = this.form;
    if (!form) return;
    form.empty();
    renderSceneMetaFields(
      form,
      this.app,
      this.file,
      this.project,
      this.plugin?.settings.disabledFeatures ?? [],
      (path) => this.plugin?.selfWrites.mark(path),
      this.plugin?.store.getProjects() ?? (this.project ? [this.project] : []),
      sceneStatuses(this.plugin?.settings.listOverrides["scene.status"]),
      inspectorFields(this.plugin?.settings.listOverrides["scene.fields"]),
      this.plugin ? sceneFieldExtras(this.app, this.plugin.settings) : {}
    );
  }

  onClose(): void {
    // These fields autosave on `change` — Escape / backdrop-click closes the
    // modal without blurring the focused field, so its pending edit would be
    // silently dropped with the DOM. Blur it first: `change` fires
    // synchronously and the field's own handler queues the write (which still
    // lands; only the rebuild listener goes).
    commitFocusedField(this.contentEl);
    if (this.metaRef) this.app.metadataCache.offref(this.metaRef);
    this.metaRef = null;
    this.form = null;
    this.contentEl.empty();
  }
}
