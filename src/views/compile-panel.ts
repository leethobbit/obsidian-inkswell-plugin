/**
 * Publish panel: a per-project compile step editor. Pick a format, toggle which
 * built-in steps run (applied in registry order), set the output name, and
 * compile. Config persists under the project index's `inkswell.compile`.
 *
 * All UI text goes through `t()` (src/i18n) — this panel is the reference
 * migration for localizing the rest of the plugin.
 */

import { App, Notice, TFile } from "obsidian";
import { preserveFocus, tagField } from "../lib/focus-preserve";
import { tryFileOp } from "../lib/notify";
import { writeConflictBackup, writeConflictBackupBinary } from "../lib/conflict-backup";
import {
  CompileResult,
  OutputExistsError,
  compiledChapterTitles,
  runCompile,
  vaultHasFilesystem,
} from "../compile/engine";
import {
  DEFAULT_NUMBER_FORMAT,
  DEFAULT_UNNUMBERED,
  NUMBER_STYLES,
  NumberStyle,
  chapterHeadings,
  isUnnumbered,
  parseUnnumbered,
  readNumbering,
  titleHasNumber,
  unnumberedText,
} from "../compile/chapter-numbers";
import {
  PandocSupport,
  generateReferenceDoc,
  pandocAvailableCached,
  probePandocSupport,
  resetPandocProbe,
} from "../compile/pandoc";
import { preflight, SceneText } from "../compile/preflight";
import { BUILTIN_STEPS } from "../compile/steps";
import {
  EXCLUSIVE_HEADING_STEPS,
  applyStepToggle,
  resolveCompileConfig,
  turnOnSceneStep,
} from "../compile/config";
import { parseManuscript } from "../compile/docx";
import { countWords } from "../lib/wordcount";
import { MarkerSet, markerSet } from "../lib/placeholders";
import { confirmDestructive, openScene } from "../scenes/scene-actions";
import { CompileConfig, DocxConfig, OutputFormat } from "../compile/types";
import { MessageKey, getLocale, isMessageKey, t, tp } from "../i18n";
import { appLanguage } from "../i18n/detect";
import { languageChoices, languageName } from "../lib/language-names";
import { resolveActive } from "../projects/active-project";
import { updateCompile } from "../projects/index-writer";
import { ProjectStore } from "../projects/project-store";
import { Project, countedScenes, isMultiScene } from "../projects/types";
import { sanitizeSegment } from "../settings/folders";
import type InkswellPlugin from "../../main";
import { freeFilePath } from "../lib/images";
import type { CompileExcerpt } from "../compile/excerpt";
import { openCompileChapters } from "./compile-chapters-modal";
import { offerLineParagraphs } from "./compile-line-paragraphs";

const SCENE_STEPS = BUILTIN_STEPS.filter((s) => s.kind === "scene");
const MANUSCRIPT_STEPS = BUILTIN_STEPS.filter((s) => s.kind === "manuscript");

export class CompilePanel {
  private app: App;
  private plugin: InkswellPlugin;
  private store: ProjectStore;
  private container: HTMLElement | null = null;

  constructor(app: App, plugin: InkswellPlugin, store: ProjectStore) {
    this.app = app;
    this.plugin = plugin;
    this.store = store;
  }

  private rerender(): void {
    if (this.container) this.render(this.container);
  }

  /** Re-render in place after a notify caused by our own config writes (marked
   *  as self-writes), keeping scroll and the field being edited alive. */
  softRefresh(): void {
    if (this.container?.isConnected) {
      preserveFocus(this.container, () => this.render(this.container as HTMLElement));
    }
  }

  render(container: HTMLElement): void {
    this.container = container;
    container.empty();
    container.addClass("inkswell-publish");
    container.createEl("h3", { text: t("compile.heading") });

    const project = resolveActive(this.store.getProjects(), this.plugin.activeProject.get());
    if (!project) {
      container.createDiv({ cls: "inkswell-stats__muted", text: t("compile.noProjects") });
      return;
    }

    // Compile ships the manuscript; planning material goes out as a story bible (#50).
    const bible = container.createDiv({ cls: "inkswell-stats__muted inkswell-compile__bible" });
    bible.appendText(`${t("compile.bible.prompt")} `);
    const link = bible.createEl("a", { text: t("compile.bible.link"), href: "#" });
    link.onclick = (e) => {
      e.preventDefault();
      this.plugin.openStoryBible(project);
    };

    const config = this.configFor(project);

    // Pandoc availability (cached probe; kick it off once and re-render on result).
    const hasFs = vaultHasFilesystem(this.app);
    const support = pandocAvailableCached();
    if (support === undefined && hasFs) void probePandocSupport().then(() => this.rerender());
    const pandocOk = !!support?.pandoc && hasFs;

    // Format
    const fmtField = container.createDiv({ cls: "inkswell-publish__field" });
    fmtField.createSpan({ cls: "inkswell-stats__muted", text: t("compile.format.label") });
    const fmt = fmtField.createEl("select", { cls: "dropdown" });
    tagField(fmt, "compile:format");
    const fmtValue =
      config.format === "pandoc" ? `pandoc:${config.pandoc?.to ?? "docx"}` : config.format;
    const formatOptions: [string, MessageKey, boolean][] = [
      ["md", "compile.format.md", true],
      ["html", "compile.format.html", true],
      ["docx", "compile.format.docx", true],
      ["epub", "compile.format.epub", true],
      ["pandoc:docx", "compile.format.pandocDocx", pandocOk],
      ["pandoc:pdf", "compile.format.pandocPdf", pandocOk],
    ];
    // EPUB is built in since 1.36. A book already set to pandoc's keeps it: the
    // writer may have pandoc options of their own (a stylesheet, metadata).
    if (fmtValue === "pandoc:epub") formatOptions.push(["pandoc:epub", "compile.format.pandocEpub", pandocOk]);
    for (const [val, key, enabled] of formatOptions) {
      const label = t(key);
      const o = fmt.createEl("option", {
        text: enabled ? label : t("compile.format.needsPandoc", { label }),
        value: val,
      });
      o.disabled = !enabled;
      if (val === fmtValue) o.selected = true;
    }
    this.renderFormatNote(fmtField, config, support, hasFs);
    fmt.onchange = () => {
      const value = fmt.value;
      this.update(project, (cfg) => {
        if (value.startsWith("pandoc:")) {
          const to = value.split(":")[1];
          cfg.format = "pandoc";
          // Preserve extra args (e.g. --reference-doc) across pandoc subtype changes.
          cfg.pandoc = { to, extension: to, extraArgs: cfg.pandoc?.extraArgs ?? [] };
        } else {
          cfg.format = value as OutputFormat;
          delete cfg.pandoc;
        }
      });
    };

    // Steps
    this.stepGroup(container, t("compile.steps.scene"), SCENE_STEPS, config, "sceneSteps", project);
    this.stepGroup(container, t("compile.steps.manuscript"), MANUSCRIPT_STEPS, config, "manuscriptSteps", project);

    // Scene separator + the format's own options: manuscript layout for the
    // built-in Word writer, a reference doc for pandoc Word.
    this.renderSeparator(container, config, project);
    if (config.format === "docx") this.renderDocx(container, config, project);
    if (config.format === "epub") this.renderEpub(container, config, project);
    if (config.format === "pandoc" && config.pandoc?.to === "docx") {
      this.renderReferenceDoc(container, config, project);
    }

    // Output name
    const nameField = container.createDiv({ cls: "inkswell-publish__field" });
    nameField.createSpan({ cls: "inkswell-stats__muted", text: t("compile.output.label") });
    const name = nameField.createEl("input", { type: "text" });
    tagField(name, "compile:name");
    name.value = config.targetBasename;
    name.onchange = () => {
      // Same sanitizer every other user-supplied filename goes through — a raw
      // value containing "/" would resolve the compile output to a SIBLING
      // path, where writeOutput could overwrite an unrelated note.
      const cleaned = sanitizeSegment(name.value) || "manuscript";
      name.value = cleaned;
      this.update(project, (cfg) => {
        cfg.targetBasename = cleaned;
      });
    };

    // Compile
    const actions = container.createDiv({ cls: "inkswell-publish__actions" });
    const run = actions.createEl("button", { cls: "mod-cta", text: t("compile.run") });
    run.onclick = () => void this.compile(project);
    if (isMultiScene(project.draft)) {
      const some = actions.createEl("button", { text: t("compile.chapters.button") });
      some.onclick = () =>
        openCompileChapters(this.plugin, project, (excerpt) => void this.compile(project, undefined, excerpt));
    }

    // Pre-export check.
    this.renderPreflight(container, project);
  }

  /**
   * Muted lines under the format dropdown: why the pandoc formats are greyed
   * out, whatever is selected (they can't be, so waiting for that hid the
   * explanation, #111), and what the selected pandoc export still lacks here.
   */
  private renderFormatNote(
    parent: HTMLElement,
    config: CompileConfig,
    support: PandocSupport | undefined,
    hasFs: boolean
  ): void {
    const note = (key: MessageKey) => parent.createDiv({ cls: "inkswell-stats__muted", text: t(key) });
    const target = config.format === "pandoc" ? config.pandoc?.to : undefined;
    if (target === "epub") note("compile.note.epubBuiltIn");
    if (!hasFs) {
      note("compile.note.desktopOnly");
      return;
    }
    if (support === undefined) {
      if (target) note("compile.note.checking");
      return;
    }
    if (!support.pandoc) note("compile.note.noPandoc");
    else if (target === "pdf" && !support.pdfEngine) note("compile.note.noPdfEngine");
    else return;
    const again = parent.createEl("button", { text: t("compile.note.checkAgain") });
    again.onclick = () => {
      again.disabled = true;
      resetPandocProbe();
      void probePandocSupport().then(() => this.rerender());
    };
  }

  private static readonly SEP_PRESETS: { label: MessageKey; value: string }[] = [
    { label: "compile.separator.blank", value: "\n\n" },
    { label: "compile.separator.asterisks", value: "\n\n* * *\n\n" },
    { label: "compile.separator.rule", value: "\n\n---\n\n" },
    { label: "compile.separator.hash", value: "\n\n#\n\n" },
  ];

  private renderSeparator(parent: HTMLElement, config: CompileConfig, project: Project): void {
    const field = parent.createDiv({ cls: "inkswell-publish__field" });
    field.createSpan({ cls: "inkswell-stats__muted", text: t("compile.separator.label") });
    const sel = field.createEl("select", { cls: "dropdown" });
    tagField(sel, "compile:separator");
    const presets = CompilePanel.SEP_PRESETS;
    const matched = presets.some((p) => p.value === config.separator);
    if (!matched) sel.createEl("option", { text: t("compile.separator.custom"), value: config.separator });
    for (const p of presets) {
      const o = sel.createEl("option", { text: t(p.label), value: p.value });
      if (p.value === config.separator) o.selected = true;
    }
    sel.value = config.separator;
    sel.onchange = () => {
      const value = sel.value;
      this.update(project, (cfg) => {
        cfg.separator = value;
      });
    };
  }

  /** Built-in Word: manuscript layout options (stored under `inkswell.compile.docx`). */
  private renderDocx(parent: HTMLElement, config: CompileConfig, project: Project): void {
    const docx = config.docx ?? {};
    const field = parent.createDiv({ cls: "inkswell-publish__field inkswell-publish__docx" });
    field.createSpan({ cls: "inkswell-stats__muted", text: t("compile.docx.heading") });
    field.createDiv({ cls: "inkswell-stats__muted", text: t("compile.docx.intro") });
    const authorName = this.plugin.settings.authorName.trim();
    if (!authorName) {
      field.createDiv({ cls: "inkswell-publish__finding", text: t("compile.docx.noAuthor") });
    }

    const select = (
      label: MessageKey,
      key: "font" | "paper",
      options: [string, MessageKey][],
      current: string
    ) => {
      const row = field.createDiv({ cls: "inkswell-publish__docx-row" });
      row.createSpan({ text: t(label) });
      const sel = row.createEl("select", { cls: "dropdown" });
      tagField(sel, `compile:docx:${key}`);
      for (const [value, text] of options) {
        const o = sel.createEl("option", { text: t(text), value });
        if (value === current) o.selected = true;
      }
      sel.onchange = () => {
        const value = sel.value;
        this.updateDocx(project, (d) => {
          if (key === "font") d.font = value === "courier" ? "courier" : "times";
          else d.paper = value === "a4" ? "a4" : "letter";
        });
      };
    };
    select(
      "compile.docx.font",
      "font",
      [
        ["times", "compile.docx.font.times"],
        ["courier", "compile.docx.font.courier"],
      ],
      docx.font ?? "times"
    );
    select(
      "compile.docx.paper",
      "paper",
      [
        ["letter", "compile.docx.paper.letter"],
        ["a4", "compile.docx.paper.a4"],
      ],
      docx.paper ?? "letter"
    );

    const check = (label: MessageKey, key: "titlePage" | "endMarker") => {
      const row = field.createDiv({ cls: "inkswell-publish__step" });
      const cb = row.createEl("input", { type: "checkbox" });
      tagField(cb, `compile:docx:${key}`);
      cb.checked = docx[key] !== false;
      row.createSpan({ text: t(label) });
      cb.onchange = () => {
        const on = cb.checked;
        this.updateDocx(project, (d) => {
          // Default is on: store only the exception, keep the frontmatter tidy.
          if (on) delete d[key];
          else d[key] = false;
        });
      };
    };
    check("compile.docx.titlePage", "titlePage");
    check("compile.docx.endMarker", "endMarker");

    this.nameRow(field, docx, project, "byline", authorName);
    const bylineShown = (docx.byline ?? "").trim() || authorName;
    this.nameRow(field, docx, project, "surname", bylineShown.split(/\s+/).pop() ?? "");
  }

  /** A name on the book's front (Word and EPUB share the byline). */
  private nameRow(
    field: HTMLElement,
    docx: DocxConfig,
    project: Project,
    key: "byline" | "surname",
    placeholder: string
  ): void {
    const row = field.createDiv({ cls: "inkswell-publish__docx-row" });
    row.createSpan({ text: t(`compile.docx.${key}`) });
    const input = row.createEl("input", { type: "text", placeholder });
    tagField(input, `compile:docx:${key}`);
    input.value = docx[key] ?? "";
    field.createDiv({ cls: "inkswell-stats__muted", text: t(`compile.docx.${key}Hint`) });
    input.onchange = () => {
      const value = input.value.trim();
      this.updateDocx(project, (d) => {
        if (value) d[key] = value;
        else delete d[key];
      });
    };
  }

  /** Built-in EPUB: whose name, which language, which cover (`inkswell.compile.epub`). */
  private renderEpub(parent: HTMLElement, config: CompileConfig, project: Project): void {
    const field = parent.createDiv({ cls: "inkswell-publish__field inkswell-publish__docx" });
    field.createSpan({ cls: "inkswell-stats__muted", text: t("compile.epub.heading") });
    field.createDiv({ cls: "inkswell-stats__muted", text: t("compile.epub.intro") });
    const authorName = this.plugin.settings.authorName.trim();
    if (!authorName && !config.docx?.byline?.trim()) {
      field.createDiv({ cls: "inkswell-publish__finding", text: t("compile.epub.noAuthor") });
    }
    this.nameRow(field, config.docx ?? {}, project, "byline", authorName);

    const row = field.createDiv({ cls: "inkswell-publish__docx-row" });
    row.createSpan({ text: t("compile.epub.language") });
    const sel = row.createEl("select", { cls: "dropdown" });
    tagField(sel, "compile:epub:language");
    const current = config.epub?.language?.trim() ?? "";
    const locale = getLocale();
    sel.createEl("option", {
      text: t("compile.epub.languageAuto", { language: languageName(appLanguage(), locale) }),
      value: "",
    });
    for (const { code, name } of languageChoices(locale, current)) sel.createEl("option", { text: name, value: code });
    sel.value = current;
    field.createDiv({ cls: "inkswell-stats__muted", text: t("compile.epub.languageHint") });
    sel.onchange = () => {
      const value = sel.value;
      this.update(project, (cfg) => {
        const next = { ...(cfg.epub ?? {}) };
        if (value) next.language = value;
        else delete next.language;
        if (Object.keys(next).length) cfg.epub = next;
        else delete cfg.epub;
      });
    };

    const cover = project.inkswell?.overview?.cover?.trim() ?? "";
    const usable = /\.(?:png|jpe?g|gif)$/i.test(cover);
    field.createDiv({
      cls: cover && !usable ? "inkswell-publish__finding" : "inkswell-stats__muted",
      text: !cover
        ? t("compile.epub.noCover")
        : t(usable ? "compile.epub.cover" : "compile.epub.coverType", { path: cover }),
    });
  }

  private renderReferenceDoc(parent: HTMLElement, config: CompileConfig, project: Project): void {
    const field = parent.createDiv({ cls: "inkswell-publish__field" });
    field.createSpan({ cls: "inkswell-stats__muted", text: t("compile.refdoc.label") });

    const args = config.pandoc?.extraArgs ?? [];
    const current = args.find((a) => a.startsWith("--reference-doc="));
    if (current) {
      const row = field.createDiv({ cls: "inkswell-publish__refrow" });
      row.createSpan({ text: current.replace("--reference-doc=", "") });
      const clear = row.createEl("button", { text: t("compile.refdoc.clear") });
      clear.onclick = () => {
        this.update(project, (cfg) => {
          if (cfg.pandoc) {
            cfg.pandoc.extraArgs = cfg.pandoc.extraArgs.filter(
              (a) => !a.startsWith("--reference-doc=")
            );
          }
        });
      };
    }
    if (config.sceneSteps.some((s) => s.id === "html-align")) {
      field.createDiv({ cls: "inkswell-stats__muted", text: t("compile.refdoc.alignNote") });
    }

    if (!vaultHasFilesystem(this.app)) {
      field.createDiv({ cls: "inkswell-stats__muted", text: t("compile.refdoc.desktopOnly") });
      return;
    }
    if (pandocAvailableCached()?.pandoc === false) {
      field.createDiv({ cls: "inkswell-stats__muted", text: t("compile.refdoc.installPandoc") });
      return;
    }
    const gen = field.createEl("button", {
      text: current ? t("compile.refdoc.regenerate") : t("compile.refdoc.generate"),
    });
    gen.onclick = async () => {
      try {
        const folder = project.vaultPath.includes("/")
          ? project.vaultPath.slice(0, project.vaultPath.lastIndexOf("/"))
          : "";
        // A FREE name (reference.docx, reference 1.docx…): the doc the writer
        // styled in Word stays; the config just points at the new one.
        const rel = freeFilePath(this.app, folder, "reference", "docx");
        await generateReferenceDoc(this.app, rel);
        this.update(project, (cfg) => {
          if (cfg.pandoc) {
            cfg.pandoc.extraArgs = [
              ...cfg.pandoc.extraArgs.filter((a) => !a.startsWith("--reference-doc=")),
              `--reference-doc=${rel}`,
            ];
          }
        });
        new Notice(t("compile.refdoc.created", { path: rel }));
      } catch (e) {
        new Notice(t("compile.refdoc.failed", { error: (e as Error).message }), 8000);
      }
    };
  }

  private renderPreflight(parent: HTMLElement, project: Project): void {
    const sec = parent.createDiv({ cls: "inkswell-publish__preflight" });
    const btn = sec.createEl("button", { text: t("compile.preflight.button") });
    const results = sec.createDiv({ cls: "inkswell-publish__preflight-results" });
    btn.onclick = async () => {
      results.empty();
      results.createDiv({ cls: "inkswell-stats__muted", text: t("compile.preflight.checking") });
      const scenes: SceneText[] = [];
      const missing: string[] = [];
      // What compile reads: archived scenes are left out of the manuscript.
      const sources = isMultiScene(project.draft)
        ? countedScenes(project)
        : [{ title: project.draft.title, path: project.vaultPath }];
      for (const s of sources) {
        if (!s.path) {
          missing.push(s.title);
          continue;
        }
        const f = this.app.vault.getAbstractFileByPath(s.path);
        if (f instanceof TFile) scenes.push({ title: s.title, text: await this.app.vault.cachedRead(f) });
        else missing.push(s.title);
      }

      const steps = this.configFor(project).sceneSteps.map((s) => s.id);
      const findings = preflight(scenes, this.markers(), steps);
      const formatNotes = this.formatPreflight(project, scenes);
      results.empty();
      if (findings.length === 0 && missing.length === 0 && formatNotes.length === 0) {
        results.createDiv({ cls: "inkswell-stats__muted", text: t("compile.preflight.clean") });
        return;
      }
      for (const text of formatNotes) results.createDiv({ cls: "inkswell-publish__finding", text });
      if (missing.length > 0) {
        results.createDiv({
          cls: "inkswell-publish__finding",
          text: t("compile.preflight.missing", { count: missing.length, titles: missing.join(", ") }),
        });
      }
      const byTitle = new Map(project.scenes.map((s) => [s.title, s.path] as const));
      for (const f of findings) {
        const row = results.createDiv({ cls: "inkswell-publish__finding" });
        row.createDiv({ text: t("compile.preflight.finding", { label: f.label, count: f.count }) });
        if (f.detail) row.createDiv({ cls: "inkswell-stats__muted", text: f.detail });
        const fixStep = f.fixStep;
        if (fixStep) {
          const fix = row.createEl("button", { text: t("compile.runTogether.turnOn") });
          fix.onclick = () => this.update(project, (cfg) => turnOnSceneStep(cfg, fixStep));
        }
        if (f.scenes.length) {
          const list = row.createDiv({ cls: "inkswell-publish__finding-scenes" });
          for (const title of f.scenes) {
            const chip = list.createSpan({ cls: "inkswell-chip", text: title });
            const path = byTitle.get(title);
            if (path) {
              chip.addClass("inkswell-chip--link");
              chip.onclick = () => {
                const file = this.app.vault.getAbstractFileByPath(path);
                if (file instanceof TFile) openScene(this.app, file);
              };
            }
          }
        }
      }
    };
  }

  /** Pre-export notes for built-in Word and EPUB: no author yet, content they flatten. */
  private formatPreflight(project: Project, scenes: SceneText[]): string[] {
    const config = this.configFor(project);
    if (config.format !== "docx" && config.format !== "epub") return [];
    const notes: string[] = [];
    if (!this.plugin.settings.authorName.trim()) {
      if (config.format === "docx") notes.push(t("compile.docx.noAuthor"));
      else if (!config.docx?.byline?.trim()) notes.push(t("compile.epub.noAuthor"));
    }
    const unsupported = scenes.reduce((n, s) => n + parseManuscript(s.text).unsupported, 0);
    if (unsupported > 0) notes.push(tp("compile.docx.unsupported", unsupported));
    return notes;
  }

  private stepGroup(
    parent: HTMLElement,
    label: string,
    steps: typeof BUILTIN_STEPS,
    config: CompileConfig,
    key: "sceneSteps" | "manuscriptSteps",
    project: Project
  ): void {
    const group = parent.createDiv({ cls: "inkswell-publish__steps" });
    group.createDiv({ cls: "inkswell-stats__muted", text: label });
    const included = new Set(config[key].map((s) => s.id));
    for (const step of steps) {
      const row = group.createDiv({ cls: "inkswell-publish__step" });
      const cb = row.createEl("input", { type: "checkbox" });
      tagField(cb, `compile:step:${key}:${step.id}`);
      cb.checked = included.has(step.id);
      const stepKey = `compile.step.${step.id}`;
      row.createSpan({ text: isMessageKey(stepKey) ? t(stepKey) : step.description });
      cb.onchange = () => {
        // The toggle (heading exclusivity, registry-order rebuild, option
        // seeding) is applied to the CURRENT stored config inside the write —
        // ticking several steps in a row composes instead of clobbering.
        const enabled = cb.checked;
        this.update(project, (cfg) =>
          applyStepToggle(cfg, key, steps.map((s) => s.id), step.id, enabled, {
            sceneHeadingLevel: this.plugin.settings.sceneHeadingLevel,
          })
        );
      };
      if (step.id === "group-by-chapter" && included.has(step.id)) this.renderNumbering(group, config, project);
    }
    if (EXCLUSIVE_HEADING_STEPS.every((id) => steps.some((s) => s.id === id))) {
      group.createDiv({ cls: "inkswell-stats__muted", text: t("compile.steps.headingExclusive") });
    }
  }

  /**
   * Chapter numbering (#93), under "Group scenes into chapters": the style, the
   * heading pattern, the chapters left unnumbered, and a preview of the first
   * headings from the book's own chapters, so a title that already carries a
   * number ("Chapter 3: Chapter 3") shows up before compiling.
   */
  private renderNumbering(parent: HTMLElement, config: CompileConfig, project: Project): void {
    const options = config.sceneSteps.find((s) => s.id === "group-by-chapter")?.options ?? {};
    const numbering = readNumbering(options);
    const box = parent.createDiv({ cls: "inkswell-publish__numbering" });

    const toggle = box.createDiv({ cls: "inkswell-publish__step" });
    const on = toggle.createEl("input", { type: "checkbox" });
    tagField(on, "compile:number:on");
    on.checked = !!numbering;
    toggle.createSpan({ text: t("compile.number.toggle") });
    on.onchange = () => {
      const enabled = on.checked;
      // Off keeps the pattern and the skip list, so turning it back on restores them.
      this.updateChapterStep(project, (o) => {
        if (enabled) o.number = "digits";
        else delete o.number;
      });
    };
    if (!numbering) return;

    box.createDiv({ cls: "inkswell-stats__muted", text: t("compile.number.intro") });
    box.createDiv({ cls: "inkswell-stats__muted", text: t("compile.number.writeHint") });

    const styleRow = box.createDiv({ cls: "inkswell-publish__docx-row" });
    styleRow.createSpan({ text: t("compile.number.style") });
    const style = styleRow.createEl("select", { cls: "dropdown" });
    tagField(style, "compile:number:style");
    const styleKeys: Record<NumberStyle, MessageKey> = {
      digits: "compile.number.style.digits",
      words: "compile.number.style.words",
      roman: "compile.number.style.roman",
    };
    for (const id of NUMBER_STYLES) {
      const o = style.createEl("option", { text: t(styleKeys[id]), value: id });
      if (id === numbering.style) o.selected = true;
    }
    style.onchange = () => {
      const value = style.value;
      this.updateChapterStep(project, (o) => {
        o.number = value;
      });
    };

    const formatRow = box.createDiv({ cls: "inkswell-publish__docx-row" });
    formatRow.createSpan({ text: t("compile.number.format") });
    const format = formatRow.createEl("input", { type: "text", placeholder: DEFAULT_NUMBER_FORMAT });
    tagField(format, "compile:number:format");
    format.value = typeof options.numberFormat === "string" ? options.numberFormat : "";
    box.createDiv({
      cls: "inkswell-stats__muted",
      text: t("compile.number.formatHint", { n: "{n}", title: "{title}" }), // i18n-ignore: the tokens the writer types
    });
    format.onchange = () => {
      const value = format.value.trim();
      this.updateChapterStep(project, (o) => {
        if (value && value !== DEFAULT_NUMBER_FORMAT) o.numberFormat = value;
        else delete o.numberFormat;
      });
    };

    const skipRow = box.createDiv({ cls: "inkswell-publish__docx-row" });
    skipRow.createSpan({ text: t("compile.number.skip") });
    const skip = skipRow.createEl("input", { type: "text" });
    tagField(skip, "compile:number:skip");
    skip.value = unnumberedText(options);
    box.createDiv({ cls: "inkswell-stats__muted", text: t("compile.number.skipHint") });
    skip.onchange = () => {
      const names = parseUnnumbered(skip.value);
      this.updateChapterStep(project, (o) => {
        // Absent = the shipped defaults; an emptied field is stored as [] so it stays empty.
        const same =
          names.length === DEFAULT_UNNUMBERED.length && names.every((n, i) => n === DEFAULT_UNNUMBERED[i]);
        if (same) delete o.unnumbered;
        else o.unnumbered = names;
      });
    };

    const titles = compiledChapterTitles(this.app, project);
    if (titles.length === 0) {
      box.createDiv({ cls: "inkswell-stats__muted", text: t("compile.number.none") });
      return;
    }
    const headings = chapterHeadings(titles.slice(0, 4), numbering);
    box.createDiv({
      cls: "inkswell-publish__numbering-preview",
      text: t("compile.number.preview", { headings: headings.join(" · ") + (titles.length > 4 ? " · …" : "") }),
    });
    const doubled = titles.filter((title) => !isUnnumbered(title, numbering.unnumbered) && titleHasNumber(title));
    if (doubled.length > 0) {
      box.createDiv({
        cls: "inkswell-publish__finding",
        text: tp("compile.number.doubled", doubled.length, { example: doubled[0] }),
      });
    }
  }

  /** Delta-write the group-by-chapter step's options, same current-state rule as {@link update}. */
  private updateChapterStep(project: Project, mutate: (options: Record<string, unknown>) => void): void {
    this.update(project, (cfg) => {
      const step = cfg.sceneSteps.find((s) => s.id === "group-by-chapter");
      if (!step) return;
      const next = { ...(step.options ?? {}) };
      mutate(next);
      step.options = next;
    });
  }

  /** The project's saved compile config, or a sensible default (shared resolver). */
  private configFor(project: Project): CompileConfig {
    return resolveCompileConfig(project, this.plugin.settings.defaultCompileFormat);
  }

  /** The vault's effective to-do markers — what compile strips and preflight counts. */
  private markers(): MarkerSet {
    return markerSet(this.plugin.settings.listOverrides.markers);
  }

  /** The writer's details from Settings → Manuscript (Word title page). */
  private author(): { name: string; contact: string } {
    return { name: this.plugin.settings.authorName, contact: this.plugin.settings.authorContact };
  }

  /**
   * Run the compile. When the output path holds a file Inkswell didn't produce
   * (no compile marker — e.g. a hand-written note sharing the configured name,
   * or a compiled .docx re-saved in Word), the engine refuses; we then ask, and
   * on confirmation back the displaced file up to "Inkswell conflicts" before
   * overwriting. Marker-bearing previous compiles are replaced silently.
   */
  private async compile(
    project: Project,
    config: CompileConfig = this.configFor(project),
    excerpt?: CompileExcerpt
  ): Promise<void> {
    try {
      const result = await runCompile(this.app, project, config, {
        markers: this.markers(),
        author: this.author(),
        excerpt,
      });
      this.reportCompiled(project, result, excerpt);
    } catch (e) {
      if (e instanceof OutputExistsError) {
        await this.confirmOverwriteAndCompile(project, config, e.path, excerpt);
        return;
      }
      new Notice(t("compile.failed", { error: (e as Error).message }), 8000);
    }
  }

  private async confirmOverwriteAndCompile(
    project: Project,
    config: CompileConfig,
    path: string,
    excerpt?: CompileExcerpt
  ): Promise<void> {
    const ok = await confirmDestructive(
      this.app,
      t("compile.overwrite.confirm", { path }),
      t("compile.overwrite.button")
    );
    if (!ok) return;
    try {
      const existing = this.app.vault.getAbstractFileByPath(path);
      if (existing instanceof TFile) {
        if (existing.extension === "md" || existing.extension === "html") {
          await writeConflictBackup(
            this.app,
            existing.basename,
            "disk version",
            await this.app.vault.cachedRead(existing)
          );
        } else {
          await writeConflictBackupBinary(
            this.app,
            existing.basename,
            "disk version",
            existing.extension,
            await this.app.vault.readBinary(existing)
          );
        }
      }
      const result = await runCompile(this.app, project, config, {
        allowOverwrite: true,
        markers: this.markers(),
        author: this.author(),
        excerpt,
      });
      this.reportCompiled(project, result, excerpt);
    } catch (e) {
      new Notice(t("compile.failed", { error: (e as Error).message }), 8000);
    }
  }

  /** Success notice, plus one for what went wrong on the way: images Word or EPUB
   *  left out, paragraphs that were run together. */
  private reportCompiled(project: Project, result: CompileResult, excerpt?: CompileExcerpt): void {
    const words = countWords(result.wordCountSource);
    new Notice(tp("compile.done", words, { path: result.outputPath }));
    const skipped = result.builtIn?.skippedImages ?? [];
    if (skipped.length) {
      new Notice(t("compile.docx.skippedImages", { list: skipped.join(", ") }), 10000);
    }
    offerLineParagraphs(this.plugin, project, result, (p, config) => this.compile(p, config, excerpt));
  }

  /** Mutate the compile config against its CURRENT stored value (delta write —
   *  never replaces the whole object with the panel's rendered copy). The index
   *  write triggers a store refresh, which re-renders this panel. */
  private update(project: Project, mutate: (cfg: CompileConfig) => void): void {
    const file = this.app.vault.getAbstractFileByPath(project.vaultPath);
    if (file instanceof TFile) {
      this.plugin.selfWrites.mark(file.path);
      void tryFileOp(
        () =>
          updateCompile(this.app, file, this.plugin.settings.defaultCompileFormat, mutate),
        t("compile.saveFailed")
      );
    }
  }

  /** Delta-write the Word options, same current-state rule as {@link update}. */
  private updateDocx(project: Project, mutate: (docx: DocxConfig) => void): void {
    this.update(project, (cfg) => {
      const next: DocxConfig = { ...(cfg.docx ?? {}) };
      mutate(next);
      if (Object.keys(next).length) cfg.docx = next;
      else delete cfg.docx;
    });
  }
}
