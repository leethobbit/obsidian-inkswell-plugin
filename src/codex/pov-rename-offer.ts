/**
 * After a Codex entry is renamed (in Inkswell, the file list or anywhere else),
 * offer to update the scenes that still have the old name as POV (#110). It
 * asks because the scenes are the writer's notes and there can be hundreds.
 *
 * The notice stays until it's answered or dismissed. Renaming the entry again
 * replaces it with one that remembers every earlier name, so a typo fixed right
 * after a rename doesn't lose track of the scenes.
 */

import { Notice, TFile } from "obsidian";
import { formatNumber, t, tp } from "../i18n";
import { getCodexEntities } from "./codex-store";
import { renamePov, scenesWithOldPov } from "./pov-rename";
import type { CodexEntity } from "./types";
import type InkswellPlugin from "../../main";

/** Obsidian updates the links to a renamed note first (same wait as snapshots). */
const AFTER_LINKS_MS = 2000;
/** Runs this long or longer get a progress notice. */
const PROGRESS_MIN_FILES = 20;
/** How often the progress notice is redrawn. */
const PROGRESS_EVERY_MS = 250;

const basenameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, "");

export class PovRenameOffers {
  /** Old names per renamed note, first one first, until its rename settles. */
  private pending = new Map<TFile, string[]>();
  private open = new Map<TFile, { names: string[]; notice: Notice }>();
  private timer: number | null = null;

  constructor(private plugin: InkswellPlugin) {}

  /** A note was renamed or moved; only a changed NAME matters. */
  noteRenamed(file: TFile, oldPath: string): void {
    if (file.extension !== "md") return;
    const old = basenameOf(oldPath);
    if (old === file.basename) return;
    const names = this.pending.get(file) ?? [...(this.open.get(file)?.names ?? [])];
    if (!names.includes(old)) names.push(old);
    this.pending.set(file, names);
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.settle(), AFTER_LINKS_MS);
  }

  dispose(): void {
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = null;
    this.pending.clear();
    for (const { notice } of this.open.values()) notice.hide();
    this.open.clear();
  }

  private settle(): void {
    this.timer = null;
    const batch = this.pending;
    this.pending = new Map();
    for (const [file, names] of batch) this.offer(file, names);
  }

  /** The Codex entry this note is now, or null when it isn't one (any more). */
  private entityOf(file: TFile): CodexEntity | null {
    return getCodexEntities(this.plugin.app).find((e) => e.path === file.path) ?? null;
  }

  private offer(file: TFile, names: string[]): void {
    this.open.get(file)?.notice.hide();
    this.open.delete(file);
    const entity = this.entityOf(file);
    if (!entity) return;
    const { app, store } = this.plugin;
    const count = scenesWithOldPov(app, store.getProjects(), entity, names).length;
    if (count === 0) return;
    let notice: Notice | null = null;
    const body = createFragment((frag) => {
      frag.createDiv({ text: tp("codex.povRename.offer", count, { old: names[0], name: entity.name }) });
      const update = frag.createEl("button", { cls: "inkswell-notice-action", text: t("codex.povRename.update") });
      update.onclick = (ev) => {
        ev.preventDefault();
        notice?.hide();
        this.open.delete(file);
        void this.update(file, names);
      };
    });
    notice = new Notice(body, 0);
    this.open.set(file, { names, notice });
  }

  private async update(file: TFile, names: string[]): Promise<void> {
    const plugin = this.plugin;
    // As things are now: the notice may have been up for a while.
    const entity = this.entityOf(file);
    if (!entity) return;
    const files = scenesWithOldPov(plugin.app, plugin.store.getProjects(), entity, names);
    const total = files.length;
    const progressText = (done: number) =>
      t("codex.povRename.progress", { done: formatNumber(done), total: formatNumber(total) });
    const progress = total >= PROGRESS_MIN_FILES ? new Notice(progressText(0), 0) : null;
    let drawn = 0;
    const result = await renamePov(
      {
        app: plugin.app,
        holdRefresh: () => plugin.store.holdRefresh(),
        flushEditors: () => plugin.flushEditorsFor(new Set(files.map((f) => f.path))),
        mark: (p) => plugin.selfWrites.mark(p),
      },
      files,
      names,
      entity.name,
      (done) => {
        if (!progress || (done < total && Date.now() - drawn < PROGRESS_EVERY_MS)) return;
        drawn = Date.now();
        progress.setMessage(progressText(done));
      }
    );
    progress?.hide();
    if (result.error !== undefined) {
      console.error("[Inkswell] POV rename failed", result.error);
      new Notice(t("codex.povRename.stopped", { done: formatNumber(result.done), total: formatNumber(total) }));
      this.offer(file, names); // for the scenes that are left
      return;
    }
    new Notice(tp("codex.povRename.done", result.changed, { name: entity.name }));
  }
}
