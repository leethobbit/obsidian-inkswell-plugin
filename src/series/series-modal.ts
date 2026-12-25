/**
 * The one series dialog. `renderSeriesFields` is the shared field group — pick
 * an existing series from a dropdown (so a typo can't fork a series), or
 * "New series…" with a name box, plus the book number, which defaults to the
 * next free slot. `SeriesModal` wraps it for one existing book; the New project
 * dialog embeds the same fields (src/projects/new-project-modal.ts).
 *
 * Membership is STORY-level (it describes the book), so the modal always reads
 * and writes the base draft, whichever draft the caller hands it — a series tag
 * written to a copy vanishes the moment the story unfocuses, and breaks series
 * codex scoping from the base draft's vantage.
 */

import { App, Notice, Setting, TFile } from "obsidian";
import { t, tp } from "../i18n";
import { FormModal } from "../lib/form-modal";
import { tryFileOp } from "../lib/notify";
import { writeSeries } from "../projects/index-writer";
import { baseDraftFor, representativeDrafts } from "../projects/stories";
import { Project, SeriesInfo } from "../projects/types";
import { Series, groupIntoSeries, projectSeries } from "./series";
import { nextBookOrder } from "./series-ops";

export interface SeriesFieldsContext {
  /** Existing series (one representative draft per book), for the picker + the next-number default. */
  series: Series[];
  /** The book's current membership when editing — preselected, and its number is kept. */
  current?: SeriesInfo | null;
  /** Preselection for a brand-new book (e.g. "New book in this series"). */
  preset?: SeriesInfo | null;
}

export interface SeriesFieldsHandle {
  /** The chosen membership: `null` = no series; `false` = invalid (a Notice was shown). */
  read(): SeriesInfo | null | false;
  /** The choice so far, for carrying it elsewhere: an unnamed new series is `null`, and nothing is said. */
  peek(): SeriesInfo | null;
}

const NEW = "__new__";

/** The existing series for the current Home selection, for a picker. */
export function seriesForPicker(projects: Project[], activePath: string | null): Series[] {
  return groupIntoSeries(representativeDrafts(projects, activePath)).series;
}

export function renderSeriesFields(
  container: HTMLElement,
  ctx: SeriesFieldsContext
): SeriesFieldsHandle {
  const initial = ctx.current ?? ctx.preset ?? null;
  // Case-insensitive: a phone keyboard's autocapitalization must not fork
  // "the lattice cycle" off from "The Lattice Cycle" (#44's "book 1 / dropped").
  const fold = (s: string) => s.trim().toLowerCase();
  const indexOf = (name: string) => ctx.series.findIndex((s) => fold(s.name) === fold(name));
  let selected = "";
  if (initial) {
    const i = indexOf(initial.name);
    selected = i >= 0 ? String(i) : NEW;
  }
  let orderTouched = false;

  new Setting(container)
    .setName(t("series.field.name"))
    .setDesc(t("series.field.desc"))
    .addDropdown((d) => {
      d.addOption("", t("common.none"));
      ctx.series.forEach((s, i) => {
        d.addOption(String(i), tp("series.field.option", s.books.length, { name: s.name }));
      });
      d.addOption(NEW, t("series.field.new"));
      d.setValue(selected);
      d.onChange((v) => {
        selected = v;
        orderTouched = false;
        sync();
      });
    });

  let nameInput!: HTMLInputElement;
  const nameRow = new Setting(container).setName(t("series.field.newName")).addText((text) => {
    text.setPlaceholder(t("series.field.newNamePlaceholder"));
    if (initial && selected === NEW) text.setValue(initial.name);
    nameInput = text.inputEl;
  });

  let orderInput!: HTMLInputElement;
  const orderRow = new Setting(container)
    .setName(t("series.field.bookNumber"))
    .setDesc(t("series.field.bookNumberDesc"))
    .addText((text) => {
      orderInput = text.inputEl;
      orderInput.type = "number";
      orderInput.min = "0";
      orderInput.step = "any";
      orderInput.placeholder = t("series.field.bookNumberPlaceholder");
      orderInput.addClass("inkswell-series__ordernum");
      orderInput.oninput = () => (orderTouched = true);
    });

  /** The number this selection should default to. */
  const defaultOrder = (): number | undefined => {
    if (selected === "") return undefined;
    if (selected === NEW) return initial && indexOf(initial.name) < 0 ? initial.order : 1;
    const s = ctx.series[Number(selected)];
    if (ctx.current && ctx.current.name === s.name) return ctx.current.order;
    return nextBookOrder(s.books);
  };

  const sync = () => {
    nameRow.settingEl.toggle(selected === NEW);
    orderRow.settingEl.toggle(selected !== "");
    const o = defaultOrder();
    orderInput.value = o != null ? String(o) : "";
  };
  sync();

  const value = (): SeriesInfo | null | "no-name" => {
    if (selected === "") return null;
    let name: string;
    let books: readonly Project[] | null = null;
    if (selected === NEW) {
      name = nameInput.value.trim();
      if (!name) return "no-name";
      // Typing an existing series' name under "New series…" (any casing)
      // simply joins it, adopting the existing spelling.
      const i = indexOf(name);
      if (i >= 0) {
        books = ctx.series[i].books;
        name = ctx.series[i].name;
      }
    } else {
      name = ctx.series[Number(selected)].name;
    }
    const raw = orderInput.value.trim();
    const n = Number(raw);
    let order = raw && Number.isFinite(n) && n >= 0 ? n : undefined;
    if (books && !orderTouched) order = nextBookOrder(books);
    return { name, order };
  };

  return {
    read() {
      const v = value();
      if (v !== "no-name") return v;
      new Notice(t("series.field.nameRequired"));
      nameInput.focus();
      return false;
    },
    peek() {
      const v = value();
      return v === "no-name" ? null : v;
    },
  };
}

/** Edit one book's series membership (add / change / remove) on the house scaffold. */
export class SeriesModal extends FormModal {
  private fields!: SeriesFieldsHandle;
  private readonly base: Project;
  private readonly series: Series[];

  constructor(app: App, projects: Project[], project: Project, activePath: string | null) {
    super(app);
    this.base = baseDraftFor(projects, project);
    this.series = seriesForPicker(projects, activePath);
  }

  protected renderForm(contentEl: HTMLElement): void {
    contentEl.createEl("h3", { text: t("series.modal.heading") });
    contentEl.createEl("p", { cls: "inkswell-stats__muted", text: this.base.draft.title });
    this.fields = renderSeriesFields(contentEl, {
      series: this.series,
      current: projectSeries(this.base),
    });
  }

  protected async submit(): Promise<boolean | void> {
    const info = this.fields.read();
    if (info === false) return false;
    const f = this.app.vault.getAbstractFileByPath(this.base.vaultPath);
    if (!(f instanceof TFile)) return;
    await tryFileOp(() => writeSeries(this.app, f, info), t("series.modal.failed"));
  }
}
