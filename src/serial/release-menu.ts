/**
 * Posting actions in the scene menus of a serial (serial-works plan D8):
 * Copy for posting…, Mark as posted / not posted / updated, and "Mark
 * everything up to here as posted…" with a date. Shared by `addSceneMenuItems` (Write, Board, Beats,
 * Plan, the Scenes companion) and Home's scene rows, so phones get them too.
 *
 * Posting is per release unit: in a multi-scene chapter, marking one scene
 * marks the chapter. The menu reads the store's CURRENT project (the caller's
 * may be a render-time snapshot) and the metadata cache; the writes are
 * `writePosted` (posted-io.ts).
 */

import { App, Menu, Notice, Setting, TFile } from "obsidian";
import { formatNumber, t, tp } from "../i18n";
import { FormModal } from "../lib/form-modal";
import { isDateKey } from "../lib/date-key";
import type { Project } from "../projects/types";
import { dateKey } from "../tracking/types";
import { storyForm } from "./form";
import { openCopyForPosting } from "./copy-modal";
import { ReleaseMenuState, releaseMenuState } from "./posted";
import { PostedAction, PostedWriteResult, writePosted } from "./posted-io";
import { releaseScenes } from "./release-data";
import type InkswellPlugin from "../../main";

/** Runs this long or longer get a progress notice. */
const PROGRESS_MIN_FILES = 20;
/** How often the progress notice is redrawn. */
const PROGRESS_EVERY_MS = 250;

/** One posting run at a time: two bulk runs racing over the same notes helps nobody. */
let running = false;

interface UnitContext {
  state: ReleaseMenuState;
  filesOf: (indices: readonly number[]) => TFile[];
  unitFiles: TFile[];
  title: string;
}

/** The release unit holding scene `sceneTitle`, read fresh; null when its story isn't a serial. */
function unitContext(plugin: InkswellPlugin, snapshot: Project, sceneTitle: string): UnitContext | null {
  const projects = plugin.store.getProjects();
  const project = plugin.store.getProject(snapshot.vaultPath) ?? snapshot;
  if (storyForm(projects, project) !== "serial") return null;
  const ctx = releaseScenes(plugin.app, project);
  const index = project.scenes.findIndex((s) => s.title === sceneTitle);
  const state = releaseMenuState(ctx.units, (i) => ctx.posted[i].posted, index);
  if (!state) return null;
  const filesOf = (indices: readonly number[]) =>
    indices.map((i) => ctx.files[i]).filter((f): f is TFile => f !== null);
  return { state, filesOf, unitFiles: filesOf(state.unit.indices), title: state.unit.title };
}

/**
 * Copy for posting… on the unit holding scene `sceneTitle`: the menu item and
 * the Release list's buttons. The copied notice offers Mark as posted today,
 * or Mark as updated when the unit is posted already.
 */
export function copyUnitForPosting(plugin: InkswellPlugin, snapshot: Project, sceneTitle: string): void {
  const unit = unitContext(plugin, snapshot, sceneTitle);
  if (unit) startCopy(plugin, unit.unitFiles, unit.title, unit.state.unitPosted);
}

function startCopy(plugin: InkswellPlugin, files: TFile[], title: string, posted: boolean): void {
  void openCopyForPosting(plugin, { title, files, posted }, (hashes) =>
    void (posted
      ? runPosting(plugin, files, "update", t("serial.posted.updated", { title }), undefined, hashes)
      : runPosting(plugin, files, "post", t("serial.posted.marked", { title }), dateKey(new Date()), hashes))
  );
}

/** Add the posting items for scene `sceneTitle`, when its story is a serial. */
export function addReleaseMenuItems(
  menu: Menu,
  plugin: InkswellPlugin,
  snapshot: Project,
  sceneTitle: string
): void {
  const unit = unitContext(plugin, snapshot, sceneTitle);
  if (!unit) return;
  const { state, filesOf, unitFiles, title } = unit;

  menu.addSeparator();
  menu.addItem((i) =>
    i
      .setTitle(t("serial.copy.menu"))
      .setIcon("clipboard-copy")
      .onClick(() => startCopy(plugin, unitFiles, title, state.unitPosted))
  );
  if (!state.unitPosted) {
    menu.addItem((i) =>
      i
        .setTitle(t("serial.posted.mark"))
        .setIcon("send")
        .onClick(() =>
          void runPosting(plugin, unitFiles, "post", t("serial.posted.marked", { title }), dateKey(new Date()))
        )
    );
  }
  if (state.unitPosted) {
    menu.addItem((i) =>
      i
        .setTitle(t("serial.posted.update"))
        .setIcon("refresh-cw")
        .onClick(() => void runPosting(plugin, unitFiles, "update", t("serial.posted.updated", { title })))
    );
  }
  if (state.unitAnyPosted) {
    menu.addItem((i) =>
      i
        .setTitle(t("serial.posted.unmark"))
        .setIcon("undo-2")
        .onClick(() => void runPosting(plugin, unitFiles, "unpost", t("serial.posted.unmarked", { title })))
    );
  }
  if (state.throughUnposted.length > 0) {
    const files = filesOf(state.throughUnposted);
    const units = state.throughUnits;
    menu.addItem((i) =>
      i
        .setTitle(t("serial.through.menu"))
        .setIcon("list-checks")
        .onClick(() =>
          new PostedThroughModal(plugin.app, { units, files: files.length, title }, (date) =>
            void runPosting(plugin, files, "post", tp("serial.through.done", units), date)
          ).open()
        )
    );
  }
}

/**
 * Run one posting action with the store held, editors saved first, a progress
 * notice on long runs, and one notice at the end. `hashes` (from Copy for
 * posting) are stored instead of the files' current fingerprints.
 */
async function runPosting(
  plugin: InkswellPlugin,
  files: TFile[],
  action: PostedAction,
  doneMessage: string,
  date?: string,
  hashes?: ReadonlyMap<string, string>
): Promise<void> {
  if (running) {
    new Notice(t("serial.posted.busy"));
    return;
  }
  running = true;
  const total = files.length;
  const progressText = (done: number) =>
    t("serial.through.progress", { done: formatNumber(done), total: formatNumber(total) });
  const progress = total >= PROGRESS_MIN_FILES ? new Notice(progressText(0), 0) : null;
  let drawn = 0;
  let result: PostedWriteResult;
  try {
    result = await writePosted(
      {
        app: plugin.app,
        holdRefresh: () => plugin.store.holdRefresh(),
        flushEditors: () => plugin.flushEditorsFor(new Set(files.map((f) => f.path))),
        mark: (p) => plugin.selfWrites.mark(p),
      },
      files,
      action,
      {
        date,
        hashes,
        onProgress: (done) => {
          if (!progress || (done < total && Date.now() - drawn < PROGRESS_EVERY_MS)) return;
          drawn = Date.now();
          progress.setMessage(progressText(done));
        },
      }
    );
  } finally {
    running = false;
    progress?.hide();
  }
  if (result.error !== undefined) {
    console.error("[Inkswell] Posting state write failed", result.error);
    new Notice(
      total > 1
        ? t("serial.posted.stopped", { done: formatNumber(result.done), total: formatNumber(total) })
        : t("serial.posted.failed")
    );
    return;
  }
  new Notice(doneMessage);
}

/** "Mark everything up to here as posted…": what it will do, and on which date. */
class PostedThroughModal extends FormModal {
  private dateInput: HTMLInputElement | null = null;

  constructor(
    app: App,
    private info: { units: number; files: number; title: string },
    private onSubmit: (date: string) => void
  ) {
    super(app);
    this.cta = t("serial.through.cta");
  }

  protected renderForm(contentEl: HTMLElement): void {
    contentEl.createEl("h3", { text: t("serial.through.title") });
    contentEl.createEl("p", {
      text: `${tp("serial.through.intro", this.info.units, { title: this.info.title })} ${t("serial.through.keep")}`,
    });
    new Setting(contentEl)
      .setName(t("serial.through.date"))
      .setDesc(t("serial.through.dateDesc"))
      .then((s) => {
        const input = s.controlEl.createEl("input", { type: "date" });
        input.value = dateKey(new Date());
        this.dateInput = input;
      });
    contentEl.createEl("p", {
      cls: "setting-item-description",
      text: tp("serial.through.writes", this.info.files),
    });
  }

  protected submit(): boolean {
    const date = this.dateInput?.value ?? "";
    if (!isDateKey(date)) {
      new Notice(t("serial.through.badDate"));
      return false;
    }
    this.onSubmit(date);
    return true;
  }
}
