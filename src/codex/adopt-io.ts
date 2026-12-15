/**
 * Using a note the writer already has as a codex entry — the I/O half (the
 * rules are in adopt.ts). Two ways in:
 *  - {@link createOrAdoptEntity}: Codex → New and Quick Codex. When a note with
 *    the new entry's name already exists, the writer chooses: use it, or make
 *    a new note anyway (a real-world "Paris" note beside the novel's Paris).
 *  - {@link addNoteToCodex}: the file menu / command on the note itself.
 * Adopting writes frontmatter only (`adoptEntity`); the note stays where it is.
 */

import { App, FuzzySuggestModal, Modal, Notice, Setting, TFile } from "obsidian";
import { t } from "../i18n";
import { Project } from "../projects/types";
import { resolveTemplateFolder, sanitizeSegment } from "../settings/folders";
import { buildClassifierIndex } from "../tracking/classify";
import { AdoptContext, isAdoptable, pickAdoptable } from "./adopt";
import { defaultScopeForProject, describeCreateScope } from "./codex-scope";
import { CodexSettings, adoptEntity, createEntityForProject } from "./codex-store";
import { CategoryDef, categoryDisplayLabel } from "./types";

function adoptContext(settings: CodexSettings, projects: Project[]): AdoptContext {
  return { index: buildClassifierIndex(projects), templateFolder: resolveTemplateFolder(settings) };
}

function frontmatterOf(app: App, file: TFile): Record<string, unknown> | undefined {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion -- tames Obsidian's `any`-typed frontmatter
  return app.metadataCache.getFileCache(file)?.frontmatter as Record<string, unknown> | undefined;
}

/** Whether `file` may become a codex entry (see `isAdoptable`). */
export function canAdoptNote(
  app: App,
  settings: CodexSettings,
  projects: Project[],
  file: TFile
): boolean {
  return isAdoptable(
    { path: file.path, extension: file.extension, frontmatter: frontmatterOf(app, file) },
    adoptContext(settings, projects)
  );
}

/** The existing note a new entry called `name` would duplicate, or null. */
export function findAdoptableNote(
  app: App,
  settings: CodexSettings,
  projects: Project[],
  name: string
): TFile | null {
  const safe = sanitizeSegment(name);
  if (!safe) return null;
  const key = safe.toLowerCase();
  const notes = app.vault
    .getMarkdownFiles()
    .filter((f) => f.basename.toLowerCase() === key)
    .map((file) => ({
      file,
      path: file.path,
      basename: file.basename,
      extension: file.extension,
      frontmatter: frontmatterOf(app, file),
    }));
  if (notes.length === 0) return null;
  const target = app.metadataCache.getFirstLinkpathDest(safe, "");
  return pickAdoptable(safe, notes, adoptContext(settings, projects), target?.path ?? null)?.file ?? null;
}

type UseExistingChoice = "use" | "new" | null;

/** "You already have a note called Anna": use it, create a new one, or cancel. */
class UseExistingNoteModal extends Modal {
  private choice: UseExistingChoice = null;

  constructor(
    app: App,
    private opts: { file: TFile; typeLabel: string; scopeHint: string },
    private cb: (choice: UseExistingChoice) => void
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    const { file } = this.opts;
    contentEl.createEl("h3", { text: t("codex.adopt.title", { name: file.basename }) });
    contentEl.createEl("p").createEl("code", { text: file.path });
    contentEl.createEl("p", { text: t("codex.adopt.body", { type: this.opts.typeLabel }) });
    contentEl.createEl("p", { text: this.opts.scopeHint });
    contentEl.createEl("p", { text: t("codex.adopt.newWarning", { name: file.basename }) });
    new Setting(contentEl)
      .addButton((b) => {
        b.setButtonText(t("codex.adopt.use"))
          .setCta()
          .onClick(() => this.pick("use"));
        // Enter takes the safe default (no second note); Escape still cancels.
        window.setTimeout(() => b.buttonEl.focus(), 0);
      })
      .addButton((b) => b.setButtonText(t("codex.adopt.createNew")).onClick(() => this.pick("new")))
      .addButton((b) => b.setButtonText(t("common.cancel")).onClick(() => this.close()));
  }

  private pick(choice: UseExistingChoice): void {
    this.choice = choice;
    this.close();
  }

  onClose(): void {
    this.contentEl.empty();
    this.cb(this.choice);
  }
}

/**
 * The create step behind Codex → New and Quick Codex. When the writer already
 * has a note with this name, ask before making a second one; "Use it" turns
 * that note into the entry (with the same scope a new entry would get).
 * Null when the writer cancelled or the name is unusable.
 */
export async function createOrAdoptEntity(
  app: App,
  settings: CodexSettings,
  projects: Project[],
  active: Project | null,
  def: CategoryDef,
  name: string
): Promise<TFile | null> {
  const existing = findAdoptableNote(app, settings, projects, name);
  if (existing) {
    const scope = defaultScopeForProject(active, projects);
    const choice = await new Promise<UseExistingChoice>((resolve) =>
      new UseExistingNoteModal(
        app,
        { file: existing, typeLabel: categoryDisplayLabel(def), scopeHint: describeCreateScope(scope) },
        resolve
      ).open()
    );
    if (choice === null) return null;
    if (choice === "use") {
      // False means it became an entry meanwhile: it's still the note to use.
      await adoptEntity(app, existing, def.id, scope);
      return existing;
    }
  }
  return createEntityForProject(app, settings, projects, active, def, name);
}

/** Pick the type a note joins the Codex as. */
class CodexTypeSuggest extends FuzzySuggestModal<CategoryDef> {
  private picked = false;

  constructor(
    app: App,
    name: string,
    private categories: CategoryDef[],
    private cb: (def: CategoryDef | null) => void
  ) {
    super(app);
    this.setPlaceholder(t("codex.adopt.pickType", { name }));
  }

  getItems(): CategoryDef[] {
    return this.categories;
  }

  getItemText(def: CategoryDef): string {
    return categoryDisplayLabel(def);
  }

  onChooseItem(def: CategoryDef): void {
    this.picked = true;
    this.cb(def);
  }

  onClose(): void {
    super.onClose();
    // onChooseItem runs after onClose in Obsidian: defer the "cancelled" answer.
    window.setTimeout(() => {
      if (!this.picked) this.cb(null);
    }, 0);
  }
}

/**
 * "Add to Codex as…" on a note the writer already has: pick a type and tag the
 * note. The note gets the scope a new entry would (the active book's series,
 * else the book; global with none). A notice confirms it; Inkswell doesn't
 * open, so tagging a folder of notes one after another stays quick.
 */
export async function addNoteToCodex(
  app: App,
  settings: CodexSettings,
  projects: Project[],
  active: Project | null,
  categories: CategoryDef[],
  file: TFile
): Promise<void> {
  const def = await new Promise<CategoryDef | null>((resolve) =>
    new CodexTypeSuggest(app, file.basename, categories, resolve).open()
  );
  if (!def) return;
  const scope = defaultScopeForProject(active, projects);
  const adopted = await adoptEntity(app, file, def.id, scope);
  if (!adopted) {
    new Notice(t("codex.adopt.already", { name: file.basename }));
    return;
  }
  new Notice(t("codex.adopt.done", { name: file.basename, type: categoryDisplayLabel(def) }));
}
