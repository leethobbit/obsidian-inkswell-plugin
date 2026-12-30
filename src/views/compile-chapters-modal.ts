/**
 * "Compile some chapters…" (#112): tick the chapters to compile, see how many
 * words that is, and name the file. The selection lasts for this one compile
 * and is never saved (`src/compile/excerpt.ts` says why).
 */

import { App, Notice, Setting } from "obsidian";
import { compileNumbering, resolveCompileConfig } from "../compile/config";
import { CompileExcerpt, ExcerptChapter, excerptBasename, excerptChapters, sameOutputName } from "../compile/excerpt";
import { formatNumber, t } from "../i18n";
import { FormModal } from "../lib/form-modal";
import type { Project } from "../projects/types";
import { releaseScenes } from "../serial/release-data";
import { sanitizeSegment } from "../settings/folders";
import type InkswellPlugin from "../../main";

/** Open the picker for `project`; `run` gets the selection to compile. */
export function openCompileChapters(
  plugin: InkswellPlugin,
  project: Project,
  run: (excerpt: CompileExcerpt) => void
): void {
  const { units, files } = releaseScenes(plugin.app, project);
  const chapters = excerptChapters(units, (i) => files[i]?.path ?? null, compileNumbering(project));
  if (chapters.length === 0) {
    new Notice(t("compile.error.noScenes"));
    return;
  }
  const config = resolveCompileConfig(project, plugin.settings.defaultCompileFormat);
  new CompileChaptersModal(
    plugin.app,
    {
      title: project.draft.title,
      chapters,
      fullName: sanitizeSegment(config.targetBasename) || "manuscript",
      wordsOf: plugin.settings.showWordCounts ? (path) => plugin.stats.sceneWords(path) : null,
    },
    run
  ).open();
}

export interface CompileChaptersInfo {
  title: string;
  chapters: readonly ExcerptChapter[];
  /** The full manuscript's file name, which an excerpt never takes. */
  fullName: string;
  /** A scene note's word count, or null when word counts are turned off. */
  wordsOf: ((path: string) => Promise<number>) | null;
}

export class CompileChaptersModal extends FormModal {
  private picked = new Set<number>();
  /** Words per chapter, filled in after the dialog opens. */
  private words: number[] | null = null;
  private wordEls: HTMLElement[] = [];
  private totalEl: HTMLElement | null = null;
  private nameInput: HTMLInputElement | null = null;
  /** The writer typed a name: stop suggesting one. */
  private named = false;

  constructor(
    app: App,
    private info: CompileChaptersInfo,
    private onRun: (excerpt: CompileExcerpt) => void
  ) {
    super(app);
    this.cta = t("compile.run");
  }

  protected renderForm(contentEl: HTMLElement): void {
    const { title, chapters, fullName } = this.info;
    contentEl.createEl("h3", { text: t("compile.chapters.title") });
    contentEl.createEl("p", { cls: "inkswell-stats__muted", text: t("compile.chapters.intro", { title }) });

    const list = contentEl.createDiv({ cls: "inkswell-compile-chapters" });
    chapters.forEach((chapter, i) => {
      const row = list.createEl("label", { cls: "inkswell-compile-chapters__row" });
      const box = row.createEl("input", { type: "checkbox" });
      box.onchange = () => {
        if (box.checked) this.picked.add(i);
        else this.picked.delete(i);
        this.refresh();
      };
      row.createSpan({ cls: "inkswell-compile-chapters__name", text: chapter.label });
      this.wordEls.push(row.createSpan({ cls: "inkswell-compile-chapters__words" }));
    });
    this.totalEl = contentEl.createDiv({ cls: "inkswell-compile-chapters__total", attr: { "aria-live": "polite" } });

    new Setting(contentEl.createDiv({ cls: "inkswell-compile-chapters__output" }))
      .setName(t("compile.output.label"))
      .setDesc(t("compile.chapters.nameDesc", { name: fullName }))
      .then((s) => {
        const input = s.controlEl.createEl("input", { type: "text", cls: "inkswell-compile-chapters__file" });
        input.oninput = () => {
          this.named = input.value.trim() !== "";
        };
        this.nameInput = input;
      });

    this.refresh();
    void this.countWords();
  }

  /** The running total and the suggested file name. */
  private refresh(): void {
    const { chapters, fullName } = this.info;
    const count = formatNumber(this.picked.size);
    const words = this.words;
    this.totalEl?.setText(
      this.picked.size === 0
        ? t("compile.chapters.none")
        : words
          ? t("compile.chapters.totalWords", {
              count,
              words: formatNumber([...this.picked].reduce((sum, i) => sum + words[i], 0)),
            })
          : t("compile.chapters.total", { count })
    );
    if (this.nameInput && !this.named) {
      this.nameInput.value =
        this.picked.size === 0 ? "" : excerptBasename(fullName, chapters.map((c) => c.label), this.picked);
    }
  }

  private async countWords(): Promise<void> {
    const { chapters, wordsOf } = this.info;
    if (!wordsOf) return;
    const words: number[] = [];
    for (const chapter of chapters) {
      let sum = 0;
      for (const path of chapter.paths) sum += await wordsOf(path);
      words.push(sum);
    }
    this.words = words;
    words.forEach((n, i) => this.wordEls[i]?.setText(formatNumber(n)));
    this.refresh();
  }

  protected submit(): boolean {
    const { chapters, fullName } = this.info;
    if (this.picked.size === 0) {
      new Notice(t("compile.chapters.none"));
      return false;
    }
    const basename = sanitizeSegment(this.nameInput?.value ?? "");
    if (!basename) {
      new Notice(t("compile.chapters.noName"));
      return false;
    }
    if (sameOutputName(basename, fullName)) {
      new Notice(t("compile.chapters.sameName", { name: fullName }));
      return false;
    }
    const paths = new Set([...this.picked].flatMap((i) => chapters[i].paths));
    this.onRun({ paths, basename });
    return true;
  }
}
