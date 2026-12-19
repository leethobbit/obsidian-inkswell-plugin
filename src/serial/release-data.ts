/**
 * A serial's release state, read from the store and the metadata cache: the
 * one gatherer behind the scene-menu actions, Publish → Release, the Track
 * buffer card and the Home line.
 *
 * Settings are story-level (read off the base draft); units come from the
 * draft being looked at (each draft has its own scene notes). Posting state and
 * status come from the metadata cache, so this is synchronous and cheap: no
 * scene body is read here. Words and "Edited since posting" are filled in
 * later by the surfaces that show them.
 */

import { App, TFile } from "obsidian";
import { asRecord } from "../lib/frontmatter";
import { baseDraftFor } from "../projects/stories";
import type { Project } from "../projects/types";
import { SceneMeta, readSceneMeta } from "../scenes/scene-meta";
import { dateKey } from "../tracking/types";
import { storyForm } from "./form";
import { SerialOverview, serialOverview } from "./overview";
import { PostedMeta, readPosted } from "./posted";
import { SerialSettings, bufferFromOf, parseSerial } from "./settings";
import { ReleaseUnit, UnitRelease, releaseUnits, unitReleases } from "./units";

const NOT_POSTED: PostedMeta = { posted: null, postedHash: null };

export interface ReleaseScenes {
  units: ReleaseUnit[];
  /** The scene note per manuscript index (null when it's missing). */
  files: (TFile | null)[];
  /** Scene metadata per manuscript index (null when the note is missing). */
  metas: (SceneMeta | null)[];
  /** Posting state per manuscript index. */
  posted: PostedMeta[];
}

/** Units, notes and per-scene facts for one draft. */
export function releaseScenes(app: App, project: Project): ReleaseScenes {
  const files = project.scenes.map((s) => {
    const f = s.path ? app.vault.getAbstractFileByPath(s.path) : null;
    return f instanceof TFile ? f : null;
  });
  const metas = files.map((f) => (f ? readSceneMeta(app, f) : null));
  const posted = files.map((f) =>
    f ? readPosted(asRecord(app.metadataCache.getFileCache(f)?.frontmatter)) : NOT_POSTED
  );
  const units = releaseUnits(
    project.scenes.map((s, i) => ({ title: s.title, chapter: metas[i]?.chapter, inactive: s.inactive })),
    project.inkswell?.chapters
  );
  return { units, files, metas, posted };
}

export interface ReleaseState extends ReleaseScenes {
  /** The draft the units come from. */
  project: Project;
  settings: SerialSettings;
  /** Per unit, in order. `words` is 0 here: see `withWords`. */
  releases: UnitRelease[];
  overview: SerialOverview;
  today: string;
}

/** Combine the scenes with the settings; `words` by manuscript index (absent = 0). */
function build(
  scenes: ReleaseScenes,
  project: Project,
  settings: SerialSettings,
  today: string,
  words?: readonly number[]
): ReleaseState {
  const releases = unitReleases(
    scenes.units,
    (i) => ({
      posted: scenes.posted[i].posted,
      status: scenes.metas[i]?.status,
      words: words?.[i] ?? 0,
      target: scenes.metas[i]?.targetWords,
    }),
    bufferFromOf(settings)
  );
  return { ...scenes, project, settings, releases, overview: serialOverview(releases, settings, today), today };
}

/** The release state of the draft `project`, or null when its story isn't a serial. */
export function readReleaseState(
  app: App,
  projects: Project[],
  project: Project,
  today = dateKey(new Date())
): ReleaseState | null {
  if (storyForm(projects, project) !== "serial") return null;
  const settings = parseSerial(baseDraftFor(projects, project).inkswell?.serial);
  return build(releaseScenes(app, project), project, settings, today);
}

/** The same state with word counts filled in (`words` by manuscript index). */
export function withWords(state: ReleaseState, words: readonly number[]): ReleaseState {
  return build(state, state.project, state.settings, state.today, words);
}

/** Manuscript indices of the buffer's scenes (the ready chapters in a row from the next one). */
export function bufferIndices(state: ReleaseState): number[] {
  const { next, buffer } = state.overview.summary;
  if (next === null || buffer === 0) return [];
  return state.units.slice(next - 1, next - 1 + buffer).flatMap((u) => u.indices);
}
