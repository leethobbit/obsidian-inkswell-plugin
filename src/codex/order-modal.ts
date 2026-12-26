/**
 * "Set order…" on a Codex entry (#101): one number box, empty = no number.
 * What the number does to the lists is `orderEntries` (codex-list.ts).
 */

import { App, Notice, Setting } from "obsidian";
import { t } from "../i18n";
import { FormModal } from "../lib/form-modal";
import { CodexEntity } from "./types";

export class CodexOrderModal extends FormModal {
  private input: HTMLInputElement | null = null;

  constructor(
    app: App,
    private entity: CodexEntity,
    /** Save the number (null = remove it); false keeps the dialog open. */
    private onSave: (order: number | null) => Promise<boolean>
  ) {
    super(app);
  }

  protected renderForm(contentEl: HTMLElement): void {
    contentEl.createEl("h3", { text: t("codex.order.title", { name: this.entity.name }) });
    new Setting(contentEl)
      .setName(t("codex.order.number"))
      .setDesc(t("codex.order.desc"))
      .then((s) => {
        this.input = s.controlEl.createEl("input", { type: "number", attr: { step: "any" } });
        this.input.value = this.entity.order === undefined ? "" : String(this.entity.order);
      });
  }

  protected submit(): boolean | Promise<boolean> {
    const input = this.input;
    if (!input) return false;
    // A number box reports half-typed input ("1e", "-") as "": never take that for "clear".
    const raw = input.value.trim();
    const order = raw === "" ? null : Number(raw);
    if (input.validity.badInput || (order !== null && !Number.isFinite(order))) {
      new Notice(t("codex.order.notNumber"));
      return false;
    }
    if (order === (this.entity.order ?? null)) return true;
    return this.onSave(order);
  }
}
