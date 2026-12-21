/**
 * Set scene word targets…: one `targetWords` for every scene of a draft, from
 * Home's book menu, the header's project menu and a command. Existing targets
 * are kept unless the writer unticks "Keep the targets scenes already have";
 * archived scenes are left alone. Rules in `word-target.ts`; the write is
 * `writeFrontmatterBulk` (store held, prose never touched).
 */

import { App, Notice, Setting, TFile } from "obsidian";
import { formatNumber, t, tp } from "../i18n";
import { writeFrontmatterBulk } from "../lib/bulk-frontmatter";
import { FormModal } from "../lib/form-modal";
import type { Project } from "../projects/types";
import { readSceneMeta } from "./scene-meta";
import { applyWordTarget, parseWordTarget, wordTargetChanges } from "./word-target";
import type InkswellPlugin from "../../main";

/** Runs this long or longer get a progress notice. */
const PROGRESS_MIN_FILES = 20;
/** How often the progress notice is redrawn. */
const PROGRESS_EVERY_MS = 250;

/** One run at a time. */
let running = false;

/** The draft's scene notes that get a target: every scene that isn't archived. */
function targetFiles(app: App, project: Project): TFile[] {
  const files: TFile[] = [];
  for (const scene of project.scenes) {
    if (scene.inactive || !scene.path) continue;
    const f = app.vault.getAbstractFileByPath(scene.path);
    if (f instanceof TFile) files.push(f);
  }
  return files;
}

/** Open the dialog for `snapshot`'s draft (read fresh from the store). */
export function openSceneTargets(plugin: InkswellPlugin, snapshot: Project): void {
  const project = plugin.store.getProject(snapshot.vaultPath) ?? snapshot;
  const title = project.draft.title;
  const files = targetFiles(plugin.app, project);
  if (files.length === 0) {
    new Notice(t("scene.targets.noScenes", { title }));
    return;
  }
  const withTarget = files.filter((f) => (readSceneMeta(plugin.app, f).targetWords ?? 0) > 0).length;
  const archived = project.scenes.some((s) => s.inactive);
  new SceneTargetsModal(plugin.app, { title, scenes: files.length, withTarget, archived }, (target, keep) =>
    void runTargets(plugin, files, target, keep)
  ).open();
}

async function runTargets(plugin: InkswellPlugin, files: TFile[], target: number, keep: boolean): Promise<void> {
  if (running) {
    new Notice(t("scene.targets.busy"));
    return;
  }
  running = true;
  const total = files.length;
  const progressText = (done: number) =>
    t("scene.targets.progress", { done: formatNumber(done), total: formatNumber(total) });
  const progress = total >= PROGRESS_MIN_FILES ? new Notice(progressText(0), 0) : null;
  let drawn = 0;
  try {
    const result = await writeFrontmatterBulk(
      {
        app: plugin.app,
        holdRefresh: () => plugin.store.holdRefresh(),
        flushEditors: () => plugin.flushEditorsFor(new Set(files.map((f) => f.path))),
        mark: (p) => plugin.selfWrites.mark(p),
      },
      files,
      (fm) => (wordTargetChanges(fm, target, keep) ? (current) => applyWordTarget(current, target, keep) : null),
      (done) => {
        if (!progress || (done < total && Date.now() - drawn < PROGRESS_EVERY_MS)) return;
        drawn = Date.now();
        progress.setMessage(progressText(done));
      }
    );
    progress?.hide();
    if (result.error !== undefined) {
      console.error("[Inkswell] Scene word target write failed", result.error);
      new Notice(t("scene.targets.stopped", { done: formatNumber(result.done), total: formatNumber(total) }));
      return;
    }
    new Notice(
      result.changed === 0
        ? t("scene.targets.nothing")
        : tp("scene.targets.done", result.changed, { target: formatNumber(target) })
    );
  } finally {
    running = false;
    progress?.hide();
  }
}

interface TargetsInfo {
  title: string;
  /** Scenes that would get the target (archived ones excluded). */
  scenes: number;
  /** Of those, how many already have one. */
  withTarget: number;
  /** The draft has archived scenes (left alone). */
  archived: boolean;
}

class SceneTargetsModal extends FormModal {
  private input: HTMLInputElement | null = null;
  private keep = true;

  constructor(
    app: App,
    private info: TargetsInfo,
    private onSubmit: (target: number, keepExisting: boolean) => void
  ) {
    super(app);
    this.cta = t("scene.targets.cta");
  }

  protected renderForm(contentEl: HTMLElement): void {
    const { title, scenes, withTarget, archived } = this.info;
    contentEl.createEl("h3", { text: t("scene.targets.title") });
    const intro = tp("scene.targets.intro", scenes, { title });
    contentEl.createEl("p", { text: archived ? `${intro} ${t("scene.targets.archived")}` : intro });
    new Setting(contentEl)
      .setName(t("scene.targets.words"))
      .setDesc(t("scene.targets.wordsDesc"))
      .then((s) => {
        const input = s.controlEl.createEl("input", { type: "number", attr: { min: "1", step: "100" } });
        input.placeholder = "3000"; // i18n-ignore: example number
        this.input = input;
      });
    if (withTarget > 0) {
      new Setting(contentEl)
        .setName(t("scene.targets.keep"))
        .setDesc(tp("scene.targets.keepDesc", withTarget))
        .addToggle((tg) => tg.setValue(this.keep).onChange((v) => (this.keep = v)));
    }
  }

  protected submit(): boolean {
    const target = parseWordTarget(this.input?.value ?? "");
    if (target === null) {
      new Notice(t("scene.targets.badNumber"));
      return false;
    }
    this.onSubmit(target, this.keep);
    return true;
  }
}
