/**
 * Import a book (plan §8.2): pick a .docx/.md/.txt file → preview
 * (split rules, outline with fixes, book fields, what isn't prose) → Create
 * book with progress and Cancel → the result.
 *
 * Thin DOM over pure modules: `import-source` (reading + errors),
 * `import-state` (rules, edits, undo), `import-outline` (rows + menu fixes),
 * `import-report` (the report lines), `import-run` (the create-only run).
 *
 * Data safety (plan §7): nothing is written before Create book. The preview
 * only reads (`preflightImport`); the run is `runImport`'s, which writes a NEW
 * book create-only and trashes exactly what it made on Cancel or failure.
 * Closing the dialog while it runs cancels the run (the dialog stays to show
 * the cleanup).
 *
 * On a phone the same steps are one column: the rules and the book's fields
 * fold away under their headings (the detected rule is on the heading), the
 * outline is last, and the footer sticks to the bottom.
 */
import { App, Menu, Modal, Notice, Setting, TFile, setIcon } from "obsidian";
import { formatNumber, t, tp } from "../i18n";
import { markerSet } from "../lib/placeholders";
import { isPhone } from "../lib/platform";
import type { SeriesInfo } from "../projects/types";
import { openScene } from "../scenes/scene-actions";
import { type SceneStatus, sceneStatuses, statusLabel } from "../scenes/scene-meta";
import type { StoryForm } from "../serial/form";
import type { Series } from "../series/series";
import { type SeriesFieldsHandle, renderSeriesFields } from "../series/series-modal";
import type { FolderSettings } from "../settings/folders";
import type { ListOverrideSettings } from "../settings/overridable-lists";
import { hasPlatformInflate, platformInflate } from "./inflate";
import { type ImportBook, type ImportResult, type PreflightResult, preflightImport } from "./import-io";
import { FLAG_LABELS, PLAN_FLAG_WARNINGS, type OutlineRow, type RowAction, outlineRows, planSummary, sceneRows } from "./import-outline";
import { type ReportLine, finalReport, hasTrackedChanges, previewReport, refusalLine } from "./import-report";
import { runBookImport } from "./import-run";
import { IMPORT_ACCEPT, SOURCE_PROBLEM_KEYS, readSource, sourceKindOf, titleFromFileName, tooLarge } from "./import-source";
import {
  type PreviewState,
  actRuleChoices,
  actRuleValue,
  changeForm,
  changeRules,
  chapterRuleChoices,
  chapterRuleValue,
  edit,
  editCount,
  initialState,
  planFor,
  resetEdits,
  undo,
} from "./import-state";
import { IMPORT_NOTES_NAME } from "./plan-paths";
import { detectRules } from "./split";
import type { ImportNotesParts } from "./to-markdown";
import type { ImportPlan, ReadResult } from "./types";

/** A file to read: the picker's `File`, or one in the vault. Only read, never written (D1). */
export interface SourceFile {
  name: string;
  size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

/** Book fields filled in before the import opened. */
export interface ImportPreset {
  title?: string;
  baseFolder?: string;
  sceneFolder?: string;
  form?: StoryForm;
  series?: SeriesInfo | null;
}

export interface ImportModalOptions {
  /** Folder defaults, scene template, hidden statuses, to-do markers. */
  settings: FolderSettings & ListOverrideSettings;
  /** Existing series, for the series picker. */
  series: Series[];
  /** `ProjectStore.holdRefresh` (the run holds the store while it writes). */
  holdRefresh: () => () => void;
  /** The book exists: show it (Home on the new book). */
  onCreated: (indexPath: string) => void;
  /** Open a note (Import notes); default: in a new tab, or its open one. */
  openNote?: (path: string) => void;
  /** Read this file straight away instead of asking for one. */
  source?: SourceFile;
  preset?: ImportPreset;
}

type Step = "pick" | "preview" | "running" | "done";

interface Source {
  name: string;
  read: ReadResult;
}

interface PreviewEls {
  summary: HTMLElement;
  rules: HTMLElement;
  report: HTMLElement;
  outline: HTMLElement;
  footline: HTMLElement;
  cta: HTMLButtonElement;
}

/** New project's default scene folder (vault text, never localized). */
const DEFAULT_SCENE_FOLDER = "Draft 1"; // i18n-ignore: vault text (default folder name)
/** Rule changes and outline fixes re-split after this pause (coalesces quick toggles). */
const REFRESH_MS = 60;
/** Book fields are checked against the vault after typing pauses this long. */
const PREFLIGHT_MS = 250;
/** Outline rows are built this many at a time, yielding between batches. */
const ROW_BATCH = 200;
/** Marks the controls whose focus survives a re-render. */
const FOCUS_KEY = "data-import-focus";
const FIELD_CLASS = "inkswell-import__field";

/** A report line in the current language. */
function lineText(l: ReportLine): string {
  if ("plural" in l) return tp(l.plural, l.count, l.vars);
  return t(l.key, l.vars);
}

/** "213,450 words · 42 chapters · 118 scenes" (chapters left out when there are none). */
function countsText(words: number, chapters: number, scenes: number): string {
  const parts = [tp("common.words", words)];
  if (chapters > 0) parts.push(tp("common.chapters", chapters));
  parts.push(tp("common.scenes", scenes));
  return parts.join(" · ");
}

export class ImportModal extends Modal {
  private step: Step = "pick";
  private source: Source | null = null;
  private state: PreviewState = initialState({
    chapters: { by: "none" },
    acts: { by: "none" },
    splitScenes: true,
    blankLineBreaks: false,
    comments: "notes",
  });
  private plan: ImportPlan | null = null;

  // Book fields: kept across re-renders and a return from a cancelled run.
  private title = "";
  private baseFolder: string;
  private sceneFolder: string;
  private form: StoryForm;
  private status: SceneStatus | undefined;
  private series: SeriesInfo | null;
  private seriesFields: SeriesFieldsHandle | null = null;

  private els: PreviewEls | null = null;
  /** Chapters whose scenes are shown, by start paragraph. */
  private expanded = new Set<number>();
  /** Phone: which folded sections the writer opened (kept across re-renders). */
  private unfolded = new Set<string>();
  private outlineGen = 0;
  private refreshTimer: number | null = null;
  private preflightTimer: number | null = null;
  private preflightGen = 0;
  private preflight: PreflightResult | null = null;
  /** Why the last Create was refused (cleared by the next check). */
  private problem: ReportLine | null = null;
  /** Cancels the inline rename in progress. */
  private renaming: (() => void) | null = null;
  private abort: AbortController | null = null;
  private creating = false;
  private fileInput: HTMLInputElement | null = null;
  private readGen = 0;
  private closed = false;
  private progress: { fill: HTMLElement; text: HTMLElement; bar: HTMLElement; cancel: HTMLButtonElement } | null = null;

  constructor(
    app: App,
    private opts: ImportModalOptions
  ) {
    super(app);
    const preset = opts.preset ?? {};
    this.baseFolder = preset.baseFolder ?? opts.settings.baseFolder;
    this.sceneFolder = preset.sceneFolder ?? DEFAULT_SCENE_FOLDER;
    this.form = preset.form ?? "novel";
    this.series = preset.series ?? null;
    const statuses = sceneStatuses(opts.settings.listOverrides["scene.status"]).filter((s) => !s.hidden);
    // Decision 4: draft by default (the run never writes a hidden status).
    this.status = statuses.find((s) => s.id === "draft")?.id ?? statuses[0]?.id;
  }

  onOpen(): void {
    this.modalEl.addClass("inkswell-import");
    this.modalEl.toggleClass("is-phone-layout", isPhone());
    // House dialog rule: Enter in a single-line book field creates the book
    // (rename fields and menus handle their own Enter).
    this.scope.register([], "Enter", (evt) => {
      const target = evt.targetNode;
      if (!target?.instanceOf(HTMLInputElement) || target.type === "checkbox") return;
      if (!target.hasClass(FIELD_CLASS) && !target.closest(".inkswell-import__book")) return;
      evt.preventDefault();
      void this.create();
      return false;
    });
    if (this.opts.source) void this.readFile(this.opts.source);
    else this.renderPick();
  }

  /**
   * Escape, the close button and the backdrop: end an inline rename first;
   * while the book is being written, cancel the run instead of leaving it
   * running unseen (the dialog then shows what was cleaned up).
   */
  close(): void {
    if (this.renaming) {
      this.renaming();
      return;
    }
    if (this.step === "running") {
      this.cancelRun();
      return;
    }
    super.close();
  }

  onClose(): void {
    this.closed = true;
    if (openDialog === this) openDialog = null;
    this.clearTimers();
    this.fileInput?.remove();
    this.fileInput = null;
    this.contentEl.empty();
  }

  private clearTimers(): void {
    if (this.refreshTimer !== null) window.clearTimeout(this.refreshTimer);
    if (this.preflightTimer !== null) window.clearTimeout(this.preflightTimer);
    this.refreshTimer = null;
    this.preflightTimer = null;
    this.outlineGen++;
  }

  private openNote(path: string): void {
    if (this.opts.openNote) return this.opts.openNote(path);
    const file = this.app.vault.getAbstractFileByPath(path);
    if (file instanceof TFile) openScene(this.app, file);
  }

  // -------------------------------------------------------------------------
  // Step 1: pick and read a file

  private renderPick(error?: string, busy?: string): void {
    this.step = "pick";
    this.els = null;
    const el = this.contentEl;
    el.empty();
    el.createEl("h3", { text: t("import.title") });
    el.createEl("p", { text: t("import.pick.intro") });
    el.createEl("p", {
      cls: "inkswell-import__muted",
      text: t(isPhone() ? "import.pick.googleDocsPhone" : "import.pick.googleDocs"),
    });
    el.createEl("p", { cls: "inkswell-import__muted", text: t("import.pick.newBook") });
    const status = el.createDiv({ cls: "inkswell-import__status", attr: { role: "status", "aria-live": "polite" } });
    if (busy) status.setText(busy);
    if (error) {
      status.addClass("is-error");
      status.setText(error);
    }
    const footer = el.createDiv({ cls: "inkswell-import__footer" });
    footer.createEl("button", { text: t("common.cancel") }).addEventListener("click", () => this.close());
    const choose = footer.createEl("button", { cls: "mod-cta", text: t("import.pick.choose") });
    choose.disabled = !!busy;
    choose.addEventListener("click", () => this.pickFile());
    window.setTimeout(() => choose.focus(), 0);
  }

  /** The system file picker. The input is attached to the document: iOS ignores clicks on a detached one (plan §8.1). */
  private pickFile(): void {
    this.fileInput?.remove();
    const input = this.modalEl.doc.body.createEl("input", {
      type: "file",
      cls: "inkswell-import__file",
      attr: { accept: IMPORT_ACCEPT },
    });
    this.fileInput = input;
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      input.remove();
      if (this.fileInput === input) this.fileInput = null;
      if (file) void this.readFile(file);
    });
    input.click();
  }

  /** A read problem: in the pick step it replaces the status; over a preview it's a notice and the preview stays. */
  private readProblem(message: string): void {
    if (this.step === "preview") {
      new Notice(message);
      this.renderSummary();
    } else {
      this.renderPick(message);
    }
  }

  private async readFile(file: SourceFile): Promise<void> {
    const gen = ++this.readGen;
    const kind = sourceKindOf(file.name);
    // Pickers don't always honour `accept`, and a huge file is refused before it's loaded (D11).
    if (kind !== "docx" && kind !== "md") return this.readProblem(t(SOURCE_PROBLEM_KEYS[kind]));
    if (tooLarge(file.size)) return this.readProblem(t(SOURCE_PROBLEM_KEYS["too-large"]));
    const reading = t("import.pick.reading", { name: file.name });
    if (this.step === "preview" && this.els) this.els.summary.setText(reading);
    else this.renderPick(undefined, reading);
    // Let the status paint before the (synchronous) parse.
    await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await file.arrayBuffer());
    } catch {
      if (gen === this.readGen && !this.closed) this.readProblem(t("import.error.readFailed", { name: file.name }));
      return;
    }
    const res = await readSource(file.name, bytes, { inflate: platformInflate, canInflate: hasPlatformInflate() });
    if (gen !== this.readGen || this.closed || this.step === "running") return;
    if (!res.ok) return this.readProblem(t(SOURCE_PROBLEM_KEYS[res.problem]));
    this.startPreview(file.name, res.read);
  }

  private startPreview(name: string, read: ReadResult): void {
    this.source = { name, read };
    if (this.seriesFields) this.series = this.seriesFields.peek(); // another file: keep the book's fields
    this.state = initialState(detectRules(read, this.form));
    this.expanded.clear();
    this.plan = planFor(read, this.state);
    // A title the writer typed before coming here (New project) wins.
    this.title = this.opts.preset?.title?.trim() || (this.plan.suggestedTitle ?? titleFromFileName(name));
    this.problem = null;
    this.preflight = null;
    this.renderPreview();
  }

  // -------------------------------------------------------------------------
  // Step 2: the preview

  private renderPreview(): void {
    const source = this.source;
    if (!source || !this.plan) return;
    this.step = "preview";
    this.clearTimers();
    const el = this.contentEl;
    el.empty();
    el.createEl("h3", { text: t("import.title") });

    const head = el.createDiv({ cls: "inkswell-import__source" });
    head.createSpan({ cls: "inkswell-import__filename", text: source.name });
    const summary = head.createSpan({ cls: "inkswell-import__muted" });
    const another = head.createEl("button", { cls: "inkswell-import__link", text: t("import.pick.another") });
    another.addEventListener("click", () => this.pickFile());

    let titleInput: HTMLInputElement | null = null;
    new Setting(el)
      .setName(t("project.new.title"))
      .addText((text) => {
        text.setValue(this.title).onChange((v) => {
          this.title = v;
          this.schedulePreflight();
        });
        text.inputEl.addClass(FIELD_CLASS);
        titleInput = text.inputEl;
      })
      .settingEl.addClass("inkswell-import__titlefield");

    const cols = el.createDiv({ cls: "inkswell-import__columns" });
    const side = cols.createDiv({ cls: "inkswell-import__side" });
    const rules = this.section(side, "rules", t("import.rules.heading"));
    const book = this.section(side, "book", t("import.book.heading"));
    book.addClass("inkswell-import__book");
    const report = side.createDiv({ cls: "inkswell-import__section" });
    const outline = cols.createDiv({ cls: "inkswell-import__outline" });

    const footer = el.createDiv({ cls: "inkswell-import__footer" });
    const footline = footer.createDiv({ cls: "inkswell-import__footline", attr: { role: "status", "aria-live": "polite" } });
    footer.createEl("button", { text: t("common.cancel") }).addEventListener("click", () => this.close());
    const cta = footer.createEl("button", { cls: "mod-cta" });
    cta.addEventListener("click", () => void this.create());

    this.els = { summary, rules, report, outline, footline, cta };
    this.renderBook(book);
    this.refreshViews();
    this.schedulePreflight(0);
    // On a phone, focusing the title would cover the preview with the keyboard.
    if (isPhone()) return;
    window.setTimeout(() => {
      const input = titleInput;
      if (!input || this.step !== "preview") return;
      input.focus();
      input.select();
    }, 0);
  }

  /**
   * A settings section: its heading above it, or on a phone a heading that
   * folds it away (closed until opened). Returns the element to fill.
   */
  private section(parent: HTMLElement, id: string, heading: string): HTMLElement {
    if (!isPhone()) {
      const plain = parent.createDiv({ cls: "inkswell-import__section" });
      plain.createEl("h4", { text: heading });
      return plain.createDiv();
    }
    const fold = parent.createEl("details", { cls: "inkswell-import__section inkswell-import__fold" });
    fold.open = this.unfolded.has(id);
    fold.addEventListener("toggle", () => {
      if (fold.open) this.unfolded.add(id);
      else this.unfolded.delete(id);
    });
    const summary = fold.createEl("summary");
    summary.createSpan({ cls: "inkswell-import__foldtitle", text: heading });
    summary.createSpan({ cls: "inkswell-import__muted inkswell-import__foldnote", attr: { "data-fold": id } });
    return fold.createDiv();
  }

  /** What a folded section holds, on its heading (phones). */
  private foldNote(id: string, text: string): void {
    this.contentEl.querySelector(`[data-fold="${id}"]`)?.setText(text);
  }

  /** Apply a new state; the re-split follows after a short pause. */
  private update(next: PreviewState): void {
    if (next === this.state) return;
    this.state = next;
    if (this.refreshTimer !== null) window.clearTimeout(this.refreshTimer);
    this.updateCta();
    this.refreshTimer = window.setTimeout(() => {
      this.refreshTimer = null;
      this.recompute();
    }, REFRESH_MS);
  }

  private recompute(): void {
    if (!this.source || this.step !== "preview") return;
    this.plan = planFor(this.source.read, this.state);
    this.refreshViews();
    this.schedulePreflight();
  }

  private refreshViews(): void {
    this.renderSummary();
    this.renderRules();
    this.renderOutline();
    this.renderReport();
    this.updateCta();
  }

  private renderSummary(): void {
    if (!this.els || !this.plan) return;
    const s = planSummary(this.plan);
    this.els.summary.setText(countsText(s.words, s.chapters, s.scenes));
  }

  /** The key of the focused control inside `container`, to focus its rebuilt twin. */
  private focusedKey(container: HTMLElement): string | null {
    const active = container.doc.activeElement;
    if (!active || !container.contains(active)) return null;
    return active.getAttribute(FOCUS_KEY);
  }

  private restoreFocus(container: HTMLElement, key: string | null): void {
    if (!key) return;
    const target = Array.from(container.querySelectorAll<HTMLElement>(`[${FOCUS_KEY}]`)).find(
      (e) => e.getAttribute(FOCUS_KEY) === key
    );
    target?.focus();
  }

  private renderRules(): void {
    if (!this.els || !this.plan || !this.source) return;
    const el = this.els.rules;
    const focus = this.focusedKey(el);
    el.empty();
    const d = this.plan.detected;
    const r = this.state.rules;

    const chapters = chapterRuleChoices(d, r.chapters);
    const current = chapters.find((c) => c.value === chapterRuleValue(r.chapters));
    if (current) this.foldNote("rules", t(current.label, current.vars && this.numbers(current.vars)));
    new Setting(el).setName(t("import.rules.chapters")).addDropdown((dd) => {
      for (const c of chapters) dd.addOption(c.value, t(c.label, c.vars && this.numbers(c.vars)));
      dd.setValue(chapterRuleValue(r.chapters));
      dd.selectEl.setAttribute(FOCUS_KEY, "chapters");
      dd.onChange((v) => {
        const choice = chapters.find((c) => c.value === v);
        if (choice) this.update(changeRules(this.state, { chapters: choice.rule }));
      });
    });

    const acts = actRuleChoices(d, r.chapters, r.acts);
    new Setting(el).setName(t("import.rules.acts")).addDropdown((dd) => {
      for (const c of acts) dd.addOption(c.value, t(c.label, c.vars && this.numbers(c.vars)));
      dd.setValue(actRuleValue(r.acts));
      dd.selectEl.setAttribute(FOCUS_KEY, "acts");
      dd.onChange((v) => {
        const choice = acts.find((c) => c.value === v);
        if (choice) this.update(changeRules(this.state, { acts: choice.rule }));
      });
    });

    new Setting(el)
      .setName(t("import.rules.scenes"))
      .setDesc(t("import.rules.scenesDesc", { count: formatNumber(d.sceneBreaks) }))
      .addToggle((tg) => {
        tg.setValue(r.splitScenes).onChange((v) => this.update(changeRules(this.state, { splitScenes: v })));
        tg.toggleEl.setAttribute(FOCUS_KEY, "scenes");
      });

    if (d.blankGaps > 0) {
      new Setting(el)
        .setName(t("import.rules.blank"))
        .setDesc(t("import.rules.blankDesc", { count: formatNumber(d.blankGaps) }))
        .addToggle((tg) => {
          tg.setValue(r.blankLineBreaks)
            .setDisabled(!r.splitScenes)
            .onChange((v) => this.update(changeRules(this.state, { blankLineBreaks: v })));
          tg.toggleEl.setAttribute(FOCUS_KEY, "blank");
        });
    }

    const comments = this.source.read.comments.size;
    if (comments > 0) {
      new Setting(el)
        .setName(t("import.rules.comments"))
        .setDesc(t("import.rules.commentsDesc", { count: formatNumber(comments) }))
        .addDropdown((dd) => {
          dd.addOption("notes", t("import.rules.comments.notes"))
            .addOption("omit", t("import.rules.comments.omit"))
            .setValue(r.comments)
            .onChange((v) => this.update(changeRules(this.state, { comments: v === "omit" ? "omit" : "notes" })));
          dd.selectEl.setAttribute(FOCUS_KEY, "comments");
        });
    }

    if (editCount(this.state.edits) > 0) {
      el.createEl("p", { cls: "inkswell-import__hint", text: t("import.rules.resets") });
    }
    this.restoreFocus(el, focus);
  }

  private numbers(vars: Record<string, number>): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(vars)) out[k] = formatNumber(v);
    return out;
  }

  private renderBook(el: HTMLElement): void {
    new Setting(el)
      .setName(t("project.new.baseFolder"))
      .setDesc(t("project.new.baseFolderDesc"))
      .addText((text) => {
        text
          .setPlaceholder(t("project.new.baseFolderPlaceholder"))
          .setValue(this.baseFolder)
          .onChange((v) => {
            this.baseFolder = v;
            this.schedulePreflight();
          });
        text.inputEl.addClass(FIELD_CLASS);
      });
    new Setting(el)
      .setName(t("project.new.sceneFolder"))
      .setDesc(t("project.new.sceneFolderDesc"))
      .addText((text) => {
        text.setValue(this.sceneFolder).onChange((v) => {
          this.sceneFolder = v;
          this.schedulePreflight();
        });
        text.inputEl.addClass(FIELD_CLASS);
      });
    new Setting(el)
      .setName(t("serial.form.label"))
      .setDesc(t("serial.form.desc"))
      .addDropdown((dd) =>
        dd
          .addOption("novel", t("serial.form.novel"))
          .addOption("serial", t("serial.form.serial"))
          .setValue(this.form)
          .onChange((v) => {
            this.form = v === "serial" ? "serial" : "novel";
            // Decision 2: novels split into scenes, serials one note per chapter.
            this.update(changeForm(this.state, this.form));
          })
      );
    this.seriesFields = renderSeriesFields(el, { series: this.opts.series, current: this.series });

    const statuses = sceneStatuses(this.opts.settings.listOverrides["scene.status"]).filter((s) => !s.hidden);
    if (statuses.length > 0) {
      new Setting(el)
        .setName(t("import.book.status"))
        .setDesc(t("import.book.statusDesc"))
        .addDropdown((dd) => {
          for (const s of statuses) dd.addOption(s.id, statusLabel(s.id, this.opts.settings.listOverrides["scene.status"]));
          if (this.status) dd.setValue(this.status);
          dd.onChange((v) => {
            this.status = statuses.find((s) => s.id === v)?.id;
          });
        });
    }
  }

  private renderReport(): void {
    if (!this.els || !this.plan || !this.source) return;
    const el = this.els.report;
    el.empty();
    el.createEl("h4", { text: t("import.report.heading") });
    const read = this.source.read;
    if (hasTrackedChanges(read)) el.createDiv({ cls: "inkswell-import__warn", text: t("import.report.tracked") });
    const lines = previewReport(read, this.plan, markerSet(this.opts.settings.listOverrides.markers));
    if (lines.length === 0) {
      el.createEl("p", { cls: "inkswell-import__muted", text: t("import.report.none") });
      return;
    }
    this.renderLines(el, lines);
  }

  private renderLines(el: HTMLElement, lines: ReportLine[]): void {
    const list = el.createEl("ul", { cls: "inkswell-import__report" });
    for (const l of lines) list.createEl("li", { cls: l.tone === "warn" ? "is-warn" : "", text: lineText(l) });
  }

  // --- The outline ---------------------------------------------------------

  private renderOutline(): void {
    if (!this.els || !this.plan) return;
    const plan = this.plan;
    const el = this.els.outline;
    const focus = this.focusedKey(el);
    // A fix re-renders the outline: keep the writer's place in a long one.
    const scroller = this.scrollerOf(el);
    const scroll = scroller.scrollTop;
    const gen = ++this.outlineGen;
    this.renaming?.();
    el.empty();

    const head = el.createDiv({ cls: "inkswell-import__outlinehead" });
    head.createEl("h4", { text: t("import.outline.heading") });
    const tools = head.createDiv({ cls: "inkswell-import__toolbar" });
    const changes = editCount(this.state.edits);
    if (changes > 0) tools.createSpan({ cls: "inkswell-import__muted", text: tp("import.outline.changes", changes) });
    const undoBtn = tools.createEl("button", { text: t("import.outline.undo"), attr: { [FOCUS_KEY]: "undo" } });
    undoBtn.disabled = this.state.history.length === 0;
    undoBtn.addEventListener("click", () => this.update(undo(this.state)));
    if (changes > 0) {
      const reset = tools.createEl("button", { text: t("import.outline.resetAll"), attr: { [FOCUS_KEY]: "reset" } });
      reset.addEventListener("click", () => this.update(resetEdits(this.state)));
    }
    el.createEl("p", { cls: "inkswell-import__hint", text: t("import.outline.hint") });
    for (const flag of plan.flags) {
      const key = PLAN_FLAG_WARNINGS[flag];
      if (key) el.createDiv({ cls: "inkswell-import__warn", text: t(key) });
    }

    const rows = outlineRows(plan, this.state.edits);
    if (rows.length === 0) {
      el.createEl("p", { cls: "inkswell-import__muted", text: t("import.outline.empty") });
      return;
    }
    const list = el.createDiv({ cls: "inkswell-import__list", attr: { role: "list" } });
    // Built in batches: a 1,500-chapter outline never blocks the dialog, and
    // rows off screen skip layout (`content-visibility`, styles.css). The rows
    // down to the old scroll position are built at once, so the view doesn't
    // jump to the top and back.
    let next = 0;
    const build = (): void => {
      const end = Math.min(rows.length, next + ROW_BATCH);
      for (; next < end; next++) this.renderRow(list, rows[next]);
    };
    do {
      build();
    } while (scroll > 0 && next < rows.length && scroller.scrollHeight < scroll + scroller.clientHeight);
    if (scroll > 0) scroller.scrollTop = scroll;
    const batch = (): void => {
      if (gen !== this.outlineGen || this.closed) return;
      build();
      if (next < rows.length) window.setTimeout(batch, 0);
      else this.restoreFocus(el, focus);
    };
    if (next < rows.length) window.setTimeout(batch, 0);
    else this.restoreFocus(el, focus);
  }

  /** What scrolls the outline: its own column, or in one column the dialog. */
  private scrollerOf(outline: HTMLElement): HTMLElement {
    let el: HTMLElement | null = outline;
    while (el && el !== this.containerEl) {
      if (/auto|scroll/.test(el.win.getComputedStyle(el).overflowY)) return el;
      el = el.parentElement;
    }
    return outline;
  }

  private renderRow(list: HTMLElement, row: OutlineRow): void {
    const item = list.createDiv({ cls: "inkswell-import__row", attr: { role: "listitem" } });
    const lead = item.createDiv({ cls: "inkswell-import__lead" });
    const main = item.createDiv({ cls: "inkswell-import__main" });
    const titleLine = main.createDiv({ cls: "inkswell-import__titleline" });
    const meta = main.createDiv({ cls: "inkswell-import__meta" });

    switch (row.kind) {
      case "segment": {
        const seg = row.segment;
        item.addClass("is-segment");
        if (seg.action === "skip") item.addClass("is-skipped");
        titleLine.createSpan({ cls: "inkswell-import__kind", text: t(row.label) });
        const title = titleLine.createSpan({ cls: "inkswell-import__title", text: seg.title });
        meta.setText(
          `${tp("common.words", seg.words)} · ${seg.action === "skip" ? t("import.outline.skipped") : t("import.outline.kept")}`
        );
        this.menuButton(item, row.actions, title, `seg:${seg.start}`);
        break;
      }
      case "act": {
        item.addClass("is-act");
        titleLine.createSpan({ cls: "inkswell-import__kind", text: t("import.outline.part") });
        const title = titleLine.createSpan({ cls: "inkswell-import__title", text: row.act.title });
        this.menuButton(item, row.actions, title, `act:${row.act.start}`);
        break;
      }
      case "chapter": {
        const c = row.chapter;
        item.addClass("is-chapter");
        const many = c.scenes.length > 1;
        const open = many && this.expanded.has(c.start);
        let box: HTMLElement | null = null;
        if (many) {
          const twisty = lead.createEl("button", {
            cls: "clickable-icon inkswell-import__twisty",
            attr: { [FOCUS_KEY]: `open:${c.start}` },
          });
          const show = (on: boolean): void => {
            twisty.setAttribute("aria-expanded", String(on));
            twisty.setAttribute("aria-label", on ? t("import.outline.collapse") : t("import.outline.expand"));
            setIcon(twisty, on ? "chevron-down" : "chevron-right");
          };
          show(open);
          // In place: opening one chapter of a long outline rebuilds nothing else.
          twisty.addEventListener("click", () => {
            const on = !this.expanded.has(c.start);
            if (on) this.expanded.add(c.start);
            else this.expanded.delete(c.start);
            show(on);
            box?.remove();
            box = on ? this.renderScenes(list, row.index) : null;
            if (box) item.after(box);
          });
        }
        const title = titleLine.createSpan({
          cls: "inkswell-import__title",
          text: row.untitled ? t("import.outline.noChapter") : c.title,
        });
        if (row.untitled) title.addClass("is-placeholder");
        this.flags(titleLine, c.flags);
        meta.setText(`${tp("common.words", c.words)} · ${tp("common.scenes", c.scenes.length)}`);
        const first = c.scenes[0]?.firstLine;
        if (first) main.createDiv({ cls: "inkswell-import__first", text: first });
        this.menuButton(item, row.actions, title, `ch:${c.start}`);
        if (open) box = this.renderScenes(list, row.index);
        break;
      }
    }
  }

  /** A chapter's scene rows, appended to `list` (the caller moves the box under its chapter). */
  private renderScenes(list: HTMLElement, chapterIndex: number): HTMLElement | null {
    if (!this.plan) return null;
    const box = list.createDiv({ cls: "inkswell-import__scenes", attr: { role: "list" } });
    for (const { scene, actions } of sceneRows(this.plan, chapterIndex, this.state.edits)) {
      const item = box.createDiv({ cls: "inkswell-import__row is-scene", attr: { role: "listitem" } });
      item.createDiv({ cls: "inkswell-import__lead" });
      const main = item.createDiv({ cls: "inkswell-import__main" });
      const titleLine = main.createDiv({ cls: "inkswell-import__titleline" });
      const title = titleLine.createSpan({ cls: "inkswell-import__title", text: scene.title });
      this.flags(titleLine, scene.flags);
      main.createDiv({ cls: "inkswell-import__meta", text: tp("common.words", scene.words) });
      if (scene.firstLine) main.createDiv({ cls: "inkswell-import__first", text: scene.firstLine });
      this.menuButton(item, actions, title, `sc:${scene.start}`);
    }
    return box;
  }

  private flags(el: HTMLElement, flags: readonly (keyof typeof FLAG_LABELS)[]): void {
    for (const f of flags) el.createSpan({ cls: "inkswell-import__flag", text: t(FLAG_LABELS[f]) });
  }

  private menuButton(item: HTMLElement, actions: RowAction[], title: HTMLElement, key: string): void {
    if (actions.length === 0) return;
    const btn = item.createEl("button", {
      cls: "clickable-icon inkswell-import__more",
      attr: { "aria-label": t("import.outline.menu"), [FOCUS_KEY]: key },
    });
    setIcon(btn, "more-horizontal");
    btn.addEventListener("click", () => {
      const menu = new Menu();
      for (const a of actions) menu.addItem((i) => i.setTitle(t(a.label)).onClick(() => this.runAction(a, title)));
      const r = btn.getBoundingClientRect();
      menu.showAtPosition({ x: r.left, y: r.bottom }, btn.doc);
    });
  }

  private runAction(a: RowAction, title: HTMLElement): void {
    const change = a.edit;
    if (change.op === "rename" && "current" in change) {
      this.startRename(title, change.start, change.current, change.auto);
      return;
    }
    this.update(edit(this.state, change));
  }

  /** Inline rename: Enter or leaving the field saves, Escape cancels. */
  private startRename(title: HTMLElement, start: number, current: string, auto: string | undefined): void {
    this.renaming?.();
    const input = title.doc.createElement("input");
    input.type = "text";
    input.value = current;
    input.addClass("inkswell-import__rename");
    input.setAttribute("aria-label", t("import.outline.renameLabel"));
    title.replaceWith(input);
    let done = false;
    const finish = (save: boolean): void => {
      if (done) return;
      done = true;
      this.renaming = null;
      if (save) {
        const next = edit(this.state, { op: "rename", start, title: input.value, ...(auto !== undefined ? { auto } : {}) });
        if (next !== this.state) {
          this.update(next);
          return;
        }
      }
      if (input.isConnected) input.replaceWith(title);
    };
    this.renaming = () => finish(false);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        finish(true);
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        finish(false);
      }
    });
    input.addEventListener("blur", () => finish(true));
    input.focus();
    input.select();
  }

  // --- Vault check + Create ------------------------------------------------

  private bookInput(folder?: string): ImportBook {
    return {
      title: this.title,
      baseFolder: this.baseFolder,
      sceneFolder: this.sceneFolder,
      form: this.form,
      series: this.series,
      ...(this.status ? { status: this.status } : {}),
      ...(folder !== undefined ? { folder } : {}),
    };
  }

  /** Check the book against the vault after a pause (read-only: preflight writes nothing). */
  private schedulePreflight(delay = PREFLIGHT_MS): void {
    if (this.preflightTimer !== null) window.clearTimeout(this.preflightTimer);
    const gen = ++this.preflightGen;
    this.problem = null;
    // The last answer was for the old fields: "Checking…" until the new one is in.
    this.preflight = null;
    this.updateFootline();
    this.updateCta();
    this.preflightTimer = window.setTimeout(() => {
      this.preflightTimer = null;
      void this.runPreflight(gen);
    }, delay);
  }

  private async runPreflight(gen: number): Promise<void> {
    if (!this.source || !this.plan || this.step !== "preview") return;
    let result: PreflightResult;
    try {
      result = await preflightImport(this.app, { plan: this.plan, book: this.bookInput(), read: this.source.read });
    } catch {
      result = { ok: false, code: "path-exists", paths: [this.baseFolder] };
    }
    if (gen !== this.preflightGen || this.closed || this.step !== "preview") return;
    this.preflight = result;
    this.updateFootline();
    this.updateCta();
  }

  private checking(): boolean {
    return this.preflightTimer !== null || this.refreshTimer !== null || this.preflight === null;
  }

  private updateFootline(): void {
    if (!this.els) return;
    const el = this.els.footline;
    el.removeClass("is-warn");
    if (this.problem) {
      el.addClass("is-warn");
      el.setText(lineText(this.problem));
    } else if (this.checking()) {
      el.setText(t("import.book.checking"));
    } else if (this.preflight?.ok) {
      el.setText(t("import.book.folder", { folder: this.preflight.paths.folder }));
    } else if (this.preflight) {
      el.addClass("is-warn");
      el.setText(lineText(refusalLine(this.preflight.code, this.preflight.paths)));
    }
  }

  private updateCta(): void {
    if (!this.els || !this.plan) return;
    this.els.cta.setText(tp("import.create", planSummary(this.plan).notes));
    this.els.cta.disabled = this.creating || this.checking() || !this.preflight?.ok;
  }

  private async create(): Promise<void> {
    const source = this.source;
    if (this.step !== "preview" || !source || this.creating) return;
    this.renaming?.();
    if (this.refreshTimer !== null) {
      window.clearTimeout(this.refreshTimer);
      this.refreshTimer = null;
      this.recompute();
    }
    const plan = this.plan;
    if (!plan) return;
    const series = this.seriesFields?.read();
    if (series === false) {
      // The series fields said why; on a phone they may be folded away.
      this.contentEl.querySelector(".inkswell-import__book")?.closest("details")?.setAttribute("open", "");
      return;
    }
    this.series = series ?? null;

    this.creating = true;
    this.updateCta();
    // The vault may have changed since the last check: check again, then
    // write exactly the folder the preview shows (the run refuses if it's taken).
    let pre: PreflightResult;
    try {
      pre = await preflightImport(this.app, { plan, book: this.bookInput(), read: source.read });
    } catch (error) {
      this.creating = false;
      this.renderDone({ kind: "failed", error, trashed: [], left: [] }, null, plan);
      return;
    }
    if (this.closed) return;
    if (!pre.ok) {
      this.creating = false;
      this.preflight = pre;
      this.updateFootline();
      this.updateCta();
      return;
    }

    const book = this.bookInput(pre.paths.folder);
    this.renderRunning(pre.paths.name, pre.paths.files.length);
    const abort = new AbortController();
    this.abort = abort;
    const { result, notes } = await runBookImport(
      { app: this.app, settings: this.opts.settings, holdRefresh: this.opts.holdRefresh },
      { read: source.read, plan, source: source.name, book, signal: abort.signal, onProgress: (d, n) => this.showProgress(d, n) }
    );
    this.abort = null;
    this.creating = false;
    if (result.kind === "created") this.opts.onCreated(result.index);
    if (result.kind === "refused") {
      // Something appeared at a planned path between the check and the run.
      this.renderPreview();
      this.problem = refusalLine(result.code, result.paths);
      this.updateFootline();
      return;
    }
    this.renderDone(result, notes, plan);
  }

  // -------------------------------------------------------------------------
  // Step 3: running

  private renderRunning(name: string, total: number): void {
    this.step = "running";
    this.renaming = null;
    this.clearTimers();
    this.els = null;
    const el = this.contentEl;
    el.empty();
    el.createEl("h3", { text: t("import.run.heading", { title: name }) });
    const bar = el.createDiv({
      cls: "inkswell-progress inkswell-import__progress is-empty",
      attr: { role: "progressbar", "aria-valuemin": "0", "aria-valuemax": String(total), "aria-valuenow": "0" },
    });
    const fill = bar.createDiv({ cls: "inkswell-progress__fill" });
    const text = el.createDiv({
      cls: "inkswell-import__muted",
      text: t("import.run.progress", { done: formatNumber(0), total: formatNumber(total) }),
    });
    el.createEl("p", { cls: "inkswell-import__muted", text: t(isPhone() ? "import.run.keepOpenPhone" : "import.run.keepOpen") });
    const footer = el.createDiv({ cls: "inkswell-import__footer" });
    const cancel = footer.createEl("button", { text: t("common.cancel") });
    cancel.addEventListener("click", () => this.cancelRun());
    this.progress = { fill, text, bar, cancel };
    window.setTimeout(() => cancel.focus(), 0);
  }

  private showProgress(done: number, total: number): void {
    const p = this.progress;
    if (!p || this.abort?.signal.aborted) return;
    const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
    p.bar.toggleClass("is-empty", done === 0);
    p.fill.setCssProps({ width: `${pct}%` });
    p.bar.setAttribute("aria-valuenow", String(done));
    p.text.setText(t("import.run.progress", { done: formatNumber(done), total: formatNumber(total) }));
  }

  private cancelRun(): void {
    if (!this.abort || this.abort.signal.aborted) return;
    this.abort.abort();
    if (this.progress) {
      this.progress.text.setText(t("import.run.cancelling"));
      this.progress.cancel.disabled = true;
    }
  }

  // -------------------------------------------------------------------------
  // Step 4: the result

  private renderDone(result: ImportResult, notes: ImportNotesParts | null, plan: ImportPlan): void {
    this.step = "done";
    this.progress = null;
    this.els = null;
    const read = this.source?.read;
    const el = this.contentEl;
    el.empty();
    if (result.kind === "created") {
      const name = result.index.replace(/^.*\//, "").replace(/\.md$/, "");
      el.createEl("h3", { text: t("import.done.heading", { title: name }) });
      el.createEl("p", { text: countsText(result.words, result.chapters, result.scenes) });
    } else {
      el.createEl("h3", { text: t(result.kind === "cancelled" ? "import.done.cancelledHeading" : "import.done.failedHeading") });
      if (result.kind !== "refused" && result.trashed.length === 0 && result.left.length === 0) {
        el.createEl("p", { text: t("import.done.nothingWritten") });
      }
    }
    if (read) {
      const lines = finalReport(result, read, plan, notes);
      if (lines.length) this.renderLines(el, lines);
    }
    if (result.kind === "created") el.createEl("p", { cls: "inkswell-import__muted", text: t("import.done.remove") });

    const footer = el.createDiv({ cls: "inkswell-import__footer" });
    let focus: HTMLButtonElement;
    if (result.kind === "created") {
      const notesPath = `${result.folder}/${IMPORT_NOTES_NAME}.md`;
      footer
        .createEl("button", { text: t("import.done.openNotes") })
        .addEventListener("click", () => {
          this.openNote(notesPath);
          this.close();
        });
      focus = footer.createEl("button", { cls: "mod-cta", text: t("common.done") });
      focus.addEventListener("click", () => this.close());
    } else {
      footer
        .createEl("button", { text: t("import.done.backToPreview") })
        .addEventListener("click", () => this.renderPreview());
      focus = footer.createEl("button", { cls: "mod-cta", text: t("common.close") });
      focus.addEventListener("click", () => this.close());
    }
    window.setTimeout(() => focus.focus(), 0);
  }
}

/** The dialog now open, if any: one import at a time. */
let openDialog: ImportModal | null = null;

export function importDialogOpen(): boolean {
  return openDialog !== null;
}

/** Open the import dialog (`startImport` in import-actions.ts settles an unfinished import first). */
export function openImportDialog(app: App, opts: ImportModalOptions): void {
  openDialog = new ImportModal(app, opts);
  openDialog.open();
}
