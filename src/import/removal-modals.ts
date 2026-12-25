/**
 * The two dialogs that take imported files away again:
 *
 * - {@link RemoveImportModal}: Remove import… on an imported book (plan D10).
 * - {@link askUnfinishedImport}: the next import after one that never finished
 *   (decision 9): remove what it left, keep it, or decide later.
 *
 * Both list what the shared removal plan found (`src/lib/owned-removal.ts`):
 * files that go, files changed or added since (unticked: they stay unless the
 * writer ticks them), and files that aren't the import's (never touched). The
 * dialog stays open while the files go, so a long removal isn't silent.
 */
import { type App, Modal, Notice } from "obsidian";
import { formatDate, formatNumber, t, tp } from "../i18n";
import type { OwnedRemovalPlan } from "../lib/owned-removal";
import type { UnfinishedImport } from "./import-journal";
import { parseImportedAt } from "./imported";
import type { RemoveImportPlan } from "./remove-import";

const dateText = (ms: number): string => formatDate(ms, { dateStyle: "medium", timeStyle: "short" });

/** Kept files named in the dialog before "and N more". */
const NAMES_SHOWN = 5;

const relativeTo = (root: string, path: string): string =>
  (root && path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path).replace(/\.md$/, "");

/** "A, B, C and 12 more", paths shown relative to the book folder. */
export function nameSome(root: string, paths: readonly string[], max = NAMES_SHOWN): string {
  const names = paths.slice(0, max).map((p) => relativeTo(root, p)).join(", ");
  const more = paths.length - max;
  return more > 0 ? t("import.remove.andMore", { names, count: formatNumber(more) }) : names;
}

abstract class RemovalModal extends Modal {
  protected ticked = new Set<string>();
  private cta: HTMLButtonElement | null = null;
  private busy = false;

  constructor(
    app: App,
    protected plan: OwnedRemovalPlan
  ) {
    super(app);
  }

  /** Move the files; the dialog closes when it settles. */
  protected abstract remove(ticked: ReadonlySet<string>): Promise<void>;

  protected build(title: string, message: string): void {
    const el = this.contentEl;
    this.modalEl.addClass("inkswell-removal");
    el.createEl("h3", { text: title });
    el.createEl("p", { text: message });
    const { root, edited, keep } = this.plan;
    if (edited.length > 0) this.renderEdited(el, root, edited);
    if (keep.length > 0) {
      el.createEl("p", { text: tp("import.remove.others", keep.length, { names: nameSome(root, keep) }) });
    }
  }

  private renderEdited(el: HTMLElement, root: string, edited: readonly string[]): void {
    el.createEl("p", { text: tp("import.remove.edited", edited.length) });
    const boxes: HTMLInputElement[] = [];
    let all: HTMLInputElement | null = null;
    const row = (parent: HTMLElement, text: string, cls = ""): HTMLInputElement => {
      const label = parent.createEl("label", { cls: `inkswell-removal__row ${cls}`.trim() });
      const box = label.createEl("input", { type: "checkbox" });
      label.createSpan({ text });
      return box;
    };
    const sync = (): void => {
      if (all) {
        all.checked = this.ticked.size === edited.length;
        all.indeterminate = this.ticked.size > 0 && this.ticked.size < edited.length;
      }
      this.updateCta();
    };
    if (edited.length > 1) {
      const everything = row(el, t("import.remove.tickAll"), "is-all");
      all = everything;
      everything.addEventListener("change", () => {
        this.ticked = new Set(everything.checked ? edited : []);
        for (const b of boxes) b.checked = everything.checked;
        sync();
      });
    }
    const list = el.createDiv({ cls: "inkswell-removal__list" });
    for (const path of edited) {
      const box = row(list, relativeTo(root, path));
      boxes.push(box);
      box.addEventListener("change", () => {
        if (box.checked) this.ticked.add(path);
        else this.ticked.delete(path);
        sync();
      });
    }
  }

  /** The button row: remove, then `others`. `focusRemove`: Enter removes (the house rule for a dialog the writer asked for). */
  protected buttons(others: { text: string; run: () => void }[], focusRemove: boolean): void {
    const footer = this.contentEl.createDiv({ cls: "modal-button-container inkswell-removal__buttons" });
    const cta = footer.createEl("button", { cls: "mod-warning" });
    this.cta = cta;
    this.updateCta();
    cta.addEventListener("click", () => void this.run(footer));
    let last = cta;
    for (const o of others) {
      last = footer.createEl("button", { text: o.text });
      last.addEventListener("click", o.run);
    }
    window.setTimeout(() => (focusRemove ? cta : last).focus(), 0);
  }

  private updateCta(): void {
    this.cta?.setText(tp("import.remove.cta", this.plan.files.length + this.ticked.size));
  }

  private async run(footer: HTMLElement): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    footer.empty();
    footer.createSpan({ cls: "inkswell-import__muted", text: t("import.remove.working"), attr: { role: "status" } });
    for (const box of Array.from(this.contentEl.querySelectorAll("input"))) box.disabled = true;
    try {
      await this.remove(this.ticked);
    } finally {
      this.busy = false;
      this.close();
    }
  }

  /** The files are going: closing now would only hide it. */
  close(): void {
    if (!this.busy) super.close();
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

export class RemoveImportModal extends RemovalModal {
  constructor(
    app: App,
    private book: RemoveImportPlan,
    private title: string,
    private onRemove: (ticked: ReadonlySet<string>) => Promise<void>
  ) {
    super(app, book);
  }

  onOpen(): void {
    const { imported, root, edited, keep } = this.book;
    const at = parseImportedAt(imported.at);
    this.build(
      t("import.remove.heading", { title: this.title }),
      t("import.remove.intro", { source: imported.source, date: at === null ? imported.at : dateText(at) })
    );
    if (edited.length + keep.length > 0) {
      this.contentEl.createEl("p", { text: t("import.remove.whatStays", { folder: root || "/" }) });
    }
    this.contentEl.createEl("p", { cls: "inkswell-import__muted", text: t("import.remove.trash") });
    this.buttons([{ text: t("common.cancel"), run: () => this.close() }], true);
  }

  protected remove(ticked: ReadonlySet<string>): Promise<void> {
    return this.onRemove(ticked);
  }
}

/** What the writer chose about an unfinished import; "cancel" = the dialog was closed. */
export type UnfinishedChoice = "removed" | "keep" | "later" | "cancel";

class UnfinishedImportModal extends RemovalModal {
  private choice: UnfinishedChoice = "cancel";

  constructor(
    app: App,
    private found: UnfinishedImport,
    private onRemove: (ticked: ReadonlySet<string>) => Promise<void>,
    private done: (choice: UnfinishedChoice) => void
  ) {
    super(app, found.plan);
  }

  onOpen(): void {
    const { journal, plan } = this.found;
    this.build(
      t("import.unfinished.heading"),
      tp("import.unfinished.intro", plan.files.length + plan.edited.length, {
        title: journal.index.replace(/\.md$/, ""),
        date: dateText(journal.startedAt),
        folder: journal.folder,
      })
    );
    this.contentEl.createEl("p", { cls: "inkswell-import__muted", text: t("import.remove.trash") });
    const pick = (choice: UnfinishedChoice) => () => {
      this.choice = choice;
      this.close();
    };
    // The writer asked to import, not to remove: Enter must not remove.
    this.buttons(
      [
        { text: t("import.unfinished.keep"), run: pick("keep") },
        { text: t("import.unfinished.later"), run: pick("later") },
      ],
      false
    );
  }

  protected async remove(ticked: ReadonlySet<string>): Promise<void> {
    await this.onRemove(ticked);
    this.choice = "removed";
  }

  onClose(): void {
    super.onClose();
    this.done(this.choice);
  }
}

/** Ask what to do with an import that never finished; `onRemove` does the removing. */
export function askUnfinishedImport(
  app: App,
  found: UnfinishedImport,
  onRemove: (ticked: ReadonlySet<string>) => Promise<void>
): Promise<UnfinishedChoice> {
  return new Promise((resolve) => new UnfinishedImportModal(app, found, onRemove, resolve).open());
}

/** Tell the writer about files that couldn't be moved to the trash. */
export function noticeFailed(root: string, failed: readonly string[]): void {
  if (failed.length > 0) {
    new Notice(tp("import.remove.failed", failed.length, { names: nameSome(root, failed) }), 10000);
  }
}
