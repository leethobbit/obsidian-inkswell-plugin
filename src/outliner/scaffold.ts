/**
 * "Scaffold structure": materialize a beat template as a full Act › Chapter ›
 * Scene skeleton — acts from the template's act boundaries, one generically
 * numbered chapter per beat ("Chapter One", …), one placeholder scene per beat
 * (titled after it, synopsis from its blurb) — and link every beat to its scene.
 *
 * Structure is scaffolded only into an EMPTY outline (no acts/chapters
 * configured, no scene tagged into a chapter); otherwise this degrades to the
 * original behavior — create missing scene files only — and never touches a
 * hand-built outline. Existing scene files are always skipped, so it's safe to
 * re-run. Scene bodies are never written beyond initial creation.
 *
 * Split into analyze (a pure-read dry run, also rendered as the confirmation
 * dialog's preview) and execute (materializes an analysis), so what the dialog
 * shows and what the button does can't drift apart.
 */

import { App, TFile, normalizePath } from "obsidian";
import { asRecord, parseNote } from "../lib/frontmatter";
import { parseDraft } from "../projects/draft-serialization";
import { persistScaffoldIndex } from "../projects/index-writer";
import { ProjectStore } from "../projects/project-store";
import { Project, isMultiScene } from "../projects/types";
import { readSceneMeta, writeSceneMeta } from "../scenes/scene-meta";
import { FolderSettings, sanitizeSegment } from "../settings/folders";
import { BeatAssignment, templateActs } from "./beat-templates";
import { BeatTemplateDef, resolveTemplate } from "./custom-templates";
import { buildOutline } from "./outline";
import { ScaffoldPlan, planScaffold } from "./scaffold-plan";
import { createSceneFile } from "./create-scene";
import { StructureGroup, newStructureId } from "./structure";

/** One beat's slice of the dry run: the scene file it maps to and where it lands. */
export interface ScaffoldItem {
  beatId: string;
  /** Sanitized scene title (= file basename). */
  title: string;
  path: string;
  /** File already present — will be skipped (or adopted, in structure mode). */
  exists: boolean;
  /** The file at `path` isn't a scene this book may adopt: a book's index note
   *  (this one's, with `sceneFolder: /`) or a note the book ignores
   *  (`ignoredFiles`). The beat gets no scene and no link, and the note is
   *  never touched (#23). */
  blocked?: true;
  synopsis: string;
  /** Structure mode only. */
  chapterTitle?: string;
  actTitle?: string;
}

export interface ScaffoldAnalysis {
  /** Empty outline → the full structure will be written. */
  structured: boolean;
  plan: ScaffoldPlan | null;
  items: ScaffoldItem[];
  /** Scene files that would be created. */
  newScenes: number;
  /** Beats that would gain a scene link (assignment currently empty). */
  willLink: number;
  folder: string;
}

/**
 * Dry-run: what would scaffolding this template do right now? Cache-only reads,
 * no writes. Returns null when the project can't be scaffolded (single-scene
 * format, missing index note, or a template id unknown on this device).
 */
export function analyzeScaffold(
  app: App,
  store: ProjectStore,
  project: Project,
  templateId: string,
  customs: BeatTemplateDef[]
): ScaffoldAnalysis | null {
  if (!isMultiScene(project.draft)) return null;
  const template = resolveTemplate(templateId, customs);
  if (!template) return null;
  const indexFile = app.vault.getAbstractFileByPath(project.vaultPath);
  if (!(indexFile instanceof TFile)) return null;

  const folder = store.resolveSceneFolder(indexFile, project.draft.sceneFolder);

  // Structure mode only when the outline is empty. Configured-but-sceneless
  // chapters count as structure (buildOutline surfaces them), so any existing
  // config or chapter-tagged scene routes to the scenes-only fallback.
  // Pre-existing chapterless scenes don't block.
  const structured = outlineEmpty(app, project.inkswell?.acts, project.inkswell?.chapters, project.scenes);

  // planScaffold emits one entry per beat, so plan.scenes[i] pairs with template[i].
  const plan: ScaffoldPlan | null = structured
    ? planScaffold(template, templateActs(templateId))
    : null;

  // Notes a beat-named path may hold that are not this book's to adopt.
  const indexes = new Set([
    project.vaultPath,
    ...store.getProjects().map((p) => p.vaultPath),
    ...store.getUnreadable().map((u) => u.path),
  ]);
  const ignored = new Set(project.draft.ignoredFiles);

  const assignments = project.inkswell?.beats?.assignments ?? {};
  const items: ScaffoldItem[] = [];
  let newScenes = 0;
  let willLink = 0;
  for (let i = 0; i < template.length; i++) {
    const beat = template[i];
    const title = sanitizeSegment(beat.name);
    if (!title) continue;
    const path = normalizePath(folder === "/" ? `${title}.md` : `${folder}/${title}.md`);
    const exists = app.vault.getAbstractFileByPath(path) instanceof TFile;
    const blocked = exists && (indexes.has(path) || ignored.has(title));
    const planScene = plan?.scenes[i];
    items.push({
      beatId: beat.id,
      title,
      path,
      exists,
      ...(blocked ? { blocked: true as const } : {}),
      synopsis: beat.blurb,
      ...(planScene ? { chapterTitle: planScene.chapterTitle, actTitle: planScene.actTitle } : {}),
    });
    if (blocked) continue;
    if (!exists) newScenes += 1;
    const cur = assignments[beat.id] as (BeatAssignment & { scene?: string }) | undefined;
    if (!cur?.scenes?.length && !cur?.scene) willLink += 1;
  }

  return { structured, plan, items, newScenes, willLink, folder };
}

/** A config array read leniently (frontmatter may hold anything). */
function groups(raw: unknown): StructureGroup[] | undefined {
  return Array.isArray(raw) ? (raw as StructureGroup[]) : undefined;
}

/**
 * Is the outline empty: no acts or chapters configured and no scene tagged
 * into a chapter? Scene tags are read off the metadata cache.
 */
function outlineEmpty(
  app: App,
  acts: StructureGroup[] | undefined,
  chapters: StructureGroup[] | undefined,
  scenes: ReadonlyArray<{ title: string; path: string | null; indent: number }>
): boolean {
  const metas = scenes.map((s) => {
    const f = s.path ? app.vault.getAbstractFileByPath(s.path) : null;
    const m = f instanceof TFile ? readSceneMeta(app, f) : {};
    return { title: s.title, path: s.path, indent: s.indent, chapter: m.chapter, act: m.act };
  });
  const tree = buildOutline(acts, chapters, metas);
  return tree.acts.length === 0 && tree.looseChapters.length === 0;
}

/**
 * The same check against the index as it reads NOW, not the panel's render-time
 * project: acts or chapters may have arrived while the confirm dialog was open
 * (Sync, another pane, a chapter-checklist tick), and a scaffold must not lay
 * its structure over them (#40).
 */
async function outlineStillEmpty(app: App, store: ProjectStore, indexFile: TFile): Promise<boolean> {
  const data = parseNote(await app.vault.read(indexFile)).data;
  const draft = parseDraft(data["longform"], indexFile.basename);
  if (!draft || !isMultiScene(draft)) return false;
  const ink = asRecord(data["inkswell"]);
  const folder = store.resolveSceneFolder(indexFile, draft.sceneFolder);
  const scenes = draft.scenes.map((s) => {
    const path = normalizePath(folder === "/" ? `${s.title}.md` : `${folder}/${s.title}.md`);
    return { ...s, path: app.vault.getAbstractFileByPath(path) instanceof TFile ? path : null };
  });
  return outlineEmpty(app, groups(ink["acts"]), groups(ink["chapters"]), scenes);
}

export interface ScaffoldResult {
  /** Scene files newly added to the manuscript index. */
  scenes: number;
  /** Chapters / acts written (0 when the outline already had structure). */
  chapters: number;
  acts: number;
  /** Whether the full structure was scaffolded (empty outline) or scenes only. */
  structured: boolean;
}

const NOTHING: ScaffoldResult = { scenes: 0, chapters: 0, acts: 0, structured: false };

/** Materialize an analysis (from {@link analyzeScaffold}, same project/template). */
export async function scaffoldFromTemplate(
  app: App,
  store: ProjectStore,
  settings: FolderSettings,
  project: Project,
  templateId: string,
  customs: BeatTemplateDef[],
  analysis?: ScaffoldAnalysis | null
): Promise<ScaffoldResult> {
  const draft = project.draft;
  if (!isMultiScene(draft)) return NOTHING;
  const a = analysis ?? analyzeScaffold(app, store, project, templateId, customs);
  if (!a) return NOTHING;
  const indexFile = app.vault.getAbstractFileByPath(project.vaultPath);
  if (!(indexFile instanceof TFile)) return NOTHING;

  const { folder } = a;
  // The dialog's analysis came from the panel's render-time project: lay down
  // structure only if the outline is STILL empty, else scaffold scenes only —
  // never more than the dialog promised (#40).
  const plan = a.structured && (await outlineStillEmpty(app, store, indexFile)) ? a.plan : null;
  if (folder && folder !== "/" && !app.vault.getAbstractFileByPath(folder)) {
    try {
      await app.vault.createFolder(folder);
    } catch {
      /* already exists / race — ignore */
    }
  }

  const items = a.items.filter((it) => !it.blocked);
  const beatScene = new Map<string, string>(); // beat id → existing scene title
  for (const item of items) {
    const structurePatch = plan && item.chapterTitle
      ? { chapter: item.chapterTitle, act: item.actTitle }
      : {};
    if (!item.exists) {
      await createSceneFile(app, settings, draft, item.path, item.title, {
        synopsis: item.synopsis,
        ...structurePatch,
      });
    } else if (plan && item.chapterTitle) {
      // Adopt a pre-existing beat-named scene into its chapter. Safe: an empty
      // outline guarantees no scene carries a chapter string yet.
      const f = app.vault.getAbstractFileByPath(item.path);
      if (f instanceof TFile) await writeSceneMeta(app, f, structurePatch);
    }
    beatScene.set(item.beatId, item.title);
  }

  // ONE index transaction: append the new scenes (dup-guarded against the
  // CURRENT list), write the acts/chapters config (only while the CURRENT
  // outline has none — structure that arrived during the create loop is kept),
  // and link each beat to its scene where the CURRENT assignment is empty — a
  // beat note or link saved while the scaffold ran is never overwritten.
  // Appending scenes in template order leaves the manuscript
  // act→chapter→scene contiguous.
  const actGroups = plan
    ? plan.acts.map((act) => ({ id: newStructureId(), title: act.title }))
    : undefined;
  const chapterGroups =
    plan && actGroups
      ? plan.chapters.map((c) => ({
          id: newStructureId(),
          title: c.title,
          actId: actGroups[c.actIndex].id,
        }))
      : undefined;
  const { addedScenes, structureWritten } = await persistScaffoldIndex(app, indexFile, {
    additions: items.map((it) => ({ title: it.title, indent: 0 })),
    acts: actGroups,
    chapters: chapterGroups,
    beatLinks: beatScene,
    templateId,
  });
  const structured = plan !== null && structureWritten;

  return {
    scenes: addedScenes,
    chapters: structured ? plan.chapters.length : 0,
    acts: structured ? plan.acts.length : 0,
    structured,
  };
}
