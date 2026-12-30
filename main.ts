/**
 * Inkswell — Obsidian writer's suite. Plugin entry point.
 *
 * Wires the project store, explorer, compile, writing tracker, sprints, goals,
 * stats, and settings. Feature modules live under src/; this file only registers
 * and connects them.
 *
 * Persistence: data.json holds `{ settings, writingLog }`. Per-project config
 * (compile, goals, revisions) lives in the project index's `inkswell` frontmatter.
 */

import {
  MarkdownRenderChild,
  MarkdownRenderer,
  MarkdownView,
  Notice,
  Plugin,
  TFile,
  WorkspaceLeaf,
  normalizePath,
} from "obsidian";
import { runCompile } from "./src/compile/engine";
import { initLocale } from "./src/i18n/detect";
import { t, tp } from "./src/i18n";
import { Series, normalizeSeriesOrder } from "./src/series/series";
import { setSeriesArchived, setStoryArchived } from "./src/projects/archive-actions";
import type { StoryForm } from "./src/serial/form";
import { setStoryForm } from "./src/serial/story-actions";
import { resolveCompileConfig } from "./src/compile/config";
import type { CompileConfig } from "./src/compile/types";
import { offerLineParagraphs } from "./src/views/compile-line-paragraphs";
import { TargetModal } from "./src/goals/target-modal";
import { Idea, newIdeaId } from "./src/ideation/types";
import { baseDraftFor } from "./src/projects/stories";
import { backupPluginData, keepDataCopy, listBackups } from "./src/lib/data-backup";
import { StoredData, isPlainObject, isUsableData } from "./src/lib/stored-data";
import {
  PersistedState,
  RecoveryKind,
  cloneState,
  mergeIdeas,
  mergeRecoveredSession,
  recoveryMayWrite,
} from "./src/lib/recovery-merge";
import { PendingSession, readPending, removePending, writePending } from "./src/lib/pending-session";
import { settleWrites } from "./src/lib/pending-writes";
import { StoredSettings, rememberStored, settingsForSave, storedExtras } from "./src/lib/settings-passthrough";
import { vaultUsesInkswell } from "./src/lib/fresh-install";
import { RestoreSettingsModal } from "./src/settings/restore-settings-modal";
import { MarkKind } from "./src/lib/inline-format";
import { PHONE_BODY_CLASS, isPhone, setForceTabletLayout } from "./src/lib/platform";
import { countWords } from "./src/lib/wordcount";
import { markerSet } from "./src/lib/placeholders";
import { openScene, promptText } from "./src/scenes/scene-actions";
import { openSceneTargets } from "./src/scenes/word-target-bulk";
import { tryFileOp } from "./src/lib/notify";
import { joinPath, sanitizeSegment } from "./src/settings/folders";
import { ActiveProject, resolveActive } from "./src/projects/active-project";
import { NewProjectModal, NewProjectPreset } from "./src/projects/new-project-modal";
import { canImportFile, importVaultFile, startImport } from "./src/import/import-actions";
import type { ImportPreset } from "./src/import/import-modal";
import { seriesForPicker } from "./src/series/series-modal";
import { executeProjectRename } from "./src/projects/rename-project";
import { RenameProjectModal } from "./src/views/rename-project-modal";
import { groupIntoStories, storyArchived, storyDrafts } from "./src/projects/stories";
import { ProjectStats } from "./src/projects/project-stats";
import { ProjectStore } from "./src/projects/project-store";
import { SelfWriteRegistry } from "./src/lib/self-write";
import { Project, isMultiScene } from "./src/projects/types";
import { promptNewScene } from "./src/outliner/create-scene";
import { OutlineWriter } from "./src/outliner/outline-writer";
import { sortProjectByChapter } from "./src/outliner/sort-actions";
import { RevisionModal } from "./src/revisions/revision-modal";
import { FeatureId, featureEnabled } from "./src/features";
import { SNAPSHOT_LANG, linkPathOfSnapshot, readSnapshotMeta } from "./src/snapshots/snapshot-format";
import { PovRenameOffers } from "./src/codex/pov-rename-offer";
import { repairSnapshotLinks } from "./src/snapshots/snapshot-io";
import { takeSnapshot } from "./src/snapshots/snapshot-actions";
import { snapshotDate } from "./src/snapshots/snapshot-modals";
import { getCodexEntities } from "./src/codex/codex-store";
import { addNoteToCodex, canAdoptNote } from "./src/codex/adopt-io";
import {
  allCategories,
  builtinCategories,
  normalizeCategoryOverrides,
  normalizeCustomCategories,
} from "./src/codex/types";
import { normalizeCustomBeatTemplates } from "./src/outliner/custom-templates";
import {
  DEFAULT_SETTINGS,
  InkswellSettings,
  InkswellSettingTab,
  normalizeInterfaceLanguage,
} from "./src/settings/settings";
import { normalizeListOverrides } from "./src/settings/overridable-lists";
import { ChallengeModal } from "./src/goals/challenge-modal";
import { StoryBibleModal } from "./src/plan/story-bible-modal";
import { isDefaultRailLayout, resolveRailLayout } from "./src/views/nav-model";
import {
  ChallengeProgress,
  challengeProgress,
  normalizeChallenge,
  todayTarget,
  windowKeys,
} from "./src/goals/challenge";
import { WelcomeModal } from "./src/help/welcome-modal";
import { SprintController } from "./src/sprints/sprint-controller";
import { SprintModal } from "./src/sprints/sprint-modal";
import { buildClassifierIndex, classifyPath } from "./src/tracking/classify";
import { deviceIdentity } from "./src/tracking/device";
import { LOG_KEY } from "./src/tracking/device-log";
import { LogSync } from "./src/tracking/log-sync";
import {
  WordCategory,
  WritingLogData,
  dateKey,
  emptyLog,
  projectedDayWords,
} from "./src/tracking/types";
import { WritingTracker } from "./src/tracking/writing-tracker";
import { StatusBar } from "./src/views/status-bar";
import { fillTemplate } from "./src/i18n/dom";
import { obsidianSpellcheck } from "./src/views/spelling";
import { CodexLookupModal } from "./src/codex/lookup-modal";
import { Peek, entitiesForScene } from "./src/codex/peek";
import { CodexCompanionView } from "./src/companions/codex-companion";
import { CompanionView } from "./src/companions/companion-view";
import { CompanionPickerModal, openCompanion } from "./src/companions/open";
import { PlanCompanionView } from "./src/companions/plan-companion";
import { COMPANIONS, CompanionId } from "./src/companions/registry";
import { ScenesCompanionView } from "./src/companions/scenes-companion";
import { TodosCompanionView } from "./src/companions/todos-companion";
import { TrackCompanionView } from "./src/companions/track-companion";
import { CurrentScene } from "./src/scenes/current-scene";
import { SIDE_PANELS } from "./src/views/right-panel";
import type { SceneHighlight } from "./src/views/write-panel";
import {
  InkswellMode,
  InkswellView,
  VIEW_TYPE_INKSWELL,
} from "./src/views/inkswell-view";

/** A JSON copy of an ideas list (data.json's shape). */
function cloneIdeas(ideas: readonly Idea[]): Idea[] {
  return JSON.parse(JSON.stringify(ideas)) as Idea[];
}

/** Settings that describe this device, not the vault — kept on external sync. */
const DEVICE_LOCAL_SETTINGS = ["forceTabletLayout", "codexCountMigrated", "cjkCountMigrated"] as const;

/** Defaults merged with stored settings, shapes validated. data.json is
 *  hand-editable and synced, so nothing in it is trusted as-is. */
function readSettings(stored: Partial<InkswellSettings> | undefined): InkswellSettings {
  const settings: InkswellSettings = Object.assign({}, DEFAULT_SETTINGS, stored ?? {});
  // Drop malformed/colliding custom codex types and beat templates before
  // anything renders them.
  settings.categoryOverrides = normalizeCategoryOverrides(settings.categoryOverrides);
  settings.customCategories = normalizeCustomCategories(
    settings.customCategories,
    builtinCategories(settings.categoryOverrides)
  );
  settings.customBeatTemplates = normalizeCustomBeatTemplates(settings.customBeatTemplates);
  settings.listOverrides = normalizeListOverrides(settings.listOverrides);
  settings.challenge = normalizeChallenge(settings.challenge);
  if (settings.railLayout) {
    const rail = resolveRailLayout(settings.railLayout);
    settings.railLayout = isDefaultRailLayout(rail) ? null : rail;
  }
  settings.seriesOrder = normalizeSeriesOrder(settings.seriesOrder);
  settings.authorName = typeof settings.authorName === "string" ? settings.authorName : "";
  settings.authorContact = typeof settings.authorContact === "string" ? settings.authorContact : "";
  if (!["md", "html", "docx", "epub", "pandoc"].includes(settings.defaultCompileFormat)) {
    settings.defaultCompileFormat = "md";
  }
  if (settings.companionSceneTarget !== "tab") settings.companionSceneTarget = "write";
  settings.interfaceLanguage = normalizeInterfaceLanguage(settings.interfaceLanguage);
  return settings;
}

export default class InkswellPlugin extends Plugin {
  settings: InkswellSettings = DEFAULT_SETTINGS;
  writingLog: WritingLogData = emptyLog();
  ideas: Idea[] = [];
  activeProject: ActiveProject = new ActiveProject();
  /** The scene being written (Write, or a scene open in a normal tab); the
   *  sidebar companions follow it. */
  currentScene: CurrentScene = new CurrentScene();
  /** The one Codex peek (Ctrl/Cmd-hover in Write, chips, Look up in Codex). */
  peek!: Peek;
  /** Paths the plugin's own inline forms just wrote — lets the view soften the
   *  store notify those writes produce instead of rebuilding the focused field. */
  selfWrites: SelfWriteRegistry = new SelfWriteRegistry();
  /** Every outline edit (Structure, the Scenes companion) goes through this queue. */
  outlineWriter!: OutlineWriter;
  /** Type the last Quick Codex entry was created as — the next dialog defaults
   *  to it. Session-only on purpose (not worth a settings key). */
  lastQuickCodexType: string | null = null;
  store!: ProjectStore;
  stats!: ProjectStats;
  tracker!: WritingTracker;
  sprints!: SprintController;
  logSync!: LogSync;
  private statusBar: StatusBar | null = null;

  async onload(): Promise<void> {
    // UI language first: everything that renders text reads it (Obsidian
    // restarts on its own language change). Resolved again once settings load,
    // in case the writer picked a language in Settings → Interface language.
    initLocale();
    await this.loadPersisted();
    // Running on a backup: keep checking for the real data.json (a sync tool
    // may deliver it any moment, without Obsidian reporting a change). persist()
    // folds this session into it as soon as it reads; until then it holds.
    if (this.recovery) {
      this.registerInterval(
        window.setInterval(() => {
          if (this.recovery) void this.persist();
        }, 5000)
      );
    }
    if (this.settings.interfaceLanguage !== "auto") initLocale(this.settings.interfaceLanguage);
    // Phone layout keys on our own body class (not Obsidian's is-phone) so the
    // "use the full layout" override can flip it. Must not outlive the plugin.
    this.applyFormFactor();
    this.register(() => document.body.removeClass(PHONE_BODY_CLASS));
    // Daily rolling backup of data.json (settings, writing log, sprints,
    // ideas) — File Recovery never sees files outside the vault, so this is
    // that data's only safety net. Runs right after load so it captures the
    // pre-session state, before anything this session writes.
    if (this.manifest.dir) void backupPluginData(this.app, this.manifest.dir);

    this.store = new ProjectStore(this.app);
    this.outlineWriter = new OutlineWriter(this.app, this.store, (p) => this.selfWrites.mark(p));
    this.register(() => this.outlineWriter.dispose());
    this.stats = new ProjectStats(this.app);

    // Word-attribution classifier: prebuilt path index (refreshed on every
    // project-list change) + a per-call codex frontmatter check. Codex
    // membership is the `codex:` key, never a folder.
    let classifierIndex = buildClassifierIndex([]);
    const classify = (path: string): WordCategory | null => {
      const file = this.app.vault.getAbstractFileByPath(path);
      const fm =
        file instanceof TFile
          ? this.app.metadataCache.getFileCache(file)?.frontmatter
          : undefined;
      // A device's writing-log note is machine-written churn — never words.
      if (typeof fm?.[LOG_KEY] === "string") return null;
      const codexKey: unknown = fm?.["codex"];
      const isCodex = typeof codexKey === "string" && codexKey.trim() !== "";
      return classifyPath(path, classifierIndex, isCodex);
    };

    this.tracker = new WritingTracker(
      this.app,
      this.writingLog,
      () => void this.persist(),
      classify,
      () => new Set(this.settings.excludedFromGoals)
    );
    this.sprints = new SprintController(this.tracker, this.writingLog, () =>
      void this.persist()
    );
    // Cross-device history (opt-in): mirrors this device's log to a vault note
    // and merges the other devices' notes into the tracker's read view.
    this.logSync = new LogSync({
      app: this.app,
      identity: deviceIdentity(this.app.vault.getName()),
      log: this.writingLog,
      tracker: this.tracker,
      folder: () => joinPath(this.settings.baseFolder, "Writing log"),
      markSelfWrite: (p) => this.selfWrites.mark(p),
      paused: () => this.recovery !== null,
      recovered: () => void this.persist(),
    });
    this.addChild(this.store);
    this.addChild(this.tracker);
    this.addChild(this.sprints);
    this.addChild(this.logSync);

    // Fires immediately and on every fingerprint change (scene add/rename,
    // project create, planning-pointer / compile-config edits via index mtime).
    // After each rebuild, warm baselines for in-scope files that never got one
    // — otherwise the first tracked edit of a pre-existing note is swallowed
    // as its baseline and those words never count. Warm-up only reads files
    // WITHOUT a baseline, so steady-state passes are free.
    this.register(
      this.store.subscribe((projects) => {
        classifierIndex = buildClassifierIndex(projects);
        void this.tracker.warmBaselines([
          ...classifierIndex.scenePaths,
          ...classifierIndex.planningPaths,
          ...classifierIndex.indexPaths,
        ]);
      })
    );

    // Persist the active project whenever it changes (survives restart).
    this.register(this.activeProject.subscribe(() => void this.persist()));

    // Quit-time flush: Obsidian awaits these tasks before the window closes, so
    // the Write editor's unsaved prose, an in-flight sprint, the tracker's
    // debounced log save, and the data.json chain all land instead of being
    // abandoned mid-write. (View onClose isn't reliably awaited on quit.)
    this.registerEvent(
      this.app.workspace.on("quit", (tasks) => {
        tasks.add(() => this.flushAllPending());
      })
    );

    // "Add to Codex as…" on a note the writer already has: membership is the
    // `codex` property, so the note stays where it is (Reddit, 2026-12).
    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) => {
        if (!(file instanceof TFile) || !this.canAddToCodex(file)) return;
        menu.addItem((item) =>
          item
            .setTitle(t("codex.adopt.menu"))
            .setIcon("book-marked")
            .onClick(() => void this.addToCodex(file))
        );
      })
    );

    // "Import as a new Inkswell book…" on a manuscript already in the vault.
    // The surest way in on iOS, where the system picker can be awkward.
    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) => {
        if (!(file instanceof TFile) || !canImportFile(this, file)) return;
        menu.addItem((item) =>
          item
            .setTitle(t("import.fileMenu"))
            .setIcon("file-input")
            .onClick(() => void importVaultFile(this, file))
        );
      })
    );

    this.registerSnapshots();

    // A renamed Codex entry: its POV scenes hold the name as text (#110).
    const povOffers = new PovRenameOffers(this);
    this.register(() => povOffers.dispose());
    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        if (file instanceof TFile) povOffers.noteRenamed(file, oldPath);
      })
    );

    this.registerView(
      VIEW_TYPE_INKSWELL,
      (leaf) => new InkswellView(leaf, this, this.store, this.stats, this.tracker)
    );
    // Wikilinks in the Write editor emit `hover-link` so the Page Preview core
    // plugin can show its popover (Mod-hover by default, like source mode).
    this.registerHoverLinkSource("inkswell-write", {
      display: t("app.hoverSource"),
      defaultMod: true,
    });

    // Sidebar companions: one view type each, read-only views beside your
    // writing (never a scene editor — AGENTS.md "Single host view").
    this.peek = new Peek(this.app, this);
    this.register(() => this.peek.close());
    const companionViews: Record<CompanionId, (leaf: WorkspaceLeaf) => CompanionView> = {
      codex: (leaf) => new CodexCompanionView(leaf, this),
      plan: (leaf) => new PlanCompanionView(leaf, this),
      scenes: (leaf) => new ScenesCompanionView(leaf, this),
      track: (leaf) => new TrackCompanionView(leaf, this),
      todos: (leaf) => new TodosCompanionView(leaf, this),
    };
    for (const def of COMPANIONS) this.registerView(def.viewType, companionViews[def.id]);

    this.addRibbonIcon("pen-tool", t("app.ribbon"), () => this.openProjects());

    // Status bar: today's words / sprint countdown; click → stats.
    const statusEl = this.addStatusBarItem();
    this.statusBar = new StatusBar(
      statusEl,
      this.tracker,
      this.sprints,
      () => this.settings.dailyWordGoal,
      () => void this.openStats(),
      () => featureEnabled(this.settings.disabledFeatures, "tracking"),
      () => this.challengeProgress()
    );
    this.register(() => this.statusBar?.destroy());

    this.registerCommands();
    this.addSettingTab(new InkswellSettingTab(this.app, this));

    // One-time welcome, once the workspace is ready (so the modal isn't fighting
    // Obsidian's own startup UI). The modal sets `welcomeSeen` on close.
    this.app.workspace.onLayoutReady(() => {
      this.trackCurrentScene();
      // The metadata cache is populated by now — safe to discover log notes.
      this.logSync.setEnabled(this.settings.syncWritingHistory);

      // No file and no backup at load: a new install, or a file on its way (#14)?
      // Then: still on a backup or held (the real file didn't turn up yet)?
      void this.settleFreshStart().then(() => {
        this.showRecoveryNotice();
        if (!this.settings.welcomeSeen && !this.recovery?.fresh) new WelcomeModal(this.app, this).open();
      });

      // Codex counting includes frontmatter (profile prose). One-time: rebuild
      // codex baselines computed under the old body-only rule, then warm any
      // codex notes that never got a baseline (both cache-read only).
      const codexPaths = () =>
        getCodexEntities(this.app).map((e) => e.path);
      if (!this.settings.codexCountMigrated) {
        this.settings.codexCountMigrated = true;
        void this.tracker
          .rebaseline(codexPaths())
          .then(() => this.persist());
      }
      void this.tracker.warmBaselines(codexPaths());

      // Counting became CJK-aware (each Han/kana/Hangul grapheme = one word).
      // One-time: rebuild ALL baselines under the new rule so a CJK note's
      // next edit doesn't emit a phantom whole-file delta. English baselines
      // recompute to the same value. History is left as-is (old text is gone).
      if (!this.settings.cjkCountMigrated) {
        this.settings.cjkCountMigrated = true;
        void this.tracker
          .rebaseline(Object.keys(this.writingLog.baselines))
          .then(() => this.persist());
      }

      // One-time upgrade notice: goals stopped counting non-project notes.
      // Only shown to installs with existing history — fresh installs just get
      // the new behavior. The flag is set either way so this never re-checks.
      if (!this.settings.categoryNoticeSeen) {
        if (Object.keys(this.writingLog.daily).length > 0) {
          new Notice(t("app.categoryNotice"), 10000);
        }
        this.settings.categoryNoticeSeen = true;
        void this.persist();
      }
    });
  }

  private registerCommands(): void {
    this.addCommand({
      id: "open-explorer",
      name: t("app.command.openProjects"),
      callback: () => this.openProjects(),
    });
    this.addCommand({
      id: "new-project",
      name: t("app.command.newProject"),
      callback: () => this.newProject(),
    });
    this.addCommand({
      id: "import-book",
      name: t("import.command"),
      callback: () => void startImport(this),
    });
    this.addCommand({
      id: "rename-project",
      name: t("app.command.renameProject"),
      checkCallback: (checking) => {
        const project = resolveActive(this.store.getProjects(), this.activeProject.get());
        if (!project) return false;
        if (!checking) this.renameProject(project);
        return true;
      },
    });
    // Two commands, not one toggle: a command's name can't change, so each says
    // exactly what it does. Both act on the EXPLICIT selection only — never the
    // resolveActive fallback, which would archive whatever happens to be first.
    this.addCommand({
      id: "archive-project",
      name: t("app.command.archiveProject"),
      checkCallback: (checking) => {
        const project = this.store.getProject(this.activeProject.get() ?? "");
        if (!project || storyArchived(this.store.getProjects(), project)) return false;
        if (!checking) void this.archiveProject(project, true);
        return true;
      },
    });
    this.addCommand({
      id: "unarchive-project",
      name: t("app.command.unarchiveProject"),
      checkCallback: (checking) => {
        const project = this.store.getProject(this.activeProject.get() ?? "");
        if (!project || !storyArchived(this.store.getProjects(), project)) return false;
        if (!checking) void this.archiveProject(project, false);
        return true;
      },
    });
    this.addCommand({
      id: "set-up-writing-challenge",
      name: t("app.command.setUpChallenge"),
      checkCallback: (checking) =>
        this.featureCommand(checking, "tracking", () => this.openChallengeModal()),
    });
    this.addCommand({
      id: "export-story-bible",
      name: t("app.command.exportStoryBible"),
      checkCallback: (checking) => {
        const project = resolveActive(this.store.getProjects(), this.activeProject.get());
        if (!project) return false;
        if (!checking) this.openStoryBible(project);
        return true;
      },
    });
    this.addCommand({
      id: "new-scene",
      name: t("app.command.newScene"),
      checkCallback: (checking) => {
        const project = resolveActive(this.store.getProjects(), this.activeProject.get());
        if (!project || !isMultiScene(project.draft)) return false;
        if (!checking) {
          promptNewScene(this.app, this.store, this.settings, project, {
            onCreated: (file) => this.openSceneInWrite(file.path, undefined, project.vaultPath),
          });
        }
        return true;
      },
    });
    this.addCommand({
      id: "sort-scenes-by-chapter",
      name: t("app.command.sortByChapter"),
      checkCallback: (checking) => {
        const project = resolveActive(this.store.getProjects(), this.activeProject.get());
        if (!project || !isMultiScene(project.draft)) return false;
        if (!checking) void sortProjectByChapter(this.app, this, project);
        return true;
      },
    });
    this.addCommand({
      id: "open-beats",
      name: t("app.command.openBeats"),
      checkCallback: (checking) =>
        this.featureCommand(checking, "beats", () => void this.openBeats()),
    });
    this.addCommand({
      id: "open-board",
      name: t("app.command.openBoard"),
      checkCallback: (checking) =>
        this.featureCommand(checking, "board", () => void this.openBoard()),
    });
    this.addCommand({
      id: "open-plot-grid",
      name: t("app.command.openPlotGrid"),
      checkCallback: (checking) =>
        this.featureCommand(checking, "plot-grid", () => void this.openPlotGrid()),
    });
    this.addCommand({
      id: "open-codex",
      name: t("app.command.openCodex"),
      callback: () => this.openCodex(),
    });
    this.addCommand({
      id: "open-write",
      name: t("app.command.openWrite"),
      callback: () => this.openWrite(),
    });
    this.addCommand({
      id: "open-stats",
      name: t("app.command.openStats"),
      checkCallback: (checking) =>
        this.featureCommand(checking, "tracking", () => void this.openStats()),
    });
    this.addCommand({
      id: "open-compile",
      name: t("app.command.openCompile"),
      callback: () => this.openCompile(),
    });
    this.addCommand({
      id: "compile-active-project",
      name: t("app.command.compileActive"),
      callback: () => void this.compileActiveProject(),
    });
    this.addCommand({
      id: "search-scenes",
      name: t("app.command.searchScenes"),
      callback: () => this.openSearch(),
    });
    // Sidebar companions + the Codex peek.
    this.addCommand({
      id: "open-companion",
      name: t("companion.command.pick"),
      callback: () => new CompanionPickerModal(this.app, this).open(),
    });
    for (const def of COMPANIONS) {
      this.addCommand({
        id: `open-companion-${def.id}`,
        name: t("companion.command.open", { name: t(def.labelKey) }),
        checkCallback: (checking) => {
          if (def.feature && !featureEnabled(this.settings.disabledFeatures, def.feature)) return false;
          if (!checking) void this.openCompanion(def.id);
          return true;
        },
      });
    }
    this.addCommand({
      id: "look-up-in-codex",
      name: t("peek.lookUp"),
      callback: () => this.lookUpInCodex(),
    });
    // Write's side column: hide/show it, or bring one panel up beside the
    // editor (also opens Write). No default hotkeys, per house rule.
    this.addCommand({
      id: "toggle-write-side-panel",
      name: t("write.side.command.toggle"),
      checkCallback: (checking) => {
        const view = this.inkswellView();
        if (!view || !view.canToggleSidePanel()) return false;
        if (!checking) view.toggleSidePanel();
        return true;
      },
    });
    const layoutCommands: { id: string; name: string; run: (v: InkswellView) => void }[] = [
      { id: "toggle-write-scene-list", name: t("write.nav.command"), run: (v) => v.toggleSceneList() },
      { id: "toggle-write-focus", name: t("write.focus.command"), run: (v) => v.toggleFocus() },
    ];
    for (const { id, name, run } of layoutCommands) {
      this.addCommand({
        id,
        name,
        checkCallback: (checking) => {
          const view = this.inkswellView();
          if (!view || !view.isWriting()) return false;
          if (!checking) run(view);
          return true;
        },
      });
    }
    for (const panel of SIDE_PANELS) {
      this.addCommand({
        id: `write-side-panel-${panel.id}`,
        name: t("write.side.command.show", { name: t(panel.nameKey) }),
        checkCallback: (checking) => {
          if (isPhone()) return false; // no side column on phones
          if (checking) return true;
          // Already in Inkswell: act in place, so the editor keeps the caret.
          // Otherwise open (or reveal) Inkswell on Write first.
          const view = this.app.workspace.getActiveViewOfType(InkswellView);
          if (view) view.showSidePanel(panel.id);
          else void this.openInkswell("write", (v) => v.showSidePanel(panel.id));
          return true;
        },
      });
    }
    this.addCommand({
      id: "insert-todo",
      name: t("app.command.insertTodo"),
      checkCallback: (checking) => {
        const view = this.inkswellView();
        if (!view || !view.canInsertTodo()) return false;
        if (!checking) view.insertTodo();
        return true;
      },
    });
    // Formatting toggles for Inkswell's own Write editor. Obsidian's
    // editor:toggle-bold/italic need a MarkdownView and never reach it; Mod-b /
    // Mod-i are bound inside the editor, and these commands exist so the actions
    // are in the palette and rebindable under Settings → Hotkeys (no defaults —
    // they'd collide with the core editor's).
    const formatCommands: { id: string; name: string; kind: MarkKind }[] = [
      { id: "toggle-bold", name: t("app.command.toggleBold"), kind: "bold" },
      { id: "toggle-italic", name: t("app.command.toggleItalic"), kind: "italic" },
      { id: "toggle-strikethrough", name: t("app.command.toggleStrikethrough"), kind: "strike" },
    ];
    for (const { id, name, kind } of formatCommands) {
      this.addCommand({
        id,
        name,
        checkCallback: (checking) => {
          const view = this.inkswellView();
          if (!view || !view.canFormat()) return false;
          if (!checking) view.format(kind);
          return true;
        },
      });
    }
    this.addCommand({
      id: "split-scene",
      name: t("app.command.splitScene"),
      checkCallback: (checking) => {
        const view = this.inkswellView();
        if (!view || !view.canFormat()) return false;
        if (!checking) view.splitScene("cursor");
        return true;
      },
    });
    // Write → Stream: the toggle (also opens Write), and chapter jumps while it's showing.
    this.addCommand({
      id: "toggle-scene-stream",
      name: t("app.command.toggleStream"),
      checkCallback: (checking) => {
        const view = this.inkswellView();
        if (!view || !view.canToggleStream()) return false;
        if (!checking) view.toggleStream();
        return true;
      },
    });
    const chapterCommands: { id: string; name: string; run: (v: InkswellView) => void }[] = [
      { id: "stream-jump-to-chapter", name: t("app.command.jumpToChapter"), run: (v) => v.promptJumpToChapter() },
      { id: "stream-next-chapter", name: t("app.command.nextChapter"), run: (v) => v.jumpChapter(1) },
      { id: "stream-previous-chapter", name: t("app.command.previousChapter"), run: (v) => v.jumpChapter(-1) },
    ];
    for (const { id, name, run } of chapterCommands) {
      this.addCommand({
        id,
        name,
        checkCallback: (checking) => {
          const view = this.inkswellView();
          if (!view || !view.isStreaming()) return false;
          if (!checking) run(view);
          return true;
        },
      });
    }
    this.addCommand({
      id: "move-selection-to-new-scene",
      name: t("app.command.moveSelection"),
      checkCallback: (checking) => {
        const view = this.inkswellView();
        if (!view || !view.canFormat()) return false;
        if (!checking) view.splitScene("selection");
        return true;
      },
    });
    this.addCommand({
      id: "quick-codex",
      name: t("app.command.quickCodex"),
      checkCallback: (checking) => {
        const view = this.inkswellView();
        if (!view || !view.canFormat()) return false;
        if (!checking) view.quickCodex();
        return true;
      },
    });
    this.addCommand({
      id: "open-link-at-cursor",
      name: t("app.command.openLink"),
      checkCallback: (checking) => {
        const view = this.inkswellView();
        if (!view || !view.canFormat()) return false;
        if (!checking) view.openLinkAtCursor();
        return true;
      },
    });
    // Flips the persisted setting (so it's meaningful without an open editor)
    // and pushes it onto a live editor. No default hotkey, per house rule.
    this.addCommand({
      id: "toggle-typewriter",
      name: t("app.command.toggleTypewriter"),
      callback: () => {
        this.settings.typewriterMode = !this.settings.typewriterMode;
        void this.saveSettings();
        this.applyEditorPrefs();
        new Notice(this.settings.typewriterMode ? t("app.typewriterOn") : t("app.typewriterOff"));
      },
    });
    this.addCommand({
      id: "toggle-spellcheck",
      name: t("app.command.toggleSpellcheck"),
      callback: () => {
        this.settings.spellcheck = !this.settings.spellcheck;
        void this.saveSettings();
        this.applyEditorPrefs();
        // On here but off in Obsidian shows no underlines: say why.
        if (this.settings.spellcheck && !obsidianSpellcheck(this.app)) new Notice(t("app.spellcheckBlocked"));
        else new Notice(this.settings.spellcheck ? t("app.spellcheckOn") : t("app.spellcheckOff"));
      },
    });
    // Sprints belong to the "tracking" feature: hidden with it. End/cancel stay
    // reachable while a sprint is actually running so one can't get stranded.
    this.addCommand({
      id: "start-sprint",
      name: t("app.command.startSprint"),
      checkCallback: (checking) =>
        this.featureCommand(checking, "tracking", () => this.startSprint()),
    });
    this.addCommand({
      id: "end-sprint",
      name: t("app.command.endSprint"),
      checkCallback: (checking) => {
        if (!this.sprints.isActive()) return false;
        if (!checking) this.sprints.finish();
        return true;
      },
    });
    this.addCommand({
      id: "cancel-sprint",
      name: t("app.command.cancelSprint"),
      checkCallback: (checking) => {
        if (!this.sprints.isActive()) return false;
        if (!checking) this.sprints.cancel();
        return true;
      },
    });
    this.addCommand({
      id: "set-word-target",
      name: t("app.command.setWordTarget"),
      callback: () =>
        this.withActiveProject((p) =>
          // Goals are story-level: write the BASE draft, like the Home hero
          // card — writing the active copy would silently change nothing the
          // progress views read.
          new TargetModal(
            this.app,
            baseDraftFor(this.store.getProjects(), p),
            (path) => this.selfWrites.mark(path)
          ).open()
        ),
    });
    this.addCommand({
      id: "set-scene-word-targets",
      name: t("app.command.setSceneTargets"),
      callback: () => this.withActiveProject((p) => openSceneTargets(this, p)),
    });
    this.addCommand({
      id: "log-revision",
      name: t("app.command.logRevision"),
      // Works from both writing surfaces: Inkswell's own Write editor (which an
      // `editorCallback` never reaches) and a scene open in a regular tab.
      checkCallback: (checking) => {
        const view = this.app.workspace.getActiveViewOfType(InkswellView);
        if (view?.canFormat()) {
          if (!checking) view.logDecision();
          return true;
        }
        const md = this.app.workspace.getActiveViewOfType(MarkdownView);
        const file = md?.file;
        if (!md || !file) return false;
        if (checking) return true;
        const project = this.projectForPath(file.path);
        if (!project) {
          new Notice(t("app.notInProject"));
          return true;
        }
        const scene = project.scenes.find((s) => s.path === file.path)?.title ?? null;
        new RevisionModal(this.app, project, scene, md.editor.getSelection()).open();
        return true;
      },
    });
    // The one way to the revision log (Revise → Revision log): what's left to
    // revise, focused on the active file's project when there is one.
    this.addCommand({
      id: "open-revisions",
      name: t("app.command.openRevisions"),
      callback: () => this.openRevisions(),
    });
    this.addCommand({
      id: "open-analysis",
      name: t("app.command.openAnalysis"),
      checkCallback: (checking) =>
        this.featureCommand(checking, "analysis", () => void this.openAnalysis()),
    });
    this.addCommand({
      id: "open-help",
      name: t("app.command.openHelp"),
      callback: () => this.openHelp(),
    });
    this.addCommand({
      id: "open-customize",
      name: t("app.command.openCustomize"),
      callback: () => void this.openCustomize(),
    });
    // Kept under its old id so users' hotkeys survive; lands on the Features section.
    this.addCommand({
      id: "restore-settings-from-backup",
      name: t("app.command.restoreSettings"),
      callback: () => void this.restoreSettingsFromBackup(),
    });
    this.addCommand({
      id: "manage-features",
      name: t("app.command.manageFeatures"),
      callback: () => void this.openCustomize("features"),
    });
    this.addCommand({
      id: "quick-capture",
      name: t("app.command.quickCapture"),
      callback: () => void this.quickCaptureIdea(),
    });
    this.addCommand({
      id: "add-note-to-codex",
      name: t("codex.adopt.command"),
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || !this.canAddToCodex(file)) return false;
        if (!checking) void this.addToCodex(file);
        return true;
      },
    });
  }

  /** Whether "Add to Codex as…" applies to `file` (src/codex/adopt.ts decides). */
  private canAddToCodex(file: TFile): boolean {
    return canAdoptNote(this.app, this.settings, this.store.getProjects(), file);
  }

  /** Turn a note the writer already has into a codex entry, in place. */
  private addToCodex(file: TFile): Promise<void> {
    const s = this.settings;
    const path = this.activeProject.get();
    const active = path ? this.store.getProject(path) ?? null : null;
    const categories = allCategories(s.customCategories, s.categoryOverrides);
    return addNoteToCodex(this.app, s, this.store.getProjects(), active, categories, file);
  }

  /** The project whose index or a scene matches a vault path. */
  private projectForPath(path: string): Project | undefined {
    return this.store
      .getProjects()
      .find((p) => p.vaultPath === path || p.scenes.some((s) => s.path === path));
  }

  /**
   * Set while this session runs on a daily backup because data.json couldn't be
   * read at load (#61), or on the defaults because there was neither a file nor
   * a backup (`fresh`, #14: a new install, or a device the file hasn't reached;
   * settled once the vault can be checked). Saves are held (see settleRecovery)
   * until the real file can be read and this session's changes are folded into
   * it, or the writer chooses the backup / a fresh start; meanwhile they go to
   * this device's pending-session file (#13). `loaded` is the state as loaded,
   * for that fold.
   */
  private recovery: {
    /** The backup's day; null when running on the defaults (`fresh`). */
    date: string | null;
    kept: string | null;
    kind: RecoveryKind;
    fresh: boolean;
    startedAt: number;
    loaded: PersistedState | null;
    notice: Notice | null;
  } | null = null;

  /** data.json's settings as last read or adopted: unchanged ones are saved back as stored (#35). */
  private storedSettings: StoredSettings | null = null;
  /** Top-level data.json keys this build doesn't write itself, kept as stored (#35). */
  private storedExtras: Record<string, unknown> = {};
  /** The ideas list as data.json last held it here: the base for merging another device's copy (#15). */
  private syncedIdeas: Idea[] = [];
  /** This device's pending-session file exists; it goes once a save to data.json lands (#13). */
  private pendingOnDisk = false;
  /** The last pending-session text written, so an unchanged session isn't rewritten every 5 s. */
  private lastPendingText: string | null = null;
  /** A failed save was shown to the writer; the next successful save clears it (#39). */
  private saveFailureShown = false;
  private deviceIdCache: string | null = null;

  /** This device's id (per app install; same one LogSync uses). */
  private get deviceId(): string {
    this.deviceIdCache ??= deviceIdentity(this.app.vault.getName()).id;
    return this.deviceIdCache;
  }

  /** Everything persist() writes, as live references (not a copy). */
  private currentState(): PersistedState {
    return {
      settings: this.settings as unknown as Record<string, unknown>,
      writingLog: this.writingLog,
      ideas: this.ideas,
      activeProject: this.activeProject.get(),
    };
  }

  async loadPersisted(): Promise<void> {
    type Stored = {
      settings?: Partial<InkswellSettings>;
      writingLog?: Partial<WritingLogData>;
      ideas?: Idea[];
      activeProject?: string;
    } & Record<string, unknown>;
    const file = (await this.readStoredData()) as Stored;
    let stored: Stored = file;
    // A session that ran with saves held left its changes here (#13).
    const pending = await this.readOwnPending();
    if (pending) {
      this.pendingOnDisk = true;
      stored =
        !this.recovery && isUsableData(file)
          ? // The file is readable now: fold that session into it (saved below).
            ({ ...file, ...mergeRecoveredSession(file, pending.loaded, pending.now) } as unknown as Stored)
          : // Still held (or no settings to fold into): carry on from where it got to.
            ({ ...file, ...cloneState(pending.now) } as unknown as Stored);
    }
    this.settings = readSettings(stored.settings);
    this.storedSettings = rememberStored(stored.settings, this.settings);
    this.storedExtras = storedExtras(stored);
    this.writingLog = Object.assign({}, emptyLog(), stored.writingLog ?? {});
    this.ideas = Array.isArray(stored.ideas) ? stored.ideas : [];
    // The merge base is what data.json itself holds, not the folded-in session.
    this.syncedIdeas = cloneIdeas(this.recovery ? [] : Array.isArray(file.ideas) ? file.ideas : []);
    this.activeProject = new ActiveProject(
      typeof stored.activeProject === "string" ? stored.activeProject : null
    );
    if (this.recovery) this.recovery.loaded = cloneState(pending ? pending.loaded : this.currentState());
    else if (pending) void this.persist();
  }

  private async readOwnPending(): Promise<PendingSession | null> {
    const dir = this.manifest.dir;
    return dir ? readPending(this.app, dir, this.deviceId) : null;
  }

  /** A held save: keep this session's changes in the pending-session file, never data.json (#13). */
  private async savePending(): Promise<void> {
    const rec = this.recovery;
    const dir = this.manifest.dir;
    if (!rec || !dir) return;
    const loaded = rec.loaded ?? cloneState(this.currentState());
    const now = cloneState(this.currentState());
    const key = JSON.stringify({ loaded, now });
    if (key === this.lastPendingText) return;
    await writePending(this.app, dir, this.deviceId, { loaded, now, saved: new Date().toISOString() });
    this.lastPendingText = key;
    this.pendingOnDisk = true;
  }

  /** data.json now holds the pending session's changes: remove its file. */
  private async dropPending(): Promise<void> {
    const dir = this.manifest.dir;
    if (!dir) return;
    try {
      await removePending(this.app, dir, this.deviceId);
      this.pendingOnDisk = false;
      this.lastPendingText = null;
    } catch (e) {
      // Left in place it would be folded in again at the next launch: retried on the next save.
      console.warn("[Inkswell] Couldn't remove the pending-session file; will retry.", e);
    }
  }

  /**
   * data.json as stored. When it can't be read — Obsidian's `loadData()` gives
   * `undefined` for a missing, empty or half-written file, which a sync tool can
   * leave for a moment — retry once, then fall back to the newest readable daily
   * backup, keeping a copy of the unreadable file. Starting from defaults
   * instead would be saved over the writer's settings and history within
   * seconds (#61). A true fresh install has no backups, so it gets defaults.
   */
  private async readStoredData(): Promise<StoredData> {
    const first: unknown = await this.loadData();
    if (isUsableData(first)) return first;
    await new Promise((resolve) => window.setTimeout(resolve, 400));
    const again: unknown = await this.loadData();
    if (isUsableData(again)) return again;
    const dir = this.manifest.dir;
    if (!dir) return isPlainObject(again) ? again : {};
    if (isPlainObject(again) && !isUsableData(again)) return again; // readable, just no settings yet
    const backup = (await listBackups(this.app, dir))[0];
    const kept = await keepDataCopy(this.app, dir, "data-unreadable");
    if (!backup) {
      // Nothing to fall back to. A damaged file was kept aside above; a missing
      // one may be a new install or a file still on its way (#14): run on the
      // defaults, saves held, until onLayoutReady can tell (settleFreshStart).
      if (kept) return {};
      this.recovery = { date: null, kept: null, kind: "missing", fresh: true, startedAt: Date.now(), loaded: null, notice: null };
      return {};
    }
    this.recovery = {
      date: backup.date,
      kept,
      // A kept copy means there was content that wouldn't parse; none means the
      // file was missing or empty — on a synced vault, not downloaded yet.
      kind: kept ? "corrupt" : "missing",
      fresh: false,
      startedAt: Date.now(),
      loaded: null,
      notice: null,
    };
    console.warn(`[Inkswell] data.json couldn't be read; running on the backup of ${backup.date} until it can.`);
    return backup.data;
  }

  /**
   * Gate for every save while the session runs on a backup. Re-reads data.json:
   * readable now → fold this session's changes into the real file and carry on
   * from it. Still unreadable → hold the save: writing the backup would make a
   * sync tool upload it over newer history from another device (iCloud evicts
   * files on a full phone; Discord report 2026-12-03). A damaged file is given
   * up on after a grace period (recoveryMayWrite). True = the save may go ahead.
   */
  private async settleRecovery(): Promise<boolean> {
    const rec = this.recovery;
    if (!rec) return true;
    const raw: unknown = await this.loadData();
    if (isUsableData(raw)) {
      const merged = mergeRecoveredSession(raw, rec.loaded ?? cloneState(this.currentState()), this.currentState());
      this.storedExtras = storedExtras(raw);
      this.syncedIdeas = cloneIdeas(Array.isArray(raw["ideas"]) ? (raw["ideas"] as Idea[]) : []);
      this.adoptRecovered(merged);
      this.endRecovery(t("app.recovery.arrived"));
      // The file is good again: today's backup (skipped at load) can be taken now.
      if (this.manifest.dir) void backupPluginData(this.app, this.manifest.dir);
      return true;
    }
    if (recoveryMayWrite(rec.kind, rec.startedAt, Date.now())) {
      this.endRecovery(null);
      return true;
    }
    return false;
  }

  /** Take a merged state in place: the tracker and LogSync hold these objects. */
  private adoptRecovered(merged: PersistedState): void {
    const log = this.writingLog as unknown as Record<string, unknown>;
    for (const key of Object.keys(log)) delete log[key];
    Object.assign(this.writingLog, merged.writingLog);
    this.ideas.splice(0, this.ideas.length, ...merged.ideas);
    this.activeProject.set(merged.activeProject);
    this.adoptStored(merged.settings);
  }

  /**
   * No data.json and no backup at load (#14): a new install starts saving now;
   * on a vault that already uses Inkswell, saves stay held (the notice explains,
   * with a Start fresh button) until the file arrives.
   */
  private async settleFreshStart(): Promise<void> {
    const rec = this.recovery;
    if (!rec?.fresh) return;
    if (await vaultUsesInkswell(this.app)) return;
    if (this.recovery !== rec) return;
    this.endRecovery(null);
    void this.persist();
  }

  /** Leave backup mode. `arrived` is shown only if the writer saw the waiting notice. */
  private endRecovery(arrived: string | null): void {
    const notice = this.recovery?.notice;
    this.recovery = null;
    if (notice) {
      notice.hide();
      if (arrived) new Notice(arrived);
    }
  }

  /** Shown once the layout is ready, if the real file still hasn't turned up. */
  private showRecoveryNotice(): void {
    const rec = this.recovery;
    if (!rec || rec.notice) return;
    if (rec.fresh) {
      const body = createFragment((f) => {
        f.createDiv({ text: t("app.recovery.waitingFresh") });
        const start = f.createEl("button", { text: t("app.recovery.startFresh"), cls: "inkswell-notice-action" });
        start.onclick = () => {
          if (this.recovery !== rec) return;
          this.endRecovery(null);
          new Notice(t("app.recovery.startedFresh"));
          void this.persist();
        };
      });
      rec.notice = new Notice(body, 0);
      return;
    }
    if (rec.kind === "corrupt" && rec.kept) {
      rec.notice = new Notice(
        t("app.recoveredKept", { date: rec.date ?? "", file: rec.kept.split("/").pop() ?? rec.kept }),
        0
      );
      return;
    }
    const body = createFragment((f) => {
      f.createDiv({ text: t("app.recovery.waiting", { date: rec.date ?? "" }) });
      const use = f.createEl("button", { text: t("app.recovery.useBackup"), cls: "inkswell-notice-action" });
      use.onclick = () => {
        // The notice hides itself on click; keep the backup and save it.
        if (this.recovery !== rec) return;
        this.endRecovery(null);
        new Notice(t("app.recovery.usingBackup", { date: rec.date ?? "" }));
        void this.persist();
      };
    });
    rec.notice = new Notice(body, 0);
  }

  /**
   * data.json was changed by something else — in practice Obsidian Sync
   * delivering another device's copy. Adopt its SETTINGS (a challenge, Customize
   * overrides, preferences set elsewhere); without this, this device's next save
   * writes its stale in-memory settings back over them. Ideas are MERGED (#15):
   * the other device's captures, edits and deletions since the last sync are
   * taken, and so are this device's own unsaved ones. The writing log and active
   * project stay this device's own (see gotcha 19).
   *
   * A file that can't be read (a sync mid-write) is IGNORED: adopting it as
   * "no settings" reset every setting to its default, and the next save wrote
   * that over the writer's real ones (#61).
   */
  async onExternalSettingsChange(): Promise<void> {
    // On a backup, the arriving file is the real one: fold this session into
    // ALL of it (persist → settleRecovery), not just its settings.
    if (this.recovery) {
      await this.persist();
      return;
    }
    const stored: unknown = await this.loadData();
    if (!isUsableData(stored)) {
      console.warn("[Inkswell] data.json changed but couldn't be read; keeping the current settings.");
      return;
    }
    this.adoptStored(stored.settings);
    this.storedExtras = storedExtras(stored);
    const incoming = Array.isArray(stored["ideas"]) ? (stored["ideas"] as Idea[]) : [];
    const merged = mergeIdeas(incoming, this.syncedIdeas, this.ideas);
    this.syncedIdeas = cloneIdeas(incoming);
    if (JSON.stringify(merged) !== JSON.stringify(this.ideas)) {
      this.ideas = merged;
      this.refreshExplorer();
    }
  }

  /** Adopt settings read from a stored copy, remembering it so unchanged settings save back as stored (#35). */
  private adoptStored(raw: unknown): void {
    const read = readSettings(isPlainObject(raw) ? raw : undefined);
    this.storedSettings = rememberStored(raw, read);
    this.adoptSettings(read);
  }

  /** Take `incoming` as the settings (keeping this device's own keys) and re-apply them. */
  private adoptSettings(incoming: InkswellSettings): void {
    // Keys describing THIS device (its layout override, migrations already run
    // against its own baselines) never follow another device's copy.
    for (const key of DEVICE_LOCAL_SETTINGS) {
      (incoming as unknown as Record<string, unknown>)[key] = this.settings[key];
    }
    Object.assign(this.settings, incoming);
    this.applyFormFactor();
    this.applyEditorPrefs();
    this.logSync.setEnabled(this.settings.syncWritingHistory);
    this.statusBar?.render();
    this.refreshView();
  }

  /**
   * Pick a daily backup and restore ITS SETTINGS only (#61) — writing history,
   * ideas and the open project are left as they are. The settings being
   * replaced are kept as a `data-before-restore-…` copy first.
   */
  async restoreSettingsFromBackup(): Promise<void> {
    const dir = this.manifest.dir;
    const backups = dir ? await listBackups(this.app, dir) : [];
    if (!dir || backups.length === 0) {
      new Notice(t("app.noBackups"));
      return;
    }
    new RestoreSettingsModal(this.app, backups, (b) => {
      void (async () => {
        await keepDataCopy(this.app, dir, "data-before-restore");
        this.adoptStored(b.data.settings);
        await this.saveSettings();
        new Notice(t("app.settingsRestored", { date: b.date }));
      })();
    }).open();
  }

  /**
   * The running writing challenge's progress, or null (none set, or tracking
   * hidden). Sums only the window's days from the merged, goal-counted log, so
   * it's cheap enough for the per-keystroke status bar.
   */
  challengeProgress(now: Date = new Date()): ChallengeProgress | null {
    const ch = this.settings.challenge;
    if (!ch || !featureEnabled(this.settings.disabledFeatures, "tracking")) return null;
    const log = this.tracker.getMergedLog();
    const excluded = new Set(this.settings.excludedFromGoals);
    const todayKey = dateKey(now);
    const daily: Record<string, number> = {};
    for (const key of windowKeys(ch.start, ch.end)) {
      if (key > todayKey) break;
      daily[key] = projectedDayWords(log, key, excluded);
    }
    return challengeProgress(daily, ch, now);
  }

  /** Turn cross-device writing history on/off (the Settings toggle's effect, for in-app links). */
  async setSyncWritingHistory(on: boolean): Promise<void> {
    this.settings.syncWritingHistory = on;
    await this.saveSettings();
    this.logSync.setEnabled(on);
    this.refreshView();
  }

  /** Pick sections and write the project's story bible note (#50). */
  openStoryBible(project: Project): void {
    new StoryBibleModal(this.app, this, project).open();
  }

  /** Set up / edit / clear the writing challenge. */
  openChallengeModal(): void {
    new ChallengeModal(this.app, this.settings.challenge, async (next) => {
      this.settings.challenge = next;
      await this.saveSettings();
      this.statusBar?.render();
      this.refreshView();
    }).open();
  }

  /** Today's word target everywhere it's shown: a running challenge's need, else the daily goal. */
  todayTarget(): number {
    return todayTarget(this.settings.dailyWordGoal, this.challengeProgress());
  }

  /** Serializes data.json writes so overlapping persist() calls can't interleave. */
  private persistChain: Promise<void> = Promise.resolve();

  /** Persist settings, the writing log, ideas, and the active project to data.json.
   *  Calls are serialized: a call queues behind any in-flight save and snapshots
   *  state only when it runs, so the last write always carries current state and
   *  two saveData writes never overlap on the file. */
  persist(): Promise<void> {
    this.persistChain = this.persistChain
      .then(async () => {
        // On a backup, a save waits for the real file (settleRecovery); until
        // then the session goes to this device's pending-session file (#13).
        if (this.recovery && !(await this.settleRecovery())) {
          await this.savePending();
          return;
        }
        // Every data.json save also (debounced) mirrors this device's log note.
        this.logSync?.schedule();
        const state = this.currentState();
        const ideas = cloneIdeas(state.ideas);
        await this.saveData({
          ...this.storedExtras,
          ...state,
          settings: settingsForSave(state.settings, this.storedSettings),
        });
        this.syncedIdeas = ideas;
        this.saveFailureShown = false;
        if (this.pendingOnDisk) await this.dropPending();
      })
      .catch((e) => this.reportSaveFailure(e));
    return this.persistChain;
  }

  /** A failed save is shown once until a save works again (#39); it stays in memory meanwhile. */
  private reportSaveFailure(e: unknown): void {
    console.error("[Inkswell] Failed to save data.json", e);
    if (this.saveFailureShown) return;
    this.saveFailureShown = true;
    new Notice(t("app.saveFailed", { error: e instanceof Error ? e.message : String(e) }), 0);
  }

  // --- Story ideas inbox ---

  /** Prompt for an idea and add it to the inbox. Shared by the command and the
   *  phone "More → Capture idea" action. */
  async quickCaptureIdea(): Promise<void> {
    const text = await promptText(this.app, {
      title: t("app.capture.title"),
      value: "",
      multiline: true,
      cta: t("app.capture.cta"),
    });
    if (!text) return;
    this.addIdea(text);
    // The inbox isn't shown while a book is open: say where the idea went (#107).
    let notice: Notice | null = null;
    const body = createFragment((frag) => {
      fillTemplate(frag.createSpan(), t("app.capture.saved"), {
        show: (parent) => {
          const link = parent.createEl("a", { text: t("app.capture.show") });
          link.onclick = (ev) => {
            ev.preventDefault();
            notice?.hide();
            void this.showIdeas();
          };
        },
      });
    });
    notice = new Notice(body, 8000);
  }

  /** Home → All projects, with the ideas inbox unfolded and in view. */
  private async showIdeas(): Promise<void> {
    if (!this.settings.homeIdeasOpen) {
      this.settings.homeIdeasOpen = true;
      void this.persist();
    }
    await this.openInkswell("home", (view) => view.showIdeas());
  }

  addIdea(text: string): void {
    const t = text.trim();
    if (!t) return;
    this.ideas.unshift({ id: newIdeaId(), text: t, created: new Date().toISOString(), pinned: false });
    void this.persist();
    this.refreshExplorer();
  }

  removeIdea(id: string): void {
    this.ideas = this.ideas.filter((i) => i.id !== id);
    void this.persist();
    this.refreshExplorer();
  }

  togglePinIdea(id: string): void {
    this.ideas = this.ideas.map((i) => (i.id === id ? { ...i, pinned: !i.pinned } : i));
    void this.persist();
    this.refreshExplorer();
  }

  updateIdea(id: string, text: string): void {
    const t = text.trim();
    if (!t) return;
    this.ideas = this.ideas.map((i) => (i.id === id ? { ...i, text: t } : i));
    void this.persist();
    this.refreshExplorer();
  }

  /**
   * Promote an idea to a vault note under `<baseFolder>/Ideas/` (named after its
   * first line, numbered on collision), open it, and drop it from the inbox —
   * the note is now the idea's home.
   */
  async saveIdeaAsNote(idea: Idea): Promise<void> {
    const folder = normalizePath(joinPath(this.settings.baseFolder, "Ideas"));
    const firstLine = (idea.text.split(/\r?\n/)[0] ?? "").trim().slice(0, 60);
    const name = sanitizeSegment(firstLine) || "Idea";
    const file = await tryFileOp(async () => {
      if (!this.app.vault.getAbstractFileByPath(folder)) await this.app.vault.createFolder(folder);
      let path = normalizePath(joinPath(folder, `${name}.md`));
      for (let n = 2; this.app.vault.getAbstractFileByPath(path); n++) {
        path = normalizePath(joinPath(folder, `${name} ${n}.md`));
      }
      const body = `---\ncreated: ${idea.created}\n---\n\n${idea.text}\n`;
      return this.app.vault.create(path, body);
    }, t("app.idea.saveFailed"));
    if (!file) return;
    this.removeIdea(idea.id);
    new Notice(t("app.idea.saved", { path: file.path }));
    openScene(this.app, file);
  }

  /** Back-compat alias used by the settings tab. */
  async saveSettings(): Promise<void> {
    await this.persist();
  }

  /**
   * Drain every pending write before the app closes: the field being typed in
   * and the Write-editor session in every Inkswell leaf, the in-flight sprint
   * (recorded, silently), the tracker's debounced log save, and finally the
   * data.json persist chain. Registered as a workspace "quit" task so Obsidian
   * awaits it.
   */
  async flushAllPending(): Promise<void> {
    const flushes: Promise<unknown>[] = [];
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_INKSWELL)) {
      if (leaf.view instanceof InkswellView) {
        // Inline fields save on blur, and a keyboard quit blurs nothing.
        leaf.view.commitFields();
        flushes.push(leaf.view.flushWrites().catch(() => {}));
      }
    }
    if (this.sprints.isActive()) this.sprints.finish({ silent: true });
    this.tracker.flushPendingSave();
    await Promise.all(flushes);
    await settleWrites(); // the fields' saves start fire-and-forget: wait for them
    await this.persist(); // snapshots final state AND drains the chain
    await this.logSync.flush(); // …and the device log note mirrors that final state
  }

  /**
   * Save pending editor text before something reads these notes from disk (the
   * posted fingerprint): Write's open scene in every Inkswell view, and plain
   * Markdown tabs showing one of `paths`. Editors stay up.
   */
  async flushEditorsFor(paths: ReadonlySet<string>): Promise<void> {
    const saves: Promise<unknown>[] = [];
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_INKSWELL)) {
      if (leaf.view instanceof InkswellView) saves.push(leaf.view.flushEditor());
    }
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      const view = leaf.view;
      if (view instanceof MarkdownView && view.file && paths.has(view.file.path)) saves.push(view.save());
    }
    await Promise.all(saves);
  }

  refreshExplorer(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_INKSWELL)) {
      if (leaf.view instanceof InkswellView) leaf.view.refresh();
    }
  }

  /** Force a full rebuild of the open view (bypasses the Write fast path). Used
   *  after a feature toggle so a change to the Write toolbar actually re-renders. */
  refreshView(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_INKSWELL)) {
      if (leaf.view instanceof InkswellView) leaf.view.forceRefresh();
    }
    this.refreshCompanions();
  }

  /** Re-render every open companion (a feature toggle, a settings change). */
  refreshCompanions(): void {
    for (const def of COMPANIONS) {
      for (const leaf of this.app.workspace.getLeavesOfType(def.viewType)) {
        if (leaf.view instanceof CompanionView) leaf.view.requestRender();
      }
    }
  }

  /**
   * Scene snapshots (docs/plans/2026-12-scene-snapshots.md): a snapshot note
   * reads as prose with a short note on top; renamed scenes keep their
   * snapshots; and the "take a snapshot" command.
   */
  private registerSnapshots(): void {
    this.registerMarkdownCodeBlockProcessor(SNAPSHOT_LANG, async (source, el, ctx) => {
      const meta = readSnapshotMeta(ctx.frontmatter as Record<string, unknown> | undefined);
      if (meta) {
        el.createDiv({
          cls: "inkswell-snapshot-block__note",
          text: t("snapshot.block.note", { scene: linkPathOfSnapshot(meta.of), date: snapshotDate(meta) }),
        });
      }
      const prose = el.createDiv({ cls: "inkswell-snapshot-block__prose" });
      const child = new MarkdownRenderChild(prose);
      ctx.addChild(child);
      await MarkdownRenderer.render(this.app, source, prose, ctx.sourcePath, child);
    });

    // A folder rename renames every note in it: collect, then repair once.
    let pending: { file: TFile; oldPath: string }[] = [];
    let timer: number | null = null;
    this.register(() => {
      if (timer !== null) window.clearTimeout(timer);
    });
    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        if (!(file instanceof TFile) || file.extension !== "md") return;
        pending.push({ file, oldPath });
        if (timer !== null) window.clearTimeout(timer);
        // After Obsidian's own link update has had its turn.
        timer = window.setTimeout(() => {
          timer = null;
          const batch = pending;
          pending = [];
          void repairSnapshotLinks(this.app, batch);
        }, 2000);
      })
    );

    this.addCommand({
      id: "take-scene-snapshot",
      name: t("app.command.takeSnapshot"),
      checkCallback: (checking) => {
        if (!featureEnabled(this.settings.disabledFeatures, "snapshots")) return false;
        // A scene open in a normal tab, else the scene open in Write.
        const active = this.app.workspace.getActiveViewOfType(MarkdownView)?.file ?? null;
        if (active && this.store.findSceneByPath(active.path)) {
          if (!checking) void takeSnapshot({ app: this.app, store: this.store }, active);
          return true;
        }
        const view = this.inkswellView();
        if (!view?.writeScene()) return false;
        if (!checking) view.snapshotScene();
        return true;
      },
    });
  }

  /**
   * Keep `currentScene` on the scene being written when it's open in a normal
   * Obsidian tab (Write sets it itself), and follow renames and deletes. A
   * non-scene note leaves it alone, so companions keep showing the last scene.
   */
  private trackCurrentScene(): void {
    const follow = (file: TFile | null) => {
      if (file && this.store.findSceneByPath(file.path)) this.currentScene.set(file.path);
    };
    this.registerEvent(this.app.workspace.on("file-open", (file) => follow(file)));
    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => this.currentScene.renamed(oldPath, file.path))
    );
    this.registerEvent(this.app.vault.on("delete", (file) => this.currentScene.deleted(file.path)));
    follow(this.app.workspace.getActiveFile());
  }

  /** Show a sidebar companion (opening it in its default sidebar if needed). */
  openCompanion(id: CompanionId): Promise<void> {
    return openCompanion(this, id);
  }

  /**
   * Look up in Codex: the entry named under Write's cursor, else a search over
   * the book's Codex; the card opens as a peek you dismiss with Esc.
   */
  lookUpInCodex(): void {
    const view = this.inkswellView();
    if (view?.lookUpAtCursor()) return;
    const entities = entitiesForScene(this, this.currentScene.get());
    new CodexLookupModal(this.app, this, entities, (entity) => {
      const rect = this.inkswellView()?.cursorRect() ?? centeredRect();
      this.peek.show(entity, rect, { entities, sticky: true });
    }).open();
  }

  /** Apply changed Write-editor preferences to any live editor — no rebuild, so
   *  the writer's undo history and scroll position survive a Settings toggle. */
  applyEditorPrefs(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_INKSWELL)) {
      if (leaf.view instanceof InkswellView) leaf.view.applyEditorPrefs();
    }
  }

  /**
   * checkCallback body shared by every optional-feature command: hide the command
   * from the palette when its feature is off, else run `run`.
   */
  private featureCommand(checking: boolean, id: FeatureId, run: () => void): boolean {
    if (!featureEnabled(this.settings.disabledFeatures, id)) return false;
    if (!checking) run();
    return true;
  }

  /** Enable/disable an optional feature (lossless — only gates UI) and re-render.
   *  Customize passes `rerender: false`: it is the active view and re-renders
   *  itself in place; a forced rebuild would tear down the toggle being clicked. */
  async setFeatureEnabled(
    id: FeatureId,
    enabled: boolean,
    opts: { rerender?: boolean } = {}
  ): Promise<void> {
    const set = new Set(this.settings.disabledFeatures);
    if (enabled) set.delete(id);
    else set.add(id);
    this.settings.disabledFeatures = [...set];
    await this.saveSettings();
    if (opts.rerender !== false) this.refreshView();
    this.refreshStatus(); // the status-bar counter is part of "tracking"
  }

  /** Open Customize, optionally deep-linked to a section (and a sub-target in it). */
  openCustomize(sectionId?: string, target?: string): Promise<void> {
    return this.openInkswell("customize", (view) => {
      if (sectionId) view.openCustomize(sectionId, target);
    });
  }

  /** Push the layout override into the platform module and mirror the result
   *  onto <body> for the stylesheet. Idempotent; called on load and on toggle. */
  private applyFormFactor(): void {
    setForceTabletLayout(this.settings.forceTabletLayout);
    document.body.toggleClass(PHONE_BODY_CLASS, isPhone());
  }

  /** "Use the full layout on this device" (#41): a tablet Obsidian flags as a
   *  phone opts out of the phone layout. Rebuilds the open view in place. */
  async setForceTabletLayout(on: boolean): Promise<void> {
    this.settings.forceTabletLayout = on;
    await this.saveSettings();
    this.applyFormFactor();
    this.refreshView();
  }

  refreshStatus(): void {
    this.statusBar?.render();
  }

  /** Settings → Interface language changed: re-resolve and redraw what can be
   *  redrawn. Command names (registered at load) follow on the next restart. */
  applyInterfaceLanguage(): void {
    initLocale(this.settings.interfaceLanguage);
    this.refreshView();
    this.refreshStatus();
    new Notice(t("settings.interfaceLanguage.applied"));
  }

  // --- Shared entry points (used by commands, the ribbon, and the explorer toolbar) ---

  openProjects(): Promise<void> {
    return this.openInkswell("home");
  }

  openBeats(): Promise<void> {
    return this.openInkswell("plan", undefined, "beats");
  }

  openBoard(): Promise<void> {
    return this.openInkswell("plan", (view) => view.openPlanStructure("board"));
  }

  openPlotGrid(): Promise<void> {
    return this.openInkswell("plan", (view) => view.openPlanStructure("grid"));
  }

  openCodex(): Promise<void> {
    return this.openInkswell("codex");
  }

  openWrite(): Promise<void> {
    return this.openInkswell("write");
  }

  openStats(): Promise<void> {
    return this.openInkswell("track");
  }

  openCompile(): Promise<void> {
    // Name the sub-tab: Publish's first tab is Release for a serial.
    return this.openInkswell("publish", undefined, "compile");
  }

  /**
   * One-shot compile of the active project using its SAVED compile config — the
   * same config, output name, and steps the Publish → Compile panel uses (via the
   * shared {@link resolveCompileConfig}), so the command and the panel can't
   * diverge. Resolves the active project the way every panel does (the header's
   * selection), not the open markdown file.
   */
  private async compileActiveProject(): Promise<void> {
    const project = resolveActive(this.store.getProjects(), this.activeProject.get());
    if (!project) {
      new Notice(t("app.compile.noProject"));
      return;
    }
    await this.compileProject(project, resolveCompileConfig(project, this.settings.defaultCompileFormat));
  }

  private async compileProject(project: Project, config: CompileConfig): Promise<void> {
    try {
      const result = await runCompile(this.app, project, config, {
        markers: markerSet(this.settings.listOverrides.markers),
        author: { name: this.settings.authorName, contact: this.settings.authorContact },
      });
      const words = countWords(result.wordCountSource);
      new Notice(tp("compile.done", words, { path: result.outputPath }));
      const skipped = result.builtIn?.skippedImages ?? [];
      if (skipped.length) new Notice(t("compile.docx.skippedImages", { list: skipped.join(", ") }), 10000);
      offerLineParagraphs(this, project, result, (p, c) => this.compileProject(p, c));
    } catch (e) {
      new Notice(t("compile.failed", { error: (e as Error).message }), 8000);
    }
  }

  openHelp(): Promise<void> {
    return this.openInkswell("help");
  }

  /** Open the revision log (markers left in prose + logged decisions). */
  openTodos(): Promise<void> {
    return this.openInkswell("revise", undefined, "todos");
  }

  /** Open cross-scene search. */
  openSearch(): Promise<void> {
    return this.openInkswell("search");
  }

  /** The live InkswellView, if its tab is open (for editor-scoped commands). */
  private inkswellView(): InkswellView | null {
    const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_INKSWELL)[0];
    return leaf && leaf.view instanceof InkswellView ? leaf.view : null;
  }

  openAnalysis(): Promise<void> {
    return this.openInkswell("revise", undefined, "analysis");
  }

  /** Open the merged revision worklist (Revise → Revision log), focused on the active
   *  file's project when possible. */
  openRevisions(): Promise<void> {
    const active = this.app.workspace.getActiveFile();
    const project = active ? this.projectForPath(active.path) : null;
    return this.openInkswell(
      "revise",
      (view) => {
        if (project) view.getRevisionPanel().focusProject(project.vaultPath);
      },
      "todos"
    );
  }

  startSprint(): void {
    new SprintModal(
      this.app,
      this.sprints,
      this.settings.defaultSprintMinutes,
      this.settings.defaultSprintWordGoal
    ).open();
  }

  /** Create a new project (optionally preset into a series), make it active, and
   *  land on Plan to start outlining. */
  newProject(preset?: NewProjectPreset): void {
    const series = seriesForPicker(this.store.getProjects(), this.activeProject.get());
    const onImport = (filled: ImportPreset): void => void startImport(this, { preset: filled });
    new NewProjectModal(this.app, { folders: this.settings, series, preset, onImport }, (file) => {
      this.activeProject.set(file.path);
      this.refreshExplorer();
      void this.openInkswell("plan");
    }).open();
  }

  /**
   * Rename the story `project` belongs to: title on every draft, plus (by
   * default) the folder, index note, planning note, codex scope, and every
   * stored path that would otherwise go stale. Planning is pure
   * (src/projects/rename-plan.ts); this wires the modal to the executor.
   */
  renameProject(project: Project): void {
    const all = this.store.getProjects();
    const base = baseDraftFor(all, project);
    const story = groupIntoStories(all).find((s) => s.drafts.some((d) => d.vaultPath === base.vaultPath));
    const drafts = story ? [base, ...story.drafts.filter((d) => d.vaultPath !== base.vaultPath)] : [base];
    new RenameProjectModal(
      this.app,
      drafts,
      base,
      { exists: (p) => this.app.vault.getAbstractFileByPath(p) !== null, allProjects: all },
      (plan) => {
        if (!plan) return;
        void executeProjectRename(this.app, plan, {
          mark: (p) => this.selfWrites.mark(p),
          remapPaths: (remap) => this.tracker.remapBaselines(remap),
          getActive: () => this.activeProject.get(),
          setActive: (p) => this.activeProject.set(p),
        }).then(() => this.store.refresh());
      }
    ).open();
  }

  /**
   * Archive (or unarchive) the story `project` belongs to — every draft. Out of
   * sight only: it leaves Home and the project picker; nothing else changes.
   * Archiving the story in focus returns to All projects, where it now sits
   * under Archived.
   */
  async archiveProject(project: Project, archived: boolean): Promise<void> {
    const projects = this.store.getProjects();
    const drafts = storyDrafts(project, projects);
    const ok = await setStoryArchived(this.app, projects, project, archived, (p) => this.selfWrites.mark(p));
    if (!ok) return;
    const active = this.activeProject.get();
    if (archived && active && drafts.some((d) => d.vaultPath === active)) this.activeProject.set(null);
    new Notice(
      archived
        ? t("app.archive.archived", { title: project.draft.title })
        : t("app.archive.restored", { title: project.draft.title })
    );
  }

  /**
   * Switch the story `project` belongs to between novel and serial (every
   * draft). A form only gates rendering, so nothing is lost either way.
   */
  async setProjectForm(project: Project, form: StoryForm): Promise<void> {
    const projects = this.store.getProjects();
    const ok = await setStoryForm(this.app, projects, project, form, (p) => this.selfWrites.mark(p));
    if (!ok) return;
    new Notice(
      form === "serial"
        ? t("serial.form.nowSerial", { title: project.draft.title })
        : t("serial.form.nowNovel", { title: project.draft.title })
    );
  }

  /** Archive (or unarchive) every book of a series — see {@link archiveProject}. */
  async archiveSeries(series: Series, archived: boolean): Promise<void> {
    const projects = this.store.getProjects();
    const ok = await setSeriesArchived(this.app, projects, series, archived, (p) => this.selfWrites.mark(p));
    if (!ok) return;
    const active = this.activeProject.get();
    const inSeries = series.books.some((b) => storyDrafts(b, projects).some((d) => d.vaultPath === active));
    if (archived && active && inSeries) this.activeProject.set(null);
    new Notice(
      archived
        ? t("app.archive.seriesArchived", { name: series.name })
        : t("app.archive.seriesRestored", { name: series.name })
    );
  }

  /**
   * Open (or reveal) the single Inkswell tab and switch it to `mode`. Every entry
   * point funnels through here so Inkswell stays one tab in the main window.
   */
  async openInkswell(
    mode: InkswellMode,
    after?: (view: InkswellView) => void,
    subtab?: string
  ): Promise<void> {
    const { workspace } = this.app;
    let leaf: WorkspaceLeaf | null =
      workspace.getLeavesOfType(VIEW_TYPE_INKSWELL)[0] ?? null;
    if (!leaf) {
      leaf = workspace.getLeaf("tab");
      await leaf.setViewState({ type: VIEW_TYPE_INKSWELL, active: true });
    } else if (!(leaf.view instanceof InkswellView)) {
      // A leaf of our type whose view isn't ours: Obsidian's placeholder left
      // behind when the plugin was disabled and re-enabled. Re-instantiate in place.
      await leaf.setViewState({ type: VIEW_TYPE_INKSWELL, active: true });
    }
    if (leaf.view instanceof InkswellView) {
      leaf.view.setMode(mode, subtab);
      if (after) after(leaf.view);
    }
    void workspace.revealLeaf(leaf);
  }

  /** Reveal the Inkswell tab, switch to Write, and open the given scene there.
   *  `newIn` = the book it was just created in, which doesn't list it yet. */
  openSceneInWrite(path: string, highlight?: SceneHighlight, newIn?: string): void {
    void this.openInkswell("write", (view) => view.openSceneInWrite(path, highlight, newIn));
  }

  /** Reveal the Inkswell tab and show a codex entry in the Codex panel. */
  openCodexEntry(path: string): void {
    void this.openInkswell("codex", (view) => view.openCodexEntry(path));
  }

  /**
   * Resolve the project a project-scoped command acts on, the same way the
   * panels do: the header's explicit selection first, then the active file's
   * project, then the first project. (Editor-scoped commands like log-revision
   * intentionally stay file-scoped — they act on the scene being edited.)
   */
  private withActiveProject(fn: (p: Project) => void): void {
    const activeFile = this.app.workspace.getActiveFile();
    const selected = this.store.getProject(this.activeProject.get() ?? "");
    const project =
      selected ??
      (activeFile ? this.projectForPath(activeFile.path) : undefined) ??
      resolveActive(this.store.getProjects(), null);
    if (!project) {
      new Notice(t("app.noProject"));
      return;
    }
    fn(project);
  }
}

/** Where a looked-up card goes when there's no cursor to anchor it: top centre. */
function centeredRect(): DOMRect {
  const w = activeWindow.innerWidth;
  return new DOMRect(Math.max(0, w / 2 - 160), 80, 1, 1);
}
