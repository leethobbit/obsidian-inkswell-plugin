/**
 * Revision log companion (sidebar): what's left to fix in the scene you're writing —
 * its draft markers and logged decisions — using the same panel as Write's
 * Revision column. Clicking a marker goes to it, in Write or in the note
 * (Settings → "Open scenes from the sidebar in").
 */

import { TFile, WorkspaceLeaf } from "obsidian";
import type InkswellPlugin from "../../main";
import { stripFrontmatter } from "../lib/frontmatter";
import { GapHit, markerSet } from "../lib/placeholders";
import { Project } from "../projects/types";
import { RevisionSidebar } from "../revisions/revision-sidebar";
import type { SceneClick } from "../scenes/scene-clicks";
import { CompanionView } from "./companion-view";
import { CompanionId } from "./registry";

export class TodosCompanionView extends CompanionView {
  private panel: RevisionSidebar;
  /** The element the panel was last drawn into. */
  private host: HTMLElement | null = null;

  constructor(leaf: WorkspaceLeaf, plugin: InkswellPlugin) {
    super(leaf, plugin);
    this.panel = new RevisionSidebar(
      this.app,
      plugin.store,
      plugin.activeProject,
      (path, hit, click) => void this.openMarker(path, hit, click),
      () => markerSet(plugin.settings.listOverrides.markers)
    );
  }

  async onOpen(): Promise<void> {
    await super.onOpen();
    // Markers live in the prose: refresh after the current scene is saved.
    this.registerEvent(
      this.app.vault.on("modify", (file) => {
        if (file.path === this.plugin.currentScene.get()) this.requestRender();
      })
    );
  }

  protected companionId(): CompanionId {
    return "todos";
  }

  protected opensScenes(): boolean {
    return true;
  }

  protected openInInkswell(): void {
    void this.plugin.openTodos();
  }

  /** The marker's place is counted in the scene's body; a note tab counts the
   *  properties above it too. */
  private async openMarker(path: string, hit: GapHit, click: SceneClick): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return;
    const text = await this.app.vault.cachedRead(file);
    const above = text.slice(0, text.length - stripFrontmatter(text).length).split("\n").length - 1;
    this.openScene(file, click, { from: hit.from, to: hit.to, line: above + hit.line - 1 });
  }

  protected renderBody(body: HTMLElement, project: Project): void {
    this.host = body.createDiv({ cls: "inkswell-companion__todos" });
    this.panel.render(this.host, this.sceneFile(project));
  }

  /** A scene switch or a save updates the list in place (a long book's list
   *  cost ~100 ms to draw again). */
  protected updateBody(body: HTMLElement, project: Project): boolean {
    const host = this.host;
    if (!host || host.parentElement !== body) return false;
    return this.panel.update(host, this.sceneFile(project));
  }

  /** A new scene starts at the top, where its group is, as a fresh draw did. */
  protected onSceneChanged(): void {
    if (this.body) this.body.scrollTop = 0;
    super.onSceneChanged();
  }
}
