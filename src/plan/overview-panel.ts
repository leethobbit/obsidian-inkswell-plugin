/**
 * Plan → Overview: novel-level planning that isn't yet broken into beats/scenes.
 * Short structured fields (logline/theme/genre/audience) persist to the index
 * frontmatter under `inkswell.overview`; long-form prose (synopsis, plot
 * groundwork, 3-act sketch) lives in a dedicated planning note edited via
 * textareas here and openable in the real editor.
 *
 * Autosave fires on `change` (blur), never `input`, so the host's focus-guard
 * (inkswell-view renderActive) never rebuilds the body mid-keystroke.
 */

import { App, EventRef, Menu, Notice, TFile, setIcon } from "obsidian";
import { MessageKey, formatNumber, lowerInSentence, t } from "../i18n";
import { preserveFocus, tagField } from "../lib/focus-preserve";
import { tryFileOp } from "../lib/notify";
import { ActiveProject, resolveActive } from "../projects/active-project";
import { persistOverview } from "../projects/index-writer";
import { ProjectStore } from "../projects/project-store";
import { baseDraftFor } from "../projects/stories";
import { Project, ProjectOverview } from "../projects/types";
import { openScene } from "../scenes/scene-actions";
import { renderEmptyStateAction } from "../views/panel-kit";
import { Arc } from "../serial/arcs";
import { addArcItems, arcLayoutOf, promptNewArc } from "../serial/arc-actions";
import { StoryForm, storyForm } from "../serial/form";
import { readReleaseState } from "../serial/release-data";
import {
  PlanSection,
  ensurePlanningNote,
  findPlanningNote,
  planSectionsFor,
  readSection,
  shownPlanSections,
  writeSection,
} from "./planning-note";
import type InkswellPlugin from "../../main";

/**
 * `label` is English DATA: the story bible writes it into a vault note. The
 * panel shows `labelKey` / `placeholderKey` instead (resolved at render).
 */
export const OVERVIEW_FIELDS: {
  key: keyof ProjectOverview;
  label: string;
  labelKey: MessageKey;
  placeholderKey: MessageKey;
}[] = [
  // i18n-ignore: vault text (story bible field label)
  { key: "logline", label: "Logline", labelKey: "plan.overview.logline", placeholderKey: "plan.overview.logline.placeholder" },
  // i18n-ignore: vault text (story bible field label)
  { key: "theme", label: "Theme", labelKey: "plan.overview.theme", placeholderKey: "plan.overview.theme.placeholder" },
  // i18n-ignore: vault text (story bible field label)
  { key: "genre", label: "Genre", labelKey: "plan.overview.genre", placeholderKey: "plan.overview.genre.placeholder" },
  // i18n-ignore: vault text (story bible field label)
  { key: "audience", label: "Audience", labelKey: "plan.overview.audience", placeholderKey: "plan.overview.audience.placeholder" },
];

/** Display labels for the planning note's sections. The headings themselves
 *  (PLAN_SECTIONS) are written into the note and stay English. */
const SECTION_LABELS: Record<PlanSection, MessageKey> = {
  Synopsis: "plan.overview.section.synopsis",
  "Plot groundwork": "plan.overview.section.plotGroundwork",
  "Act I": "plan.overview.section.act1",
  "Act II": "plan.overview.section.act2",
  "Act III": "plan.overview.section.act3",
  Endgame: "plan.overview.section.endgame",
  "Arc ideas": "plan.overview.section.arcIdeas",
};

/**
 * Per-section get-started prompts shown as textarea placeholders. Kept
 * method-agnostic on purpose — a single open question, not a plot theory the
 * writer has to delete. Sections without an entry fall back to "<heading>…".
 */
const SECTION_PROMPTS: Partial<Record<PlanSection, MessageKey>> = {
  "Plot groundwork": "plan.overview.section.plotGroundwork.placeholder",
  Endgame: "plan.overview.section.endgame.placeholder",
  "Arc ideas": "plan.overview.section.arcIdeas.placeholder",
};

/**
 * One planning-note section box of the current render.
 *  - `shown`: the text Inkswell last put in the box, or saved from it (null
 *    until filled). A box whose value differs holds the writer's unsaved edit,
 *    which a refresh never replaces.
 *  - `line.base`: the note's section text the box's content derives from — the
 *    base its save merges against, so an edit never writes over a change made
 *    elsewhere since (data-safety #29/#36). An unfilled box derives from "".
 *    The box being typed in survives a re-render with its text (preserveFocus),
 *    so its successor shares the same `line` object, and a save still in flight
 *    from the old box moves the new one's base too.
 */
interface SectionBox {
  ta: HTMLTextAreaElement;
  shown: string | null;
  line: { base: string };
}

/** The prose part of the current render. */
interface ProseView {
  project: Project;
  boxes: Map<PlanSection, SectionBox>;
  /** Give sections that hold text but aren't shown yet a box (see renderProse). */
  addFound: (source: string) => void;
  /** A refresh skipped the box being typed in: refresh again when it's left. */
  missed: boolean;
}

export class OverviewPanel {
  private app: App;
  private plugin: InkswellPlugin;
  private store: ProjectStore;
  private active: ActiveProject;
  private container: HTMLElement | null = null;
  private prose: ProseView | null = null;
  /** Section saves run one at a time, each against what the one before wrote. */
  private saving: Promise<void> = Promise.resolve();
  private modifyRef: EventRef;

  constructor(app: App, plugin: InkswellPlugin, store: ProjectStore, active: ActiveProject) {
    this.app = app;
    this.plugin = plugin;
    this.store = store;
    this.active = active;
    // The planning note has no `longform` or `codex` key, so the store never
    // re-renders Overview when it changes elsewhere (Sync, a markdown tab):
    // watch the note itself.
    this.modifyRef = app.vault.on("modify", (file) => {
      if (file instanceof TFile) void this.noteModified(file);
    });
  }

  /** Stop watching the vault (the host's onClose). */
  dispose(): void {
    this.app.vault.offref(this.modifyRef);
  }

  /** Re-render in place after a notify caused by our own field writes (marked
   *  as self-writes), so the host's `.inkswell-content` scroller — and the
   *  field being edited — survive instead of a full body teardown. */
  softRefresh(): void {
    if (this.container?.isConnected) {
      preserveFocus(this.container, () => this.render(this.container as HTMLElement));
    }
  }

  render(container: HTMLElement): void {
    // The section box being typed in, if any: its rebuilt successor keeps its
    // text (preserveFocus) and so its base.
    const typing = [...(this.prose?.boxes ?? [])].find(([, b]) => activeDocument.activeElement === b.ta);
    const carried = typing ? { project: this.prose?.project.vaultPath, heading: typing[0], box: typing[1] } : null;
    this.prose = null;
    this.container = container;
    container.empty();
    container.addClass("inkswell-overview");

    const active = resolveActive(this.store.getProjects(), this.active.get());
    if (!active) {
      renderEmptyStateAction(container, t("plan.overview.noProjects"), [
        { label: t("plan.overview.createProject"), cta: true, onClick: () => this.plugin.newProject() },
      ]);
      return;
    }
    // Overview + planning note are story-level — always read/write the base draft
    // so all drafts of a story share them (matches the Home hero card).
    const project = baseDraftFor(this.store.getProjects(), active);
    const form = storyForm(this.store.getProjects(), active);

    this.renderFields(container, project);
    // A serial's arcs belong to the draft being looked at (per draft, like chapters).
    if (form === "serial") this.renderArcs(container, active);
    this.renderProse(container, project, form, carried);
  }

  /** A serial's arcs, in story order, then the planned ones. */
  private renderArcs(root: HTMLElement, active: Project): void {
    const state = readReleaseState(this.app, this.store.getProjects(), active);
    if (!state) return;
    const sec = root.createDiv({ cls: "inkswell-overview__arcs" });
    const head = sec.createDiv({ cls: "inkswell-overview__prosehead" });
    head.createSpan({ cls: "inkswell-overview__prosetitle", text: t("plan.overview.arcs") });
    const add = head.createEl("button", { text: t("arc.plan") });
    add.type = "button";
    add.setAttribute("aria-label", t("arc.plan.aria"));
    add.onclick = () => promptNewArc(this.plugin, state.project);

    const layout = arcLayoutOf(state.project, state.units);
    const rows: { arc: Arc; range: string }[] = [];
    for (const g of layout.groups) {
      if (!g.arc) continue;
      const from = state.units[g.start].number;
      const to = state.units[g.end - 1].number;
      rows.push({
        arc: g.arc,
        range: from === to ? t("arc.rangeSingle", { from: formatNumber(from) }) : t("arc.range", { from: formatNumber(from), to: formatNumber(to) }),
      });
    }
    for (const arc of [...layout.planned, ...layout.missing]) rows.push({ arc, range: t("arc.state.planned") });
    if (rows.length === 0) {
      sec.createDiv({ cls: "inkswell-stats__muted", text: t("plan.overview.arcs.empty") });
      return;
    }
    const list = sec.createDiv({ cls: "inkswell-overview__arclist" });
    for (const { arc, range } of rows) {
      const row = list.createDiv({ cls: "inkswell-overview__arc" });
      const line = row.createDiv({ cls: "inkswell-overview__arcline" });
      line.createSpan({ cls: "inkswell-overview__arctitle", text: arc.title });
      line.createSpan({ cls: "inkswell-overview__arcrange", text: range });
      const btn = line.createEl("button", { cls: "clickable-icon" });
      btn.type = "button";
      setIcon(btn, "more-horizontal");
      btn.setAttribute("aria-label", t("arc.actions"));
      btn.onclick = (e) => {
        const menu = new Menu();
        addArcItems(menu, this.plugin, state.project, arc);
        menu.showAtMouseEvent(e);
      };
      if (arc.summary) row.createDiv({ cls: "inkswell-overview__arcsummary", text: arc.summary });
    }
  }

  /** Short, single-line fields → inkswell.overview frontmatter. */
  private renderFields(root: HTMLElement, project: Project): void {
    const overview = project.inkswell?.overview ?? {};
    const indexFile = this.indexFile(project);
    const grid = root.createDiv({ cls: "inkswell-overview__fields" });
    for (const f of OVERVIEW_FIELDS) {
      const row = grid.createDiv({ cls: "inkswell-overview__field" });
      row.createDiv({ cls: "inkswell-overview__label", text: t(f.labelKey) });
      const input = row.createEl("input", { type: "text", cls: "inkswell-overview__input" });
      tagField(input, `overview:${f.key}`);
      input.placeholder = t(f.placeholderKey);
      input.value = (overview[f.key] as string) ?? "";
      input.onchange = () => {
        if (indexFile) {
          this.plugin.selfWrites.mark(indexFile.path);
          void tryFileOp(
            () => persistOverview(this.app, indexFile, { [f.key]: input.value.trim() }),
            t("plan.overview.saveFieldFailed", { field: lowerInSentence(t(f.labelKey)) })
          );
        }
      };
    }
  }

  /** Long-form prose → the project's planning note, one textarea per H2 section. */
  private renderProse(
    root: HTMLElement,
    project: Project,
    form: StoryForm,
    carried: { project: string | undefined; heading: PlanSection; box: SectionBox } | null
  ): void {
    const sections = planSectionsFor(form);
    const sec = root.createDiv({ cls: "inkswell-overview__prose" });
    const head = sec.createDiv({ cls: "inkswell-overview__prosehead" });
    head.createSpan({ cls: "inkswell-overview__prosetitle", text: t("plan.overview.planningNote") });
    const open = head.createEl("button", { text: t("plan.overview.openPlanningNote") });
    open.setAttribute("aria-label", t("plan.overview.openPlanningNote.aria"));
    open.onclick = async () => {
      const file = await tryFileOp(async () => {
        const f = await ensurePlanningNote(this.app, project, sections);
        await this.rememberNote(project, f);
        return f;
      }, t("plan.overview.openFailed"));
      if (file) openScene(this.app, file);
    };

    const boxes = new Map<PlanSection, SectionBox>();
    const view: ProseView = { project, boxes, addFound: () => {}, missed: false };
    const addEditor = (heading: PlanSection) => {
      const block = sec.createDiv({ cls: "inkswell-overview__section" });
      const label = t(SECTION_LABELS[heading]);
      block.createDiv({ cls: "inkswell-overview__label", text: label });
      const ta = block.createEl("textarea", { cls: "inkswell-overview__textarea" });
      tagField(ta, `overview:section:${heading}`);
      ta.rows = heading === "Act I" || heading === "Act II" || heading === "Act III" ? 3 : 5;
      const prompt = SECTION_PROMPTS[heading];
      ta.placeholder = prompt ? t(prompt) : t("plan.overview.section.placeholder", { heading: label });
      const kept = carried && carried.project === project.vaultPath && carried.heading === heading ? carried.box : null;
      const box: SectionBox = { ta, shown: kept ? kept.shown : null, line: kept ? kept.line : { base: "" } };
      ta.onchange = () => this.saveSection(project, heading, box, ta.value, sections);
      // The note changed while this box was being typed in: catch the other
      // boxes up once it's left (its own change merges on save).
      ta.onblur = () => {
        if (!view.missed || this.prose !== view) return;
        view.missed = false;
        void this.reload(view);
      };
      boxes.set(heading, box);
    };
    for (const heading of sections) addEditor(heading);

    // Seed textareas from the existing planning note (if any) without blocking
    // render. Sections the form doesn't show but that already hold text (a
    // serial planned with acts before serials had their own sections) get an
    // editor too, so nothing the writer wrote disappears from view.
    view.addFound = (source) => {
      for (const h of shownPlanSections(form, source)) if (!boxes.has(h)) addEditor(h);
    };
    this.prose = view;
    void this.loadProse(view);
  }

  private async loadProse(view: ProseView): Promise<void> {
    const file = findPlanningNote(this.app, view.project);
    if (!file) return; // note not created yet — textareas stay empty
    // Found via fallback (stale pointer after a rename)? Heal the pointer now so
    // later saves and the tracker's classifier agree on which note this is.
    await this.rememberNote(view.project, file);
    await this.reload(view, file);
  }

  /** Re-read the planning note into the current render's boxes. */
  private async reload(view: ProseView, file = findPlanningNote(this.app, view.project)): Promise<void> {
    if (!file) return;
    const source = await this.app.vault.read(file);
    if (this.prose !== view) return; // a newer render reads for itself
    view.addFound(source);
    for (const [heading, box] of view.boxes) {
      // Never under the writer's caret, and never over an edit not saved yet:
      // the box keeps its base, and its save merges with what's there now.
      if (activeDocument.activeElement === box.ta) {
        view.missed = true;
        continue;
      }
      if (box.shown !== null && box.ta.value !== box.shown) continue;
      // An unfilled box the writer typed into before the note was read (a slow
      // read) keeps that text, based on "": its save adds to the section.
      if (box.shown === null && box.ta.value !== "") continue;
      const text = readSection(source, heading);
      box.ta.value = text;
      box.shown = text;
      box.line.base = text;
    }
  }

  /** The planning note changed (Sync, a markdown tab, our own save): catch up. */
  private async noteModified(file: TFile): Promise<void> {
    const view = this.prose;
    if (!view || !this.container?.isConnected) return;
    if (findPlanningNote(this.app, view.project)?.path !== file.path) return;
    await this.reload(view, file);
  }

  /** Queue a section save of `text`, the box's value when it was left. */
  private saveSection(
    project: Project,
    heading: PlanSection,
    box: SectionBox,
    text: string,
    sections: readonly PlanSection[]
  ): void {
    this.saving = this.saving.then(() => this.writeSection(project, heading, box, text, sections));
  }

  private async writeSection(
    project: Project,
    heading: PlanSection,
    box: SectionBox,
    text: string,
    sections: readonly PlanSection[]
  ): Promise<void> {
    // The base is read now, not when the box was left: a save of this box
    // queued before this one moves it (its text was typed on top of that one).
    const base = box.line.base;
    const saved = await tryFileOp(async () => {
      const file = await ensurePlanningNote(this.app, project, sections);
      await this.rememberNote(project, file);
      return writeSection(this.app, file, heading, text, base);
    }, t("plan.overview.saveFailed"));
    if (!saved) return;
    // The box (or its rebuilt successor, which shares `line`) now derives from
    // what the note holds when its text is what was saved, or was typed on top
    // of it. A merge shows in the box unless the writer is back in it, typing:
    // then it keeps the old base and its next save merges again.
    const current = this.prose?.boxes.get(heading);
    const live = current && current.line === box.line ? current : box;
    if (saved.text === text.trim()) {
      box.line.base = saved.text;
      if (live.ta.value === text) live.shown = text;
    } else if (live.ta.value === text && activeDocument.activeElement !== live.ta) {
      live.ta.value = saved.text;
      live.shown = saved.text;
      box.line.base = saved.text;
    }
    if (saved.conflict) {
      new Notice(t("plan.overview.sectionConflict", { section: t(SECTION_LABELS[heading]) }));
    }
  }

  /** Persist the planning-note path the first time we create/use it. */
  private async rememberNote(project: Project, file: TFile): Promise<void> {
    if (project.inkswell?.overview?.planningNote === file.path) return;
    const indexFile = this.indexFile(project);
    if (indexFile) {
      // Mark only the index write — the planning note itself carries no
      // `longform` key, so the store never fingerprints it into a notify.
      this.plugin.selfWrites.mark(indexFile.path);
      await persistOverview(this.app, indexFile, { planningNote: file.path });
    }
  }

  private indexFile(project: Project): TFile | null {
    const f = this.app.vault.getAbstractFileByPath(project.vaultPath);
    return f instanceof TFile ? f : null;
  }
}
