/**
 * Arc actions for a serial (serial Plan pane): the arc dialog, plan / edit /
 * delete, and the scene-menu items that start an arc at a chapter. Every write
 * is `updateArcs` on the draft's own index (arcs are per draft, like
 * chapters), applied to the CURRENT list (gotcha 10). Scene notes are never
 * written.
 */

import { App, Menu, Notice, Setting, TFile } from "obsidian";
import { t } from "../i18n";
import { FormModal } from "../lib/form-modal";
import { tryFileOp } from "../lib/notify";
import { updateArcs } from "../projects/index-writer";
import type { Project } from "../projects/types";
import { confirmDelete } from "../scenes/scene-actions";
import { Arc, ArcLayout, anchorArc, arcRanges, newArcId, parseArcs, removeArc, unanchorArc, upsertArc } from "./arcs";
import { storyForm } from "./form";
import { releaseScenes } from "./release-data";
import type { ReleaseUnit } from "./units";
import type InkswellPlugin from "../../main";

/** A draft's arcs laid over its release units. */
export function arcLayoutOf(project: Project, units: readonly ReleaseUnit[]): ArcLayout {
  return arcRanges(
    units,
    project.scenes.map((s) => s.title),
    parseArcs(project.inkswell?.arcs)
  );
}

/** Apply `transform` to the draft's CURRENT arcs. */
export async function writeArcs(
  plugin: InkswellPlugin,
  project: Project,
  transform: (current: Arc[]) => Arc[]
): Promise<boolean> {
  const file = plugin.app.vault.getAbstractFileByPath(project.vaultPath);
  if (!(file instanceof TFile)) return false;
  plugin.selfWrites.mark(file.path);
  const ok = await tryFileOp(async () => {
    await updateArcs(plugin.app, file, transform);
    return true;
  }, t("arc.saveFailed"));
  return ok === true;
}

interface ArcFields {
  title: string;
  summary: string;
  target: number | undefined;
}

class ArcModal extends FormModal {
  private fields: ArcFields;

  constructor(
    app: App,
    private heading: string,
    initial: Partial<Arc>,
    private onSave: (fields: ArcFields) => Promise<boolean>
  ) {
    super(app);
    this.fields = { title: initial.title ?? "", summary: initial.summary ?? "", target: initial.targetChapters };
  }

  protected renderForm(contentEl: HTMLElement): void {
    contentEl.createEl("h3", { text: this.heading });
    new Setting(contentEl).setName(t("arc.modal.name")).addText((text) => {
      text.setValue(this.fields.title);
      text.onChange((v) => (this.fields.title = v));
    });
    new Setting(contentEl)
      .setName(t("arc.modal.summary"))
      .setDesc(t("arc.modal.summaryDesc"))
      .addText((text) => {
        text.setValue(this.fields.summary);
        text.onChange((v) => (this.fields.summary = v));
      });
    new Setting(contentEl)
      .setName(t("arc.modal.target"))
      .setDesc(t("arc.modal.targetDesc"))
      .addText((text) => {
        text.inputEl.type = "number";
        text.inputEl.min = "1";
        text.setValue(this.fields.target ? String(this.fields.target) : "");
        text.onChange((v) => {
          const n = Math.floor(Number(v));
          this.fields.target = v.trim() && Number.isFinite(n) && n >= 1 ? n : undefined;
        });
      });
  }

  protected async submit(): Promise<boolean> {
    if (!this.fields.title.trim()) {
      new Notice(t("arc.modal.nameRequired"));
      return false;
    }
    return this.onSave({ ...this.fields, title: this.fields.title.trim(), summary: this.fields.summary.trim() });
  }
}

const patchOf = (f: ArcFields) => ({
  title: f.title,
  summary: f.summary || undefined,
  targetChapters: f.target,
});

/** New arc dialog. With `startAt`, the arc starts at that scene; without, it's planned. */
export function promptNewArc(plugin: InkswellPlugin, project: Project, startAt?: { scene: string; label: string }): void {
  new ArcModal(plugin.app, t("arc.modal.newTitle"), {}, async (f) => {
    const id = newArcId();
    const ok = await writeArcs(plugin, project, (cur) => {
      const added = upsertArc(cur, id, patchOf(f));
      return startAt ? anchorArc(added, id, startAt.scene) : added;
    });
    if (ok && startAt) new Notice(t("arc.started", { title: f.title, chapter: startAt.label }));
    return ok;
  }).open();
}

export function promptEditArc(plugin: InkswellPlugin, project: Project, arc: Arc): void {
  new ArcModal(plugin.app, t("arc.modal.editTitle"), arc, (f) =>
    writeArcs(plugin, project, (cur) => upsertArc(cur, arc.id, patchOf(f)))
  ).open();
}

export async function deleteArcAsk(plugin: InkswellPlugin, project: Project, arc: Arc): Promise<void> {
  if (!(await confirmDelete(plugin.app, t("arc.delete.confirm", { title: arc.title })))) return;
  await writeArcs(plugin, project, (cur) => removeArc(cur, arc.id));
}

/** The ⋯ menu of an arc (Runway header, Overview list). */
export function addArcItems(menu: Menu, plugin: InkswellPlugin, project: Project, arc: Arc): void {
  menu.addItem((i) => i.setTitle(t("arc.menu.edit")).setIcon("pencil").onClick(() => promptEditArc(plugin, project, arc)));
  if (arc.firstScene) {
    menu.addItem((i) =>
      i
        .setTitle(t("arc.menu.unanchor"))
        .setIcon("unlink")
        .onClick(() => void writeArcs(plugin, project, (cur) => unanchorArc(cur, arc.id)))
    );
  }
  menu.addItem((i) =>
    i.setTitle(t("arc.menu.delete")).setIcon("trash").onClick(() => void deleteArcAsk(plugin, project, arc))
  );
}

/**
 * Scene-menu items for a serial: start an arc at the chapter holding
 * `sceneTitle` (a new one, or one of the planned arcs), or, on a chapter an arc
 * starts at, take that start away. Nothing for a novel or an archived scene.
 */
export function addArcMenuItems(menu: Menu, plugin: InkswellPlugin, snapshot: Project, sceneTitle: string): void {
  const projects = plugin.store.getProjects();
  const project = plugin.store.getProject(snapshot.vaultPath) ?? snapshot;
  if (storyForm(projects, project) !== "serial") return;
  const { units } = releaseScenes(plugin.app, project);
  const index = project.scenes.findIndex((s) => s.title === sceneTitle);
  const at = units.findIndex((u) => u.indices.includes(index));
  if (at < 0) return;
  const unit = units[at];
  const anchor = project.scenes[unit.indices[0]].title;
  const layout = arcLayoutOf(project, units);
  const startsHere = layout.groups.find((g) => g.arc && g.start === at)?.arc;

  menu.addSeparator();
  if (startsHere) {
    menu.addItem((i) =>
      i
        .setTitle(t("arc.menu.unanchor"))
        .setIcon("unlink")
        .onClick(() => void writeArcs(plugin, project, (cur) => unanchorArc(cur, startsHere.id)))
    );
    return;
  }
  menu.addItem((i) =>
    i
      .setTitle(t("arc.menu.start"))
      .setIcon("flag")
      .onClick(() => promptNewArc(plugin, project, { scene: anchor, label: unit.title }))
  );
  for (const arc of [...layout.planned, ...layout.missing]) {
    menu.addItem((i) =>
      i
        .setTitle(t("arc.menu.startPlanned", { title: arc.title }))
        .setIcon("flag")
        .onClick(async () => {
          const ok = await writeArcs(plugin, project, (cur) => anchorArc(cur, arc.id, anchor));
          if (ok) new Notice(t("arc.started", { title: arc.title, chapter: unit.title }));
        })
    );
  }
}
