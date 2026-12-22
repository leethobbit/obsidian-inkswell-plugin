/**
 * Scene snapshots: the label dialog and Compare. Plan:
 * docs/plans/2026-12-scene-snapshots.md.
 */

import { App, Modal, Setting } from "obsidian";
import { FormModal } from "../lib/form-modal";
import { formatDate, formatNumber, t, tp } from "../i18n";
import { ProseDiff } from "./text-diff";
import type { SnapshotMeta } from "./snapshot-format";

/** The name a snapshot goes by in the UI: its label, else when it was taken. */
export function snapshotName(meta: SnapshotMeta): string {
  return meta.label ?? snapshotDate(meta);
}

/** When it was taken, in the UI language ("Dec 22, 2026, 2:30 PM"). */
export function snapshotDate(meta: SnapshotMeta): string {
  return meta.taken ? formatDate(meta.taken, { dateStyle: "medium", timeStyle: "short" }) : "";
}

/** Ask for an optional label. Resolves to the label ("" for none), or null when cancelled. */
export function askSnapshotLabel(app: App, scene: string): Promise<string | null> {
  return new Promise((resolve) => new SnapshotLabelModal(app, scene, resolve).open());
}

class SnapshotLabelModal extends FormModal {
  private result: string | null = null;
  private input: HTMLInputElement | null = null;

  constructor(
    app: App,
    private scene: string,
    private cb: (label: string | null) => void
  ) {
    super(app);
    this.cta = t("snapshot.modal.save");
  }

  protected renderForm(el: HTMLElement): void {
    el.createEl("h3", { text: t("snapshot.modal.title", { scene: this.scene }) });
    el.createEl("p", { cls: "inkswell-stats__muted", text: t("snapshot.modal.intro") });
    const label = el.createEl("label", { cls: "inkswell-snapshot__label", text: t("snapshot.modal.label") });
    this.input = label.createEl("input", {
      type: "text",
      cls: "inkswell-prompt__input",
      attr: { placeholder: t("snapshot.modal.placeholder") },
    });
  }

  protected submit(): void {
    this.result = this.input?.value.trim() ?? "";
  }

  onClose(): void {
    super.onClose();
    this.cb(this.result);
  }
}

/** Compare: the snapshot against the scene now, changes marked, the rest folded. */
export class CompareModal extends Modal {
  constructor(
    app: App,
    private name: string,
    private diff: ProseDiff,
    /** Restore this snapshot; the modal closes first. Absent = no Restore button. */
    private onRestore?: () => void
  ) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass("inkswell-snapshot-compare");
    const el = this.contentEl;
    el.createEl("h3", { text: t("snapshot.compare.title", { name: this.name }) });
    const { diff } = this;
    if (diff.identical) {
      el.createEl("p", { cls: "inkswell-stats__muted", text: t("snapshot.compare.identical") });
    } else {
      const head = el.createDiv({ cls: "inkswell-snapshot__comparehead" });
      head.createSpan({
        text: t("snapshot.compare.stats", {
          added: formatNumber(diff.wordsAdded),
          removed: formatNumber(diff.wordsRemoved),
        }),
      });
      const legend = head.createSpan({ cls: "inkswell-snapshot__legend" });
      legend.createEl("del", { text: t("snapshot.compare.legend.removed") });
      legend.createEl("ins", { text: t("snapshot.compare.legend.added") });

      const body = el.createDiv({ cls: "inkswell-snapshot__diff" });
      for (const row of diff.rows) {
        if (row.kind === "fold") {
          body.createDiv({ cls: "inkswell-snapshot__fold", text: tp("snapshot.compare.fold", row.count) });
        } else if (row.kind === "same") {
          body.createDiv({ cls: "inkswell-snapshot__para", text: row.text });
        } else if (row.kind === "removed") {
          body.createDiv({ cls: "inkswell-snapshot__para is-removed" }).createEl("del", { text: row.text });
        } else if (row.kind === "added") {
          body.createDiv({ cls: "inkswell-snapshot__para is-added" }).createEl("ins", { text: row.text });
        } else {
          const para = body.createDiv({ cls: "inkswell-snapshot__para is-changed" });
          for (const seg of row.segs) {
            if (seg.kind === "same") para.appendText(seg.text);
            else para.createEl(seg.kind === "removed" ? "del" : "ins", { text: seg.text });
          }
        }
      }
    }

    const buttons = new Setting(el);
    if (this.onRestore && !diff.identical) {
      buttons.addButton((b) =>
        b.setButtonText(t("snapshot.restore")).onClick(() => {
          this.close();
          this.onRestore?.();
        })
      );
    }
    buttons.addButton((b) => b.setButtonText(t("common.close")).setCta().onClick(() => this.close()));
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
