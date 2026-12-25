/**
 * Home's project and series menus: the per-book menu (rename, series
 * membership, archive) and the per-series menu (new book, add an existing
 * project, rename, reorder, archive). Extracted from explorer-view.ts.
 */

import { App, Menu, TFile } from "obsidian";
import { t } from "../../i18n";
import { tryFileOp } from "../../lib/notify";
import { addCoverMenuItems } from "../../projects/cover-actions";
import { writeSeries } from "../../projects/index-writer";
import { ProjectStore } from "../../projects/project-store";
import { baseDraftFor, storyArchived } from "../../projects/stories";
import { Project, SeriesInfo, isMultiScene } from "../../projects/types";
import { Series, projectSeries } from "../../series/series";
import {
  ReorderBooksModal,
  addExistingToSeries,
  promptRenameSeries,
} from "../../series/series-actions";
import { SeriesModal } from "../../series/series-modal";
import { type StoryForm, storyForm } from "../../serial/form";
import { nextBookOrder } from "../../series/series-ops";

export interface SeriesMenuCallbacks {
  renameProject(project: Project): void;
  /** One-shot manuscript reorder by each scene's chapter number (#44). */
  sortByChapter(project: Project): void;
  /** Set scene word targets… for this draft's scenes. */
  setSceneTargets(project: Project): void;
  /** Open the New project dialog, optionally preset to a series. */
  newProject(preset?: { series?: SeriesInfo | null }): void;
  /** Open the importer, optionally preset to a series. */
  importBook(preset?: { series?: SeriesInfo | null }): void;
  /** Is this an imported book Remove import… can take back? */
  canRemoveImport(project: Project): boolean;
  removeImport(project: Project): void;
  /** The current Home selection (drives which draft represents each story). */
  activePath(): string | null;
  /** Mark an index path as our own write (softens the resulting refresh). */
  markSelfWrite(path: string): void;
  /** Open the shelf reorder dialog — series and Standalone (#57, #67). */
  reorderShelves(): void;
  /** Home has two or more live shelves to put in order. */
  canReorderShelves(): boolean;
  /** A series was renamed (keeps its shelf's place in the saved order). */
  seriesRenamed(from: string, to: string): void;
  /** Switch a story (all drafts) between novel and serial. */
  setForm(project: Project, form: StoryForm): void;
  /** Archive / unarchive a story (all drafts) — out of sight only. */
  archiveProject(project: Project, archived: boolean): void;
  /** Archive / unarchive every book of a series. */
  archiveSeries(series: Series, archived: boolean): void;
}

export class SeriesMenu {
  constructor(
    private app: App,
    private store: ProjectStore,
    private cb: SeriesMenuCallbacks
  ) {}

  /** Right-click / ⋯ menu on a project: rename + series membership. */
  projectMenu(row: Project): Menu {
    const menu = new Menu();
    menu.addItem((i) =>
      i
        .setTitle(t("home.menu.renameProject"))
        .setIcon("text-cursor-input")
        .onClick(() => this.cb.renameProject(row))
    );
    if (isMultiScene(row.draft)) {
      menu.addItem((i) =>
        i
          .setTitle(t("home.menu.sortByChapter"))
          .setIcon("arrow-down-0-1")
          .onClick(() => this.cb.sortByChapter(row))
      );
      menu.addItem((i) =>
        i
          .setTitle(t("scene.targets.menu"))
          .setIcon("target")
          .onClick(() => this.cb.setSceneTargets(row))
      );
    }
    menu.addSeparator();
    // Series membership is STORY-level (it describes the book): always read
    // and write the base draft, whichever draft the row currently represents —
    // a series tag written to a copy vanishes the moment the story unfocuses,
    // and breaks series codex scoping from the base draft's vantage.
    const projects = this.store.getProjects();
    const project = baseDraftFor(projects, row);
    const info = projectSeries(project);

    menu.addItem((i) =>
      i
        .setTitle(info ? t("home.menu.series") : t("home.menu.addToSeries"))
        .setIcon("library")
        .onClick(() => new SeriesModal(this.app, projects, project, this.cb.activePath()).open())
    );
    if (info) {
      menu.addItem((i) =>
        i
          .setTitle(t("home.menu.removeFromSeries"))
          .setIcon("link-2-off")
          .onClick(() => {
            const file = this.indexFile(project);
            if (!file) return;
            void tryFileOp(
              () => writeSeries(this.app, file, null),
              t("home.menu.removeFromSeriesFailed")
            );
          })
      );
    }
    // Form and archive are story-level (every draft; read off the base draft).
    const serial = storyForm(projects, row) === "serial";
    menu.addItem((i) =>
      i
        .setTitle(serial ? t("serial.form.toNovel") : t("serial.form.toSerial"))
        .setIcon(serial ? "book" : "newspaper")
        .onClick(() => this.cb.setForm(row, serial ? "novel" : "serial"))
    );
    const archived = storyArchived(projects, row);
    menu.addItem((i) =>
      i
        .setTitle(archived ? t("home.menu.unarchiveProject") : t("home.menu.archiveProject"))
        .setIcon(archived ? "archive-restore" : "archive")
        .onClick(() => this.cb.archiveProject(row, !archived))
    );
    // Cover art is story-level too — same base draft.
    menu.addSeparator();
    addCoverMenuItems(menu, this.app, project, (p) => this.cb.markSelfWrite(p));
    if (this.cb.canRemoveImport(project)) {
      menu.addSeparator();
      menu.addItem((i) =>
        i
          .setTitle(t("import.remove.menu"))
          .setIcon("undo-2")
          .onClick(() => this.cb.removeImport(project))
      );
    }
    return menu;
  }

  /** Right-click / ⋯ menu on a series header: grow, rename, reorder. */
  seriesMenu(series: Series): Menu {
    const menu = new Menu();
    const projects = this.store.getProjects();
    this.addBookItems(menu, series, projects);
    menu.addSeparator();
    menu.addItem((i) =>
      i
        .setTitle(t("home.menu.renameSeries"))
        .setIcon("text-cursor-input")
        .onClick(() => void promptRenameSeries(this.app, projects, series, (from, to) => this.cb.seriesRenamed(from, to)))
    );
    menu.addItem((i) =>
      i
        .setTitle(t("home.menu.reorderBooks"))
        .setIcon("list-ordered")
        .onClick(() => new ReorderBooksModal(this.app, projects, series).open())
    );
    // Offered whenever Home has two shelves to order — one series plus the
    // Standalone shelf counts (#67: with one series it used to never show).
    if (this.cb.canReorderShelves()) this.addReorderShelves(menu);
    // A partially archived series offers both: archive the rest, or bring all back.
    const archived = series.books.filter((b) => storyArchived(projects, b)).length;
    menu.addSeparator();
    if (archived < series.books.length) {
      menu.addItem((i) =>
        i
          .setTitle(t("home.menu.archiveSeries"))
          .setIcon("archive")
          .onClick(() => this.cb.archiveSeries(series, true))
      );
    }
    if (archived > 0) {
      menu.addItem((i) =>
        i
          .setTitle(t("home.menu.unarchiveSeries"))
          .setIcon("archive-restore")
          .onClick(() => this.cb.archiveSeries(series, false))
      );
    }
    return menu;
  }

  /** Right-click / ⋯ menu on the Standalone shelf header (#67). */
  standaloneMenu(): Menu {
    const menu = new Menu();
    menu.addItem((i) =>
      i
        .setTitle(t("home.menu.newProject"))
        .setIcon("book-plus")
        .onClick(() => this.cb.newProject())
    );
    menu.addItem((i) =>
      i
        .setTitle(t("import.title"))
        .setIcon("file-input")
        .onClick(() => this.cb.importBook())
    );
    if (this.cb.canReorderShelves()) this.addReorderShelves(menu);
    return menu;
  }

  private addReorderShelves(menu: Menu): void {
    menu.addItem((i) =>
      i
        .setTitle(t("home.menu.reorderShelves"))
        .setIcon("arrow-up-down")
        .onClick(() => this.cb.reorderShelves())
    );
  }

  /** The "+ Add book" card's menu: just the two ways to add a book. */
  addBookMenu(series: Series): Menu {
    const menu = new Menu();
    this.addBookItems(menu, series, this.store.getProjects());
    return menu;
  }

  private addBookItems(menu: Menu, series: Series, projects: Project[]): void {
    menu.addItem((i) =>
      i
        .setTitle(t("home.menu.newBookInSeries"))
        .setIcon("book-plus")
        .onClick(() =>
          this.cb.newProject({ series: { name: series.name, order: nextBookOrder(series.books) } })
        )
    );
    menu.addItem((i) =>
      i
        .setTitle(t("home.menu.addExisting"))
        .setIcon("book-copy")
        .onClick(() => addExistingToSeries(this.app, projects, this.cb.activePath(), series))
    );
    menu.addItem((i) =>
      i
        .setTitle(t("import.intoSeries"))
        .setIcon("file-input")
        .onClick(() => this.cb.importBook({ series: { name: series.name, order: nextBookOrder(series.books) } }))
    );
  }

  private indexFile(project: Project): TFile | null {
    const f = this.app.vault.getAbstractFileByPath(project.vaultPath);
    return f instanceof TFile ? f : null;
  }
}
