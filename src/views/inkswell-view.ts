/**
 * The single Inkswell host view: one tab in the main content area, organized as a
 * phase-centric workspace. A left icon rail switches between goal-bounded
 * destinations (Home · Plan · Write · Track · Revise · Publish); each destination
 * does one job, with depth behind ≤3 sub-tabs. All entry points reuse this one
 * view (the one-tab constraint).
 *
 * The host owns data subscriptions and re-renders the active destination on
 * change; panels are created once and keep their own state across switches.
 */

import { ItemView, Menu, Notice, Platform, TFile, WorkspaceLeaf, setIcon } from "obsidian";
import { isMobileApp, isPhone, renderPhoneRedirect } from "../lib/platform";
import { attachColumnResize } from "./column-widths";
import { commitFocusedField, preserveFocus } from "../lib/focus-preserve";
import { preserveScroll, preserveUi, tagScroller } from "../lib/scroll-preserve";
import { MarkKind } from "../lib/inline-format";
import { KeyboardWatcher } from "./phone/keyboard-watch";
import { createDraft, deleteDraft, renameDraft } from "../projects/draft-actions";
import {
  archivedStoryTitles,
  baseDraft,
  baseDraftFor,
  draftLabel,
  groupIntoStories,
  Story,
  storyArchived,
  storyOf,
} from "../projects/stories";
import { StoryForm, storyForm } from "../serial/form";
import { resolveActive } from "../projects/active-project";
import { groupIntoSeries, orderSeries, orderShelves } from "../series/series";
import { promptText } from "../scenes/scene-actions";
import { openSceneTargets } from "../scenes/word-target-bulk";
import { Project, isMultiScene } from "../projects/types";
import { NewDraftModal } from "./drafts-modal";
import { CodexPanel } from "../codex/codex-panel";
import { AnalysisPanel } from "../insight/analysis-panel";
import { BeatPanel } from "../outliner/beat-panel";
import { OverviewPanel } from "../plan/overview-panel";
import { StructurePanel, StructureView } from "../plan/structure-panel";
import { ProjectStats } from "../projects/project-stats";
import { ProjectStore } from "../projects/project-store";
import { ChecklistPanel } from "./publish/checklist-panel";
import { LaunchPanel } from "./publish/launch-panel";
import { ReleasePanel } from "./publish/release-panel";
import { RunwayPanel } from "../plan/runway-panel";
import { ThreadsPanel } from "../plan/threads-panel";
import { AuditPanel } from "../revisions/audit-panel";
import { RevisionWorkPanel } from "../revisions/work-panel";
import { StatsPanel } from "../stats/stats-view";
import { WritingTracker } from "../tracking/writing-tracker";
import { ExplorerPanel } from "./explorer/explorer-view";
import { CompilePanel } from "./compile-panel";
import { WritePanel, SceneHighlight } from "./write-panel";
import { SearchPanel } from "./search-panel";
import { SceneInspector } from "../scenes/scene-inspector";
import { HelpPanel } from "../help/help-panel";
import { CustomizePanel } from "../customize/customize-panel";
import { addHideItem, attachHideMenu } from "../lib/hide-menu";
import { getLocale, t } from "../i18n";
import { companionForDestination, visibleCompanions } from "../companions/registry";
import { replaceWithCompanion } from "../companions/open";
import { renderHint } from "../help/hint";
import { hintKey } from "../help/help-content";
import { PhoneShell } from "./phone/phone-shell";
import { openMoreSheet } from "./phone/more-sheet";
import {
  DESTINATIONS,
  Destination,
  InkswellMode,
  PHONE_REDIRECTED,
  RAIL_FOOTER_GROUP,
  RailLayout,
  RailSection,
  destinationEnabled,
  enabledSubtabs,
  isDefaultRailLayout,
  moveRailItem,
  nudgeRailItem,
  resolveRailLayout,
  resolveSubtab,
} from "./nav-model";
import type InkswellPlugin from "../../main";

export const VIEW_TYPE_INKSWELL = "inkswell";

// The nav model (destinations, sub-tabs, phone placement/redirects) lives in
// nav-model.ts — ONE declaration drives the rail, bottom bar, and More sheet.
export type { InkswellMode } from "../views/nav-model";

export class InkswellView extends ItemView {
  private plugin: InkswellPlugin;
  private explorer: ExplorerPanel;
  private overview: OverviewPanel;
  private beats: BeatPanel;
  private structure: StructurePanel;
  private codex: CodexPanel;
  private write: WritePanel;
  private stats: StatsPanel;
  private todos: RevisionWorkPanel;
  private audit: AuditPanel;
  private analysis: AnalysisPanel;
  private compile: CompilePanel;
  private checklist: ChecklistPanel;
  private launch: LaunchPanel;
  private release: ReleasePanel;
  private runway: RunwayPanel;
  private threads: ThreadsPanel;
  private search: SearchPanel;
  private help: HelpPanel;
  private customize: CustomizePanel;
  private inspector: SceneInspector;

  private mode: InkswellMode = "home";
  /** Remembered sub-tab per destination. */
  private subtab: Partial<Record<InkswellMode, string>> = {};
  /** Phone-only single-column drill-down target per destination (null = list). */
  private detail: Partial<Record<InkswellMode, string | null>> = {};
  private rail!: HTMLElement;
  /** The layout the rail was last built from (rebuild when settings change it). */
  private railSig = "";
  /** The destination being dragged on the rail (dataTransfer is unreadable in dragover). */
  private railDragId: InkswellMode | null = null;
  private header!: HTMLElement;
  private body!: HTMLElement;
  /** Phone bottom-bar chrome (built once, hidden on wider screens via CSS). */
  private phone = new PhoneShell();
  private inspectorEl: HTMLElement | null = null;
  /** The scene the Home inspector last drew (null = none). */
  private inspectorShows: string | null = null;
  /** Scene the Home inspector tracks. Driven by file-open (authoritative). */
  private activeFile: TFile | null = null;
  private unsubs: Array<() => void> = [];
  /** Set while a body rebuild is deferred because an input is focused. */
  private pendingRender = false;
  /** Scroll Home to the ideas inbox once it's drawn ({@link showIdeas}). */
  private ideasWanted = false;
  /** Timer id for the pending-render safety sweep (0 = none scheduled). */
  private pendingSweep = 0;
  /** Timer id for the mid-click flush retry (0 = none scheduled). Tracked so a
   *  wedged pointerDown (pointerup lost to a drag ending off-window) can't
   *  leave a self-rescheduling 50ms timer running past onClose. */
  private pendingFlush = 0;
  /** Destination the body was last FULLY built for (gates the Write fast path). */
  private renderedMode: InkswellMode | null = null;
  /** The sub-tab bar the body was last FULLY built with (`tabsSignature`). */
  private renderedTabs = "";
  /** True between pointerdown and pointerup — a deferred rebuild must not fire
   *  mid-gesture or it tears down the element a click is landing on. */
  private pointerDown = false;
  /** Shown instead of the app while this view sits in a sidebar (checkSidebar). */
  private sidebarNotice: HTMLElement | null = null;

  constructor(
    leaf: WorkspaceLeaf,
    plugin: InkswellPlugin,
    store: ProjectStore,
    stats: ProjectStats,
    tracker: WritingTracker
  ) {
    super(leaf);
    this.plugin = plugin;
    this.explorer = new ExplorerPanel(this.app, plugin, store, stats, (file) => {
      // Clicking a Home scene drives the Inspector directly — no note is opened,
      // so we set the tracked file ourselves rather than waiting on file-open.
      this.activeFile = file;
      // Phone: the inspector is a drill-down screen, not a side column.
      if (isPhone()) this.pushDetail("home", file.path);
      else this.updateInspector();
    });
    this.overview = new OverviewPanel(this.app, plugin, store, plugin.activeProject);
    this.beats = new BeatPanel(this.app, plugin, store, plugin.activeProject);
    this.structure = new StructurePanel(this.app, plugin, store, plugin.activeProject);
    this.codex = new CodexPanel(this.app, plugin);
    // On phones a codex row tap drills into a single-column detail screen; on
    // wider screens it falls through to the panel's own two-pane update.
    this.codex.onSelect = (path) => {
      if (!isPhone()) return false;
      this.pushDetail("codex", path);
      return true;
    };
    // An "Appears in" scene opens in the Write editor (flashing the first mention),
    // never as a raw note — matching Search / revision-log navigation.
    this.codex.onOpenInWrite = (path, hl) => this.openSceneInWrite(path, hl);
    this.write = new WritePanel(this.app, plugin, store, plugin.sprints);
    this.stats = new StatsPanel(this.app, plugin, tracker, store, stats);
    this.todos = new RevisionWorkPanel(this.app, plugin, store, (path, hl) => this.openSceneInWrite(path, hl), {
      // "Move to log" rewrites a scene: save the editor's text first, and let
      // an editor showing that scene reload (or raise its conflict banner).
      flush: () => this.write.flushPendingSave(),
      changed: (path) => {
        if (this.write.currentScenePath() === path) this.write.handleExternalChange(path);
      },
      beforeWrite: (path) => this.write.expectDeliberateWrite(path),
    });
    this.audit = new AuditPanel(
      this.app,
      store,
      plugin.activeProject,
      (path) => plugin.selfWrites.mark(path),
      (path, hl) => this.openSceneInWrite(path, hl),
      () => plugin.settings.listOverrides
    );
    this.analysis = new AnalysisPanel(this.app, store, plugin.activeProject);
    this.compile = new CompilePanel(this.app, plugin, store);
    this.checklist = new ChecklistPanel(this.app, plugin, store);
    this.launch = new LaunchPanel(this.app, plugin, store);
    this.release = new ReleasePanel(this.app, plugin, store, stats, (path) => this.openSceneInWrite(path));
    this.runway = new RunwayPanel(this.app, plugin, store, stats, (path) => this.openSceneInWrite(path));
    this.threads = new ThreadsPanel(this.app, plugin, store);
    this.search = new SearchPanel(this.app, store, plugin.activeProject, {
      onOpenInWrite: (path, hl) => this.openSceneInWrite(path, hl),
      // Flush the open scene's unsaved text before replace re-reads from disk.
      beforeReplace: () => this.write.flushPendingSave(),
      // Each rewrite is meant: Write must take it even when it matches an
      // earlier version of the scene (not write its own text back, #28).
      beforeWrite: (path) => this.write.expectDeliberateWrite(path),
      // If the editor is bound to a scene that just changed, hand the change to
      // its session: a clean editor reloads in place (lossless); one the user
      // typed into during the replace raises the conflict banner instead of
      // silently discarding their words.
      afterReplace: (changedPaths) => {
        const open = this.write.currentScenePath();
        if (open && changedPaths.includes(open)) this.write.handleExternalChange(open);
      },
      getListOverrides: () => plugin.settings.listOverrides,
    });
    this.help = new HelpPanel(this.app, plugin);
    this.customize = new CustomizePanel(this.app, plugin);
    this.inspector = new SceneInspector(this.app, plugin, store, () => this.write.liveEditor);

    // Re-render the active destination whenever projects, the log, or the active
    // project change. The store also reports WHICH paths changed, so a notify
    // caused purely by our own inline-form writes can be softened (no rebuild
    // under the user's caret).
    this.unsubs.push(store.subscribe((_, changed) => this.renderActive(changed)));
    this.unsubs.push(tracker.onChange(() => this.renderActive()));
    this.unsubs.push(plugin.activeProject.subscribe(() => this.renderActive()));
  }

  getViewType(): string {
    return VIEW_TYPE_INKSWELL;
  }
  getDisplayText(): string {
    return "Inkswell";
  }
  getIcon(): string {
    return "pen-tool";
  }

  async onOpen(): Promise<void> {
    const root = this.contentEl;
    root.empty();
    root.addClass("inkswell-host");

    this.rail = root.createDiv({ cls: "inkswell-rail" });
    this.buildRail();
    this.registerEvent(this.app.workspace.on("layout-change", () => this.checkSidebar()));
    this.app.workspace.onLayoutReady(() => this.checkSidebar());

    // Right of the rail: a persistent header (project selector) above the body.
    // The header lives OUTSIDE the body so renderActive()'s body.empty() never
    // destroys it (and never steals focus from an input the user is editing).
    const main = root.createDiv({ cls: "inkswell-host__main" });
    this.header = main.createDiv({ cls: "inkswell-host__header" });
    this.body = main.createDiv({ cls: "inkswell-host__body" });
    // Phone bottom bar: a sibling AFTER the body (last child of main), so the
    // body's per-render empty() can't tear it down. CSS pins it bottom on phones
    // and hides it (and the rail shows instead) on wider screens.
    this.phone.mount(main, {
      onTab: (mode, subtab) => this.setMode(mode, subtab),
      onMore: (e) =>
        openMoreSheet(
          e,
          (mode, subtab) => this.setMode(mode, subtab),
          () => this.openCapture(),
          this.plugin.settings.disabledFeatures
        ),
    });
    // Keep the bar flush above Obsidian's mobile navbar across orientation /
    // keyboard / safe-area changes.
    this.registerDomEvent(window, "resize", () => {
      if (isPhone()) this.phone.alignAboveNavbar();
    });
    // Deferred-rebuild flush: one delegated focusout on the body (bubbles from
    // every field, present or future) instead of a per-element blur listener a
    // mobile webview could orphan. See renderActive's editing guard.
    this.registerDomEvent(this.body, "focusout", () => {
      window.setTimeout(() => this.flushPendingRender(), 0);
    });
    this.register(() => window.clearTimeout(this.pendingSweep));
    this.register(() => window.clearTimeout(this.pendingFlush));
    // Phone: keep the focused field visible once the soft keyboard settles
    // (the webview doesn't reliably scroll fields inside nested flex columns).
    this.registerDomEvent(this.body, "focusin", (e) => {
      if (!isPhone()) return;
      const t = e.target;
      if (!(t instanceof HTMLElement)) return;
      if (t.tagName !== "INPUT" && t.tagName !== "TEXTAREA" && t.tagName !== "SELECT") return;
      window.setTimeout(() => {
        if (t.isConnected && activeDocument.activeElement === t) {
          t.scrollIntoView({ block: "center" });
        }
      }, 300);
    });
    // Track the soft keyboard: exposes --inkswell-keyboard-inset / is-keyboard-open
    // on the host (CSS hides the bottom bar while typing), and re-measures the
    // navbar lift. Measure twice: once immediately, and again after Obsidian's
    // floating navbar finishes animating back in — measuring mid-animation
    // reads zero overlap and leaves the bar parked under the navbar.
    // Gated on the DEVICE (mobile app), not the layout: the webview is just as
    // keyboard-blind under the "use the full layout" override, and creating the
    // watcher here means flipping that override never needs a view reopen.
    if (isMobileApp()) {
      const keyboard = new KeyboardWatcher();
      this.register(
        keyboard.attach(root, () => {
          this.phone.alignAboveNavbar();
          window.setTimeout(() => this.phone.alignAboveNavbar(), 400);
        })
      );
    }
    // Clicking a Home scene drives the Inspector directly (see the ExplorerPanel
    // callback above). These workspace events keep the Home inspector following
    // the active scene file when you navigate notes *outside* the host: file-open
    // carries the file; active-leaf-change only updates the target when its leaf
    // actually has a file, so focusing the host (which has none) never blanks it.
    // Track pointer-press state (capture phase, so it's set before the focus
    // change that fires blur). A deferred body rebuild checks this so it never
    // runs between a mousedown and its mouseup — which would destroy the click
    // target and swallow the click (it would just "refresh" the view instead).
    this.registerDomEvent(activeDocument, "pointerdown", () => (this.pointerDown = true), {
      capture: true,
    });
    this.registerDomEvent(activeDocument, "pointerup", () => (this.pointerDown = false), {
      capture: true,
    });
    this.registerDomEvent(activeDocument, "pointercancel", () => (this.pointerDown = false), {
      capture: true,
    });

    // Obsidian sends Escape from a view that isn't for browsing files to the
    // last note you had open, so closing a menu with it in Write left Write. Its
    // listener is on the window; ours, on the document, hears the key first.
    // (Not preventDefault: Escape still clears a search box.)
    this.registerDomEvent(this.contentEl.doc, "keydown", (e) => {
      if (e.key === "Escape" && this.app.workspace.getActiveViewOfType(InkswellView) === this) e.stopPropagation();
    });

    this.activeFile = this.app.workspace.getActiveFile();
    this.registerEvent(
      this.app.workspace.on("file-open", (file) => {
        this.activeFile = file;
        this.updateInspector();
      })
    );
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", () => {
        const f = this.app.workspace.getActiveFile();
        if (f) this.activeFile = f;
        this.updateInspector();
      })
    );
    this.renderActive();
  }

  /**
   * Persistent project selector, visible across all destinations. Drafts of one
   * story share a `longform.title`, so the first selector picks the *story*; a
   * second selector appears only when the active story has more than one draft
   * (single-draft stories look exactly as before). A `⋯` menu manages drafts.
   */
  private renderHeader(): void {
    if (!this.header) return;
    this.header.empty();
    const projects = this.plugin.store.getProjects();
    if (projects.length === 0) {
      this.header.createSpan({ cls: "inkswell-stats__muted", text: t("view.header.noProject") });
      return;
    }
    const stories = groupIntoStories(projects);
    const activePath = this.plugin.activeProject.get();
    const activeStory = storyOf(stories, activePath);

    this.header.createSpan({ cls: "inkswell-host__headerlabel", text: t("view.header.project") });
    const sel = this.header.createEl("select", { cls: "dropdown" });
    // "All projects" (empty value) is the unfocused default: Home lists every
    // project. Project-scoped tabs fall back to the first project when nothing
    // specific is selected (see resolveActive).
    sel.createEl("option", { text: t("view.header.allProjects"), value: "" });
    // Grouped by series (membership is story-level → read off each base draft),
    // in book order, so the switcher tells the same story as Home's shelves.
    const addStory = (parent: HTMLElement, story: Story) =>
      parent.createEl("option", { text: story.title, value: story.title });
    const storyFor = (p: Project) => stories.find((s) => s.title === p.draft.title);
    // Archived stories are out of sight — except the active one, which keeps an
    // option (an "Archived" group) so the picker never shows a wrong selection.
    const archived = archivedStoryTitles(projects);
    const grouped = groupIntoSeries(stories.map(baseDraft).filter((p) => !archived.has(p.draft.title)));
    const series = orderSeries(grouped.series, this.plugin.settings.seriesOrder);
    const standalone = grouped.standalone;
    if (series.length === 0) {
      for (const s of stories) if (!archived.has(s.title)) addStory(sel, s);
    } else {
      // Same shelf order as Home, Standalone included (#67).
      for (const shelf of orderShelves(series, standalone.length > 0, this.plugin.settings.seriesOrder)) {
        const og = sel.createEl("optgroup");
        og.label = shelf.kind === "series" ? shelf.series.name : t("view.header.standalone");
        for (const book of shelf.kind === "series" ? shelf.series.books : standalone) {
          const story = storyFor(book);
          if (story) addStory(og, story);
        }
      }
    }
    if (activeStory && archived.has(activeStory.title)) {
      const og = sel.createEl("optgroup");
      og.label = t("view.header.archived");
      addStory(og, activeStory);
    }
    sel.value = activeStory?.title ?? "";
    sel.onchange = () => {
      const story = stories.find((s) => s.title === sel.value);
      // Switching story selects its first draft (or "All projects" → null).
      this.plugin.activeProject.set(story ? story.drafts[0].vaultPath : null);
    };

    // Draft controls only make sense once a specific story is in focus.
    if (!activeStory) return;
    const activeDraft =
      activeStory.drafts.find((d) => d.vaultPath === activePath) ?? activeStory.drafts[0];

    if (activeStory.drafts.length > 1) {
      this.header.createSpan({ cls: "inkswell-host__headerlabel", text: t("view.header.draft") });
      const dsel = this.header.createEl("select", { cls: "dropdown" });
      activeStory.drafts.forEach((d, i) => {
        dsel.createEl("option", { text: draftLabel(d, i), value: d.vaultPath });
      });
      dsel.value = activeDraft.vaultPath;
      dsel.onchange = () => this.plugin.activeProject.set(dsel.value);
    }

    const menuBtn = this.header.createEl("button", {
      cls: "inkswell-host__draftsmenu",
      attr: { "aria-label": t("view.header.actions") },
    });
    menuBtn.type = "button";
    setIcon(menuBtn, "ellipsis");
    menuBtn.onclick = (e) => this.openDraftsMenu(e, activeStory, activeDraft);
  }

  /** Project actions for the active story — rename, export, drafts. The
   *  header shows on every destination, so this is Inkswell's "File" menu. */
  private openDraftsMenu(e: MouseEvent, story: Story, active: Project): void {
    const menu = new Menu();
    menu.addItem((i) =>
      i
        .setTitle(t("view.actions.renameProject"))
        .setIcon("text-cursor-input")
        .onClick(() => this.plugin.renameProject(active))
    );
    menu.addItem((i) =>
      i
        .setTitle(t("view.actions.exportBible"))
        .setIcon("file-output")
        .onClick(() => this.plugin.openStoryBible(active))
    );
    if (isMultiScene(active.draft)) {
      menu.addItem((i) =>
        i
          .setTitle(t("scene.targets.menu"))
          .setIcon("target")
          .onClick(() => openSceneTargets(this.plugin, active))
      );
    }
    const projects = this.plugin.store.getProjects();
    const serial = storyForm(projects, active) === "serial";
    menu.addItem((i) =>
      i
        .setTitle(serial ? t("serial.form.toNovel") : t("serial.form.toSerial"))
        .setIcon(serial ? "book" : "newspaper")
        .onClick(() => void this.plugin.setProjectForm(active, serial ? "novel" : "serial"))
    );
    const archived = storyArchived(projects, active);
    menu.addItem((i) =>
      i
        .setTitle(archived ? t("view.actions.unarchive") : t("view.actions.archive"))
        .setIcon(archived ? "archive-restore" : "archive")
        .onClick(() => void this.plugin.archiveProject(active, !archived))
    );
    menu.addSeparator();
    menu.addItem((i) =>
      i.setTitle(t("view.actions.newDraft")).setIcon("copy-plus").onClick(() => this.newDraftAction(active))
    );
    menu.addItem((i) =>
      i.setTitle(t("view.actions.renameDraft")).setIcon("pencil").onClick(() => this.renameDraftAction(active))
    );
    menu.addItem((i) =>
      i
        .setTitle(t("view.actions.deleteDraft"))
        .setIcon("trash-2")
        .onClick(() => void this.deleteDraftAction(story, active))
    );
    menu.showAtMouseEvent(e);
  }

  private newDraftAction(source: Project): void {
    // Placement anchor: the story's base draft, so a draft created FROM a
    // copied draft still lands in the story's flat Drafts/ folder.
    const anchor = baseDraftFor(this.plugin.store.getProjects(), source);
    new NewDraftModal(
      this.app,
      { title: source.draft.title, isFirstSplit: source.draft.draftTitle == null },
      (res) => {
        if (!res) return;
        void createDraft(this.app, source, anchor, res.newName, res.originalName).then((file) => {
          if (file) this.plugin.activeProject.set(file.path);
        });
      }
    ).open();
  }

  private renameDraftAction(project: Project): void {
    void promptText(this.app, {
      title: t("view.actions.renameDraft"),
      value: project.draft.draftTitle ?? "",
      multiline: false,
      cta: t("common.rename"),
    }).then((name) => {
      if (name == null || !name.trim()) return;
      void renameDraft(this.app, project, name);
    });
  }

  private async deleteDraftAction(story: Story, project: Project): Promise<void> {
    const deleted = await deleteDraft(this.app, project, story.drafts.length <= 1, () =>
      this.plugin.store.getProjects()
    );
    if (!deleted) return;
    const sibling = story.drafts.find((d) => d.vaultPath !== project.vaultPath);
    this.plugin.activeProject.set(sibling ? sibling.vaultPath : null);
  }

  async onClose(): Promise<void> {
    // A field still being typed in saves on blur, and closing the tab by
    // keyboard (Ctrl/Cmd+W) blurs nothing: commit it before the DOM goes.
    this.commitFields();
    this.unsubs.forEach((u) => u());
    this.unsubs = [];
    this.overview.dispose();
    // Await the Write editor's final save — the vault API outlives the view, so
    // even a close-during-typing lands its last write instead of abandoning it.
    await this.write.dispose();
  }

  /** Switch destination (and optionally a sub-tab within it). */
  setMode(mode: InkswellMode, subtab?: string): void {
    if (mode !== this.renderedMode || (subtab && subtab !== this.effectiveSubtab(mode))) this.leaveField();
    this.mode = mode;
    if (subtab) this.subtab[mode] = subtab;
    this.renderActive();
  }

  /**
   * The sub-tab to actually show for `mode`: the remembered one if it's still
   * enabled, else the first enabled tab (so a hidden active tab falls back to a
   * visible core one instead of a blank pane).
   */
  private effectiveSubtab(mode: InkswellMode): string | undefined {
    const dest = DESTINATIONS.find((d) => d.id === mode);
    if (!dest) return undefined;
    return resolveSubtab(dest, this.subtab[mode], this.plugin.settings.disabledFeatures, this.activeForm());
  }

  /** The destination, its shown sub-tab and its enabled sub-tabs, as one comparable string. */
  private tabsSignature(): string {
    const dest = DESTINATIONS.find((d) => d.id === this.mode);
    const ids = dest ? enabledSubtabs(dest, this.plugin.settings.disabledFeatures, this.activeForm()).map((s) => s.id) : [];
    return `${this.mode}:${this.effectiveSubtab(this.mode) ?? ""}:${ids.join(",")}`;
  }

  /** The form of the story the project-scoped tabs show (a serial gets Publish → Release). */
  private activeForm(): StoryForm {
    const projects = this.plugin.store.getProjects();
    const active = resolveActive(projects, this.plugin.activeProject.get());
    return active ? storyForm(projects, active) : "novel";
  }

  /** Deep-link into Customize: select a section (and optional sub-target), then show it. */
  openCustomize(sectionId: string, target?: string): void {
    this.leaveField();
    this.customize.open(sectionId, target);
    this.setMode("customize");
  }

  /** Phone "More → Capture idea" → the shared quick-capture flow. */
  openCapture(): void {
    void this.plugin.quickCaptureIdea();
  }

  /** On Home: leave the open book for All projects and scroll to the ideas inbox. */
  showIdeas(): void {
    this.detail["home"] = null;
    this.ideasWanted = true;
    // Deselecting the book redraws Home; with none selected, do it here.
    if (this.plugin.activeProject.get() === null) this.renderActive();
    else this.plugin.activeProject.set(null);
  }

  /** Phone drill-down: open a single-column detail screen for `mode`. */
  pushDetail(mode: InkswellMode, id: string): void {
    this.leaveField();
    this.detail[mode] = id;
    this.renderActive();
  }

  /** Phone drill-down: return from a detail screen to its list. */
  popDetail(mode: InkswellMode): void {
    this.leaveField();
    this.detail[mode] = null;
    this.renderActive();
  }

  /** Whether a destination shows the "use a larger screen" notice on phones.
   *  Revise is enabled only for its revision-log slice; its other tabs redirect. */
  private isRedirected(mode: InkswellMode): boolean {
    if (PHONE_REDIRECTED.has(mode)) return true;
    // effectiveSubtab (not the raw remembered value) so a remembered subtab
    // that's been disabled or removed can't strand the phone on a redirect.
    if (mode === "revise") return this.effectiveSubtab("revise") !== "todos";
    return false;
  }

  private fileAt(path: string): TFile | null {
    const f = this.app.vault.getAbstractFileByPath(path);
    return f instanceof TFile ? f : null;
  }

  /** A phone drill-down header: a back button + title above the detail screen. */
  private renderPhoneBack(parent: HTMLElement, title: string, onBack: () => void): void {
    const hdr = parent.createDiv({ cls: "inkswell-phonehdr" });
    const back = hdr.createEl("button", { cls: "inkswell-phonehdr__back" });
    back.type = "button";
    setIcon(back, "arrow-left");
    back.setAttribute("aria-label", t("common.back"));
    back.onclick = onBack;
    hdr.createSpan({ cls: "inkswell-phonehdr__title", text: title });
  }

  /** Select a scene in the Write panel and switch to it (cross-panel navigation). */
  openSceneInWrite(path: string, highlight?: SceneHighlight, newIn?: string): void {
    // The scene you're in, asked for again: your cursor stays where it is.
    if (highlight || path !== this.write.currentScenePath()) this.leaveField();
    this.write.selectScene(path, highlight, newIn);
    this.setMode("write");
  }

  /** Show a codex entry in the Codex panel (phones drill into its detail screen). */
  openCodexEntry(path: string): void {
    this.leaveField();
    if (isPhone()) this.detail["codex"] = path;
    else this.codex.setSelected(path);
    this.setMode("codex");
  }

  /** Follow the wikilink under the Write editor's cursor (command / phone path). */
  openLinkAtCursor(): void {
    this.write.openLinkAtCursor();
  }

  /** Create a codex entry from the Write editor's selection (command path). */
  quickCodex(): void {
    this.write.quickCodex();
  }

  /** "Open in sidebar" for a rail destination that has a companion. */
  private addCompanionItem(menu: Menu, dest: InkswellMode): boolean {
    const def = companionForDestination(dest, this.plugin.settings.disabledFeatures);
    if (!def) return false;
    menu.addItem((i) =>
      i
        .setTitle(t("companion.openInSidebar"))
        .setIcon("panel-right")
        .onClick(() => void this.plugin.openCompanion(def.id))
    );
    return true;
  }

  /**
   * The full view doesn't fit a sidebar (seven destinations in ~300px). When it
   * lands in one, show a notice offering to move it back or to open a companion
   * there instead; the app underneath keeps its state.
   */
  private checkSidebar(): void {
    const ws = this.app.workspace;
    const root = this.leaf.getRoot();
    const inSidebar = root === ws.leftSplit || root === ws.rightSplit;
    this.contentEl.toggleClass("is-in-sidebar", inSidebar);
    this.sidebarNotice?.remove();
    this.sidebarNotice = null;
    if (!inSidebar) return;
    const notice = this.contentEl.createDiv({ cls: "inkswell-sidebar-notice" });
    this.sidebarNotice = notice;
    notice.createDiv({ cls: "inkswell-sidebar-notice__title", text: t("companion.notice.title") });
    notice.createDiv({ cls: "inkswell-stats__muted", text: t("companion.notice.body") });
    const move = notice.createEl("button", { cls: "mod-cta", text: t("companion.notice.move") });
    move.onclick = () => {
      const leaf = this.leaf;
      void (async () => {
        const state = leaf.getViewState();
        const target = this.app.workspace.getLeaf("tab");
        await target.setViewState(state);
        leaf.detach();
        await this.app.workspace.revealLeaf(target);
      })();
    };
    for (const def of visibleCompanions(this.plugin.settings.disabledFeatures)) {
      const b = notice.createEl("button", { text: t("companion.notice.open", { name: t(def.labelKey) }) });
      setIcon(b.createSpan({ cls: "inkswell-sidebar-notice__icon" }), def.icon);
      b.onclick = () => void replaceWithCompanion(this.plugin, this.leaf, def.id);
    }
  }

  /** Look up in Codex: peek at the name under Write's cursor (false = none). */
  lookUpAtCursor(): boolean {
    return this.mode === "write" && this.write.lookUpAtCursor();
  }

  /** Write's cursor position on screen, for anchoring a looked-up card. */
  cursorRect(): DOMRect | null {
    return this.mode === "write" ? this.write.cursorRect() : null;
  }

  /** Open Plan → Structure on a specific view (deep link for board/grid commands). */
  openPlanStructure(view: StructureView): void {
    this.leaveField();
    this.structure.setView(view);
    this.setMode("plan", "structure");
  }

  getRevisionPanel(): RevisionWorkPanel {
    return this.todos;
  }

  /** True when Write is active with a live editor (gates the insert-todo command). */
  canInsertTodo(): boolean {
    return this.mode === "write" && this.write.hasEditor();
  }

  /** Open the to-do picker for the active Write editor. */
  insertTodo(): void {
    this.write.promptInsertTodo();
  }

  /** Split the scene in the active Write editor (#54). */
  /** The scene open in Write, if any (the snapshot command). */
  writeScene(): TFile | null {
    return this.write.sceneFile();
  }

  snapshotScene(): void {
    void this.write.snapshotScene();
  }

  splitScene(mode: "cursor" | "selection"): void {
    void this.write.splitScene(mode);
  }

  /** True when Write may show the stream here (not a phone, feature on). */
  canToggleStream(): boolean {
    return this.write.canStream();
  }

  /** Switch Write between one scene at a time and the stream, and show Write. */
  toggleStream(): void {
    this.write.toggleStream();
    if (this.mode !== "write") this.setMode("write");
  }

  /** True when the side column can be shown or hidden right now (Write is up). */
  canToggleSidePanel(): boolean {
    return this.mode === "write" && this.write.canUseSidePanel();
  }

  /** Show or hide Write's side column. */
  toggleSidePanel(): void {
    this.write.toggleSidePanel();
  }

  /** True when Write is the destination showing (gates its layout commands). */
  isWriting(): boolean {
    return this.mode === "write";
  }

  /** Show or hide Write's scene list. */
  toggleSceneList(): void {
    this.write.toggleSceneList();
  }

  /** Enter or leave Write's focus mode. */
  toggleFocus(): void {
    this.write.toggleFocus();
  }

  /** Log a revision decision for the scene open in Write. */
  logDecision(): void {
    this.write.logDecision();
  }

  /** Bring a panel up beside the Write editor (and show Write if it isn't). */
  showSidePanel(id: string): void {
    this.write.showSidePanel(id);
    if (this.mode !== "write") this.setMode("write");
  }

  /** True when Write is showing the stream (gates the chapter-jump commands). */
  isStreaming(): boolean {
    return this.mode === "write" && this.write.isStreaming();
  }

  /** Scroll the stream to the next / previous chapter. */
  jumpChapter(dir: 1 | -1): void {
    this.write.jumpChapter(dir);
  }

  /** Pick a chapter to scroll the stream to. */
  promptJumpToChapter(): void {
    this.write.promptJumpToChapter();
  }

  /** True when Write is active with a live editor (gates the toggle-* commands). */
  canFormat(): boolean {
    return this.mode === "write" && this.write.hasEditor();
  }

  /** Toggle bold / italic / strikethrough in the active Write editor. */
  format(kind: MarkKind): void {
    this.write.toggleMark(kind);
  }

  /** Push changed Write-editor preferences (typewriter, typography) onto a live editor. */
  applyEditorPrefs(): void {
    this.write.applyEditorPrefs();
  }

  /** Save the field being typed in, anywhere in the view (Next up, Plan prose,
   *  Codex, scene fields, beat and audit notes…): inline fields save on blur,
   *  which neither a keyboard quit nor a closing tab fires. The save it starts
   *  is tracked (`settleWrites`). */
  commitFields(): void {
    commitFocusedField(this.contentEl);
  }

  /** Flush unsaved Write-editor text to disk (quit-time safety). The editor
   *  stays live — this only drains the pending save. */
  flushWrites(): Promise<void> {
    return this.write.flushBeforeQuit();
  }

  /** Save the Write editor's pending text now; the editor stays up (a conflict stays with its banner). */
  flushEditor(): Promise<void> {
    return this.write.flushPendingSave();
  }

  /** Force a re-render (e.g. after a settings change). */
  refresh(): void {
    this.renderActive();
  }

  /** Full rebuild that bypasses the Write fast path — used after a feature toggle
   *  so the Write toolbar (e.g. the prompts button) actually re-renders. */
  forceRefresh(): void {
    this.renderedMode = null;
    this.renderActive();
  }

  private renderActive(changed?: ReadonlySet<string>): void {
    if (!this.body || !this.rail || !this.header) return;

    // The header is outside the body and safe to refresh anytime.
    this.renderHeader();

    // Self-write soft path: when every path in this notify was just written by
    // one of our own inline forms (codex profile, scene meta), the active panel
    // triggered it and its editor DOM must be left alone — rebuild it and the
    // focused field is destroyed mid-keystroke (caret to 0; on mobile that
    // reads as text entering backwards). Refresh only what the panel needs.
    // The soft refresh rebuilds panes inside the page scroller; wrap it so a
    // field near the bottom doesn't snap the page to the top (#48).
    // Only while the sub-tabs are the ones on the page: our own write can change
    // them (Change form to serial adds Publish → Release), and then the body
    // shows a sub-tab the soft path would no longer refresh.
    if (changed && this.plugin.selfWrites.coveredBy(changed) && this.tabsSignature() === this.renderedTabs) {
      let handled = false;
      preserveScroll(this.body, () => (handled = this.softRefreshActive()));
      if (handled) return;
    }

    // Don't rebuild the body while the user is typing inside it — that would
    // destroy focus mid-keystroke. Defer the rebuild; the body-level focusout
    // handler (onOpen) flushes it once the field is actually left. Delegated
    // focusout can't be orphaned the way a per-element blur listener could
    // (mobile webviews replace elements under a stuck listener), and each new
    // notify re-evaluates the editing check, so a stale flag can't wedge.
    if (this.isEditingInBody()) {
      this.pendingRender = true;
      // Safety sweep: focus can vanish WITHOUT a focusout (older Chromium and
      // possibly WebKit fire none when the focused element is removed from the
      // DOM; Chromium 142 does), which would strand this deferral until the
      // next notify. Poll cheaply while pending.
      this.schedulePendingSweep();
      return;
    }
    this.pendingRender = false;

    // A destination whose feature was just hidden can't stay the active mode —
    // fall back to Home rather than rendering a hidden surface.
    const disabled = this.plugin.settings.disabledFeatures;
    const current = DESTINATIONS.find((d) => d.id === this.mode);
    if (current && !destinationEnabled(current, disabled)) this.mode = "home";

    // Rail highlight (desktop/tablet) + bottom-bar highlight (phone). The rail
    // is rebuilt only when its arrangement changed (e.g. synced from another
    // device); feature-gated visibility is applied on every render.
    // The signature includes the UI language so Settings → Interface language relabels the rail.
    if (`${getLocale()}:${JSON.stringify(this.railLayout())}` !== this.railSig) this.buildRail();
    this.syncRail();
    if (isPhone()) {
      this.phone.setActive(this.mode);
      this.phone.alignAboveNavbar();
    }

    // Write fast path: when Write is already built and the refresh doesn't
    // change what the editor is bound to, let the panel absorb it in place —
    // a body teardown here would destroy the live CM6 editor (undo history,
    // scroll, cursor) for a background metadata change.
    if (
      this.mode === "write" &&
      this.renderedMode === "write" &&
      !(isPhone() && this.isRedirected("write")) &&
      this.write.update()
    ) {
      return;
    }

    // Leaving Write: capture + flush the live editor BEFORE body.empty()
    // orphans its DOM. Programmatic navigation (openTodos, phone tabs, deep
    // links) doesn't blur the editor, so without this the typed text lived only
    // in a detached EditorView until the next visit — gone on quit/reload.
    if (this.renderedMode === "write" && this.mode !== "write") {
      this.write.flushForNavigation();
    } else if (this.renderedMode === "write") {
      // Rebuilding Write in place: note where the writer is while the editor
      // is still on the page (a detached editor reports no scroll position).
      this.write.notePlace();
    }

    // Safety net for a rebuild that fires while a field is somehow still
    // focused (the guard above depends on activeElement, which mobile webviews
    // report unreliably): carry focus, caret, and un-committed text across.
    // The page scroller is restored too, but only when the rebuild shows the
    // same screen (its tag names mode + sub-tab + drill-down) — navigating
    // elsewhere still lands at the top.
    // Write's focus mode hides the rail and the header: only while Write shows.
    // (Write sets the class itself when it renders or toggles.)
    if (this.mode !== "write") this.contentEl.removeClass("is-write-focus");

    preserveUi(this.body, () => {
      this.renderedMode = this.mode;
      this.renderedTabs = this.tabsSignature();
      this.body.empty();
      this.inspectorEl = null;
      const dest = DESTINATIONS.find((d) => d.id === this.mode);

      // Optional sub-tab bar — suppressed entirely on phones (the bottom bar / More
      // sheet drive navigation; sub-tabs would offer tabs that just redirect).
      const subtabs = dest ? enabledSubtabs(dest, this.plugin.settings.disabledFeatures, this.activeForm()) : [];
      if (subtabs.length > 0 && !isPhone()) {
        const active = this.effectiveSubtab(this.mode);
        const bar = this.body.createDiv({ cls: "inkswell-subtabs" });
        for (const st of subtabs) {
          const b = bar.createEl("button", { cls: "inkswell-subtab", text: st.label });
          b.toggleClass("is-active", st.id === active);
          b.onclick = () => this.setMode(this.mode, st.id);
          // Optional tabs can be hidden in place (turn back on under Customize → Features).
          if (st.feature) attachHideMenu(b, this.plugin, st.feature, st.label);
        }
      }

      // Main row: content + optional Scene Inspector (Home & Write).
      const main = this.body.createDiv({ cls: "inkswell-main" });
      const content = main.createDiv({ cls: "inkswell-content" });
      tagScroller(content, this.contentScrollKey());
      this.renderContent(content);

      // Home shows the host's active-file Inspector as a second column — wide
      // screens only. On phones the inspector is a drill-down screen (renderContent).
      if (this.mode === "home" && !isPhone()) {
        // Drag the divider to widen the details (#84); remembered per device.
        const handle = main.createDiv({ cls: "inkswell-resizer" });
        this.inspectorEl = main.createDiv({ cls: "inkswell-inspector-col" });
        attachColumnResize(handle, this.inspectorEl, main, "home-side", this.app.vault.getName());
        tagScroller(this.inspectorEl, `home-inspector:${this.activeFile?.path ?? ""}`);
        this.updateInspector();
      }
    });

    // After preserveUi, which puts the page back where it was.
    if (this.ideasWanted) {
      this.ideasWanted = false;
      if (this.mode === "home") this.body.querySelector(".inkswell-ideas")?.scrollIntoView({ block: "start" });
    }
  }

  /** Identity of the screen the page scroller shows, so a rebuild restores
   *  its position only when it re-renders that same screen. */
  private contentScrollKey(): string {
    return `content:${this.mode}:${this.effectiveSubtab(this.mode) ?? ""}:${this.detail[this.mode] ?? ""}`;
  }

  // --- Rail ----------------------------------------------------------------
  // Home first, the tools footer pinned to the bottom; between them the writer's
  // two sections (#55), split by one divider, rearranged by dragging (desktop)
  // or the item menu's Move up / Move down (everywhere).

  private railLayout(): RailLayout {
    return resolveRailLayout(this.plugin.settings.railLayout);
  }

  private buildRail(): void {
    const rail = this.rail;
    rail.empty();
    const layout = this.railLayout();
    this.railSig = `${getLocale()}:${JSON.stringify(layout)}`;
    const byId = (id: InkswellMode) => DESTINATIONS.find((d) => d.id === id);
    for (const d of DESTINATIONS.filter((x) => x.group === "hub")) this.railItem(d, null);
    this.railSeparator("upper");
    for (const id of layout.upper) {
      const d = byId(id);
      if (d) this.railItem(d, "upper");
    }
    this.railSeparator("lower");
    for (const id of layout.lower) {
      const d = byId(id);
      if (d) this.railItem(d, "lower");
    }
    // The divider that begins the footer floats it to the bottom (CSS --push).
    rail.createDiv({ cls: "inkswell-rail__separator inkswell-rail__separator--push" });
    for (const d of DESTINATIONS.filter((x) => x.group === RAIL_FOOTER_GROUP)) this.railItem(d, null);
  }

  /** Active/hidden state + the divider, which only shows when both sections
   *  have a visible destination. */
  private syncRail(): void {
    const disabled = this.plugin.settings.disabledFeatures;
    const visible = (id: string | undefined) => {
      const dest = DESTINATIONS.find((d) => d.id === id);
      return !!dest && destinationEnabled(dest, disabled);
    };
    this.rail.querySelectorAll<HTMLElement>(".inkswell-rail__item").forEach((b) => {
      b.toggleClass("is-active", b.dataset.dest === this.mode);
      b.toggleClass("is-hidden", !visible(b.dataset.dest));
    });
    const layout = this.railLayout();
    const divider = this.rail.querySelector<HTMLElement>('.inkswell-rail__separator[data-section="lower"]');
    divider?.toggleClass("is-empty", !(layout.upper.some(visible) && layout.lower.some(visible)));
  }

  /** A section boundary; while arranging, dropping on it puts the item first in `section`. */
  private railSeparator(section: RailSection): void {
    const sep = this.rail.createDiv({ cls: "inkswell-rail__separator" });
    sep.dataset.section = section;
    sep.addEventListener("dragover", (e) => {
      if (!this.railDragId) return;
      e.preventDefault();
      sep.addClass("is-drop-target");
    });
    sep.addEventListener("dragleave", () => sep.removeClass("is-drop-target"));
    sep.addEventListener("drop", (e) => {
      e.preventDefault();
      const id = this.railDragId;
      if (id) this.saveRail(moveRailItem(this.railLayout(), id, section, 0));
    });
  }

  private railItem(dest: Destination, section: RailSection | null): void {
    const item = this.rail.createDiv({ cls: "inkswell-rail__item" });
    setIcon(item.createSpan({ cls: "inkswell-rail__icon" }), dest.icon);
    item.createSpan({ cls: "inkswell-rail__label", text: dest.label });
    item.dataset.dest = dest.id;
    item.setAttribute("aria-label", dest.label);
    item.onclick = () => this.setMode(dest.id);
    if (!section) {
      // Fixed items (Home, the footer) offer Hide when gated by a feature, and
      // Open in sidebar when they have a companion (Home → Scenes).
      if (companionForDestination(dest.id, this.plugin.settings.disabledFeatures)) {
        item.addEventListener("contextmenu", (e) => {
          e.preventDefault();
          const menu = new Menu();
          this.addCompanionItem(menu, dest.id);
          if (dest.feature) {
            menu.addSeparator();
            addHideItem(menu, this.plugin, dest.feature, dest.label);
          }
          menu.showAtMouseEvent(e);
        });
      } else if (dest.feature) {
        attachHideMenu(item, this.plugin, dest.feature, dest.label);
      }
      return;
    }

    // Right-click / long-press: arrange, reset, and (Track) hide in place.
    item.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      const menu = new Menu();
      if (this.addCompanionItem(menu, dest.id)) menu.addSeparator();
      const disabled = this.plugin.settings.disabledFeatures;
      const isVisible = (id: InkswellMode) => {
        const d = DESTINATIONS.find((x) => x.id === id);
        return !!d && destinationEnabled(d, disabled);
      };
      const layout = this.railLayout();
      const steps: [string, string, -1 | 1][] = [
        [t("view.rail.moveUp"), "arrow-up", -1],
        [t("view.rail.moveDown"), "arrow-down", 1],
      ];
      for (const [title, icon, dir] of steps) {
        const next = nudgeRailItem(layout, dest.id, dir, isVisible);
        if (JSON.stringify(next) === JSON.stringify(layout)) continue;
        menu.addItem((i) => i.setTitle(title).setIcon(icon).onClick(() => this.saveRail(next)));
      }
      if (this.plugin.settings.railLayout) {
        menu.addItem((i) =>
          i
            .setTitle(t("view.rail.reset"))
            .setIcon("rotate-ccw")
            .onClick(() => this.saveRail(resolveRailLayout(null)))
        );
      }
      if (dest.feature) {
        menu.addSeparator();
        addHideItem(menu, this.plugin, dest.feature, dest.label);
      }
      menu.showAtMouseEvent(e);
    });

    // Drag to arrange (desktop; touch reaches the same moves through the menu).
    if (Platform.isMobile) return;
    item.draggable = true;
    const clearMarks = () => item.removeClass("is-drop-before", "is-drop-after");
    const after = (e: DragEvent) => {
      const r = item.getBoundingClientRect();
      return e.clientY > r.top + r.height / 2;
    };
    item.addEventListener("dragstart", (e) => {
      this.railDragId = dest.id;
      e.dataTransfer?.setData("text/plain", dest.id);
      if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
      this.rail.addClass("is-arranging");
      item.addClass("is-dragging");
    });
    item.addEventListener("dragend", () => {
      this.railDragId = null;
      this.rail.removeClass("is-arranging");
      item.removeClass("is-dragging");
      this.rail
        .querySelectorAll(".is-drop-before, .is-drop-after, .is-drop-target")
        .forEach((el) => el.removeClass("is-drop-before", "is-drop-after", "is-drop-target"));
    });
    item.addEventListener("dragover", (e) => {
      if (!this.railDragId || this.railDragId === dest.id) return;
      e.preventDefault();
      const a = after(e);
      item.toggleClass("is-drop-after", a);
      item.toggleClass("is-drop-before", !a);
    });
    item.addEventListener("dragleave", clearMarks);
    item.addEventListener("drop", (e) => {
      e.preventDefault();
      const id = this.railDragId;
      if (!id || id === dest.id) return;
      const layout = this.railLayout();
      const list = layout[section].filter((x) => x !== id);
      const at = list.indexOf(dest.id) + (after(e) ? 1 : 0);
      this.saveRail(moveRailItem(layout, id, section, at));
    });
  }

  /** Persist an arrangement (null when it's the shipped one) and redraw the rail. */
  private saveRail(layout: RailLayout): void {
    this.railDragId = null;
    this.plugin.settings.railLayout = isDefaultRailLayout(layout) ? null : layout;
    void this.plugin.saveSettings();
    this.buildRail();
    this.syncRail();
  }

  /** True while an editable field inside the body has focus. */
  private isEditingInBody(): boolean {
    const ae = activeDocument.activeElement as HTMLElement | null;
    return (
      !!ae &&
      this.body.contains(ae) &&
      (ae.tagName === "TEXTAREA" || ae.tagName === "INPUT" || ae.isContentEditable)
    );
  }

  /** Leave the field being typed in, which saves it. For a page someone asked
   *  for: a click leaves the field by itself, a command or hotkey doesn't, and
   *  renderActive would hold the page back until they clicked somewhere. */
  private leaveField(): void {
    if (this.body && this.isEditingInBody()) (activeDocument.activeElement as HTMLElement).blur();
  }

  /** One-shot recheck while a deferred rebuild is pending; reschedules itself
   *  until the deferral resolves. Only runs while pendingRender is set. */
  private schedulePendingSweep(): void {
    if (this.pendingSweep) return;
    this.pendingSweep = window.setTimeout(() => {
      this.pendingSweep = 0;
      if (!this.pendingRender) return;
      if (this.isEditingInBody()) {
        this.schedulePendingSweep();
        return;
      }
      this.flushPendingRender();
    }, 1500);
  }

  /** Flush a deferred rebuild once focus has settled outside any field. Defer
   *  past the tick so tabbing between fields doesn't rebuild in the gap, and
   *  never rebuild mid-click — the click's target would be torn down. */
  private flushPendingRender(): void {
    if (!this.pendingRender) return;
    if (!this.body?.isConnected) return; // view closed while a flush was queued
    if (this.pointerDown) {
      window.clearTimeout(this.pendingFlush);
      this.pendingFlush = window.setTimeout(() => this.flushPendingRender(), 50);
      return;
    }
    if (this.isEditingInBody()) return; // moved to another field; next focusout retries
    this.pendingRender = false;
    this.renderActive();
  }

  /**
   * Targeted refresh for a notify that only reflects the active panel's own
   * writes. Returns true when handled (the focused editor DOM was left alone);
   * false falls through to the normal render path.
   */
  private softRefreshActive(): boolean {
    if (this.renderedMode !== this.mode) return false; // body isn't this panel's DOM
    switch (this.mode) {
      case "codex":
        // Names/aliases/parents show in the list; the detail pane holds the caret.
        this.codex.softRefresh();
        return true;
      case "home": {
        // Refresh the scene list (status badges); the explorer no-ops on a
        // phone detail screen where its container is detached.
        this.explorer.softRefresh();
        // The inspector (side column on desktop, drill-down screen on phone)
        // shows chips/badges the write may have changed — rebuild it with
        // focus preserved so the field being edited keeps caret and text.
        if (this.inspectorEl) {
          preserveFocus(this.inspectorEl, () => this.updateInspector());
        } else if (isPhone() && this.detail["home"]) {
          const host = this.body.querySelector<HTMLElement>(".inkswell-panelhost");
          const file = this.fileAt(this.detail["home"]);
          if (host && file) preserveFocus(host, () => this.inspector.render(host, file));
        }
        return true;
      }
      case "write":
        // The Write fast path already absorbs metadata changes in place.
        return this.write.update();
      case "plan": {
        // Each Plan sub-tab's own writes (all marked as self-writes) re-render
        // that panel in its own container so the scrolling ancestor — and, via
        // preserveUi/preserveFocus, any inner scroller or focused field —
        // survives instead of a full body teardown.
        const sub = this.effectiveSubtab("plan");
        if (sub === "structure") {
          this.structure.softRefresh();
          return true;
        }
        if (sub === "overview") {
          this.overview.softRefresh();
          return true;
        }
        if (sub === "beats") {
          this.beats.softRefresh();
          return true;
        }
        if (sub === "runway") {
          this.runway.softRefresh();
          return true;
        }
        if (sub === "threads") {
          this.threads.softRefresh();
          return true;
        }
        return false;
      }
      case "revise": {
        // Revision log: a decision write from the merged panel — refresh its rows in
        // place (cached marker scan + fresh decisions). Audit: checklist/style/
        // arc writes re-render the panel in place so progress counters update.
        // Anything else (Analysis) has no self-writes of its own — return
        // false so a covered notify still gets a real rebuild instead of being
        // silently swallowed with no refresh at all.
        const sub = this.effectiveSubtab("revise");
        if (sub === "todos") {
          this.todos.softRefresh();
          return true;
        }
        if (sub === "audit") {
          this.audit.softRefresh();
          return true;
        }
        return false;
      }
      case "publish": {
        // Checklist ticks, launch-tracker cells, and compile-config edits all
        // autosave on blur — refresh the sub-panel in place so the long forms
        // keep their scroll position and open sections.
        const sub = this.effectiveSubtab("publish");
        if (sub === "checklist") {
          this.checklist.softRefresh();
          return true;
        }
        if (sub === "launch") {
          this.launch.softRefresh();
          return true;
        }
        if (sub === "release") {
          this.release.softRefresh();
          return true;
        }
        if (sub === "compile") {
          this.compile.softRefresh();
          return true;
        }
        return false;
      }
      case "customize":
        // Template-note writes from the Codex/Scene-template editors are
        // self-marked; refresh the catalog + editor in place, never a teardown.
        this.customize.softRefresh();
        return true;
      default:
        return false;
    }
  }

  /** Re-render the inspector for the active scene file (if the column is shown). */
  private updateInspector(): void {
    const el = this.inspectorEl;
    if (!el) return;
    const shows = this.activeFile?.path ?? null;
    if (shows !== this.inspectorShows) {
      // Another scene: a field typed into for the one shown saves to it first
      // (taking it off the page fires no blur).
      commitFocusedField(el);
      this.inspectorShows = shows;
      this.inspector.render(el, this.activeFile);
    } else {
      // The same scene: the field being typed in keeps its caret and text.
      preserveFocus(el, () => this.inspector.render(el, this.activeFile));
    }
    // Keep the Home scene list highlight in sync with the Inspector.
    this.explorer.setActiveScene(this.activeFile?.path ?? null);
  }

  private renderContent(content: HTMLElement): void {
    // On a phone, heavy multi-pane destinations show a "larger screen" notice
    // instead of a cramped, unusable layout (the "writing companion" scope).
    if (isPhone() && this.isRedirected(this.mode)) {
      const label = DESTINATIONS.find((d) => d.id === this.mode)?.label ?? t("view.redirect.thisView");
      // The link is how a misdetected tablet (#41) finds the override: it flips
      // the same setting as Settings → Layout, and the mutator rebuilds this view.
      renderPhoneRedirect(content, label, () => {
        void this.plugin.setForceTabletLayout(true);
        new Notice(t("view.redirect.fullLayoutOn"));
      });
      return;
    }

    // Phone single-column drill-down (master→detail) for Home and Codex. Validate
    // the stored target (it may have been renamed/deleted) and fall back to the
    // list if it no longer resolves.
    const phone = isPhone();
    const homeFile =
      phone && this.mode === "home" && this.detail["home"]
        ? this.fileAt(this.detail["home"])
        : null;
    if (phone && this.mode === "home" && this.detail["home"] && !homeFile) {
      this.detail["home"] = null;
    }
    let codexDetail = phone && this.mode === "codex" ? this.detail["codex"] ?? null : null;
    if (codexDetail && !this.fileAt(codexDetail)) {
      this.detail["codex"] = null;
      codexDetail = null;
    }

    // A detail screen gets a back header; the list screen gets the contextual tip.
    // (renderHint owns its host so the panel's self-rerender never wipes it.)
    if (homeFile) {
      this.renderPhoneBack(content, homeFile.basename, () => this.popDetail("home"));
    } else if (codexDetail) {
      const entryName = this.fileAt(codexDetail)?.basename ?? t("nav.codex");
      this.renderPhoneBack(content, entryName, () => this.popDetail("codex"));
    } else {
      renderHint(content, this.plugin, hintKey(this.mode, this.effectiveSubtab(this.mode)));
    }

    const panel = content.createDiv({ cls: "inkswell-panelhost" });

    switch (this.mode) {
      case "home":
        if (homeFile) this.inspector.render(panel, homeFile);
        else this.explorer.render(panel);
        break;
      case "plan": {
        const sub = this.effectiveSubtab("plan") ?? "overview";
        if (sub === "beats") this.beats.render(panel);
        else if (sub === "structure") this.structure.render(panel);
        else if (sub === "runway") this.runway.render(panel);
        else if (sub === "threads") this.threads.render(panel);
        else this.overview.render(panel);
        break;
      }
      case "codex":
        if (phone) this.codex.setSelected(codexDetail);
        this.codex.render(panel);
        // Phone: drilled into an entry → CSS hides the list, shows the detail.
        if (codexDetail) panel.addClass("is-codex-detail");
        break;
      case "write":
        this.write.render(panel);
        break;
      case "search":
        this.search.render(panel);
        break;
      case "track":
        this.stats.render(panel);
        break;
      case "revise": {
        const sub = this.effectiveSubtab("revise") ?? "audit";
        if (sub === "analysis") this.analysis.render(panel);
        else if (sub === "todos") this.todos.render(panel);
        else this.audit.render(panel);
        break;
      }
      case "publish": {
        const sub = this.effectiveSubtab("publish") ?? "compile";
        if (sub === "checklist") this.checklist.render(panel);
        else if (sub === "launch") this.launch.render(panel);
        else if (sub === "release") this.release.render(panel);
        else this.compile.render(panel);
        break;
      }
      case "help":
        this.help.render(panel);
        break;
      case "customize":
        this.customize.render(panel);
        break;
    }
  }
}
