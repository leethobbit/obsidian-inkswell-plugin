/**
 * The Act › Chapter › Scene outline tree (pure, Obsidian-free, unit-tested).
 *
 * This is the authoritative structural model. The manuscript's flat, ordered
 * scene list (`longform.scenes`) and each scene's `act`/`chapter` strings are
 * DERIVED output that Inkswell writes from this tree — not the source of truth.
 * Compatibility is preserved: `serializeOutline` still yields a valid indented
 * scene list and the StoryLine-compatible scene strings.
 *
 * Identity: acts/chapters by stable `id` (from structure.ts); scenes by `title`
 * (a scene's title is its file basename — unique within a project, as Longform
 * requires). A chapter is a run of consecutive scenes, NOT every scene with its
 * title, so chapters may share a name (#58; see `chapterRuns`). Nesting is
 * optional — a chapter may be act-less (loose) and a scene may be chapter-less
 * (unassigned); those live in dedicated buckets.
 *
 * The buckets say what belongs where, not where it reads: `reading` holds the
 * manuscript position of every chapter and unassigned scene, whatever bucket
 * it's in. An edit repositions only what it moves, so a prologue outside the
 * acts stays first when some other chapter is renamed (#102).
 */

import { IndentedScene } from "../projects/types";
import { StructureGroup, newStructureId } from "./structure";

export interface SceneRef {
  title: string;
  path: string | null;
  indent: number;
}
export interface ChapterNode {
  id: string;
  title: string;
  targetWords?: number;
  scenes: SceneRef[];
}
export interface ActNode {
  id: string;
  title: string;
  chapters: ChapterNode[];
}
export interface OutlineTree {
  acts: ActNode[];
  /** Chapters not assigned to any act. */
  looseChapters: ChapterNode[];
  /** Scenes not assigned to any chapter. */
  unassignedScenes: SceneRef[];
  /**
   * The manuscript, front to back: a {@link chapterKey} per chapter and a
   * {@link sceneKey} per unassigned scene. Carry it along when copying a tree.
   * Read it through {@link readingBlocks}, which skips keys whose node is gone
   * and places nodes it doesn't name (`[]` = acts, then act-less chapters, then
   * unassigned scenes), so a node is never lost for want of a key.
   */
  reading: string[];
}

/** A piece of the manuscript: a chapter (maybe empty) or an unassigned scene. */
export type ReadingBlock =
  | { kind: "chapter"; chapter: ChapterNode; act: ActNode | null }
  | { kind: "scene"; scene: SceneRef };

const chapterKey = (id: string): string => `chapter:${id}`;
const sceneKey = (title: string): string => `scene:${title}`;

/** A chapter as it occurs in the manuscript: a run of consecutive scenes. */
export interface ChapterRun {
  /** Stable node id: the paired config entry's id, else derived
   *  (`c:<title>`, then `c:<title>~2`, `~3`… for further runs of that title). */
  id: string;
  title: string;
  /** Manuscript indices of the run's scenes (consecutive, ascending). */
  indices: number[];
  /** The config entry this run is paired with, if any. */
  cfg?: StructureGroup;
}

export interface ChapterRunsResult {
  /** Populated chapters, manuscript order. */
  runs: ChapterRun[];
  /** Config entries no run claimed — planned (empty) chapters, config order. */
  planned: Array<{ id: string; cfg: StructureGroup }>;
  /** Manuscript indices of scenes with no chapter string. */
  unassigned: number[];
}

/**
 * THE chapter model (#58): split the manuscript into chapters and pair each
 * with its config entry. Every chapter surface derives from this (directly or
 * via `buildOutline`) — never group scenes by chapter string with a Map, which
 * merges two chapters that share a name.
 *
 *  - A run is consecutive scenes with the same (trimmed) chapter string. A new
 *    run also starts at a valid ANCHOR — a scene some config entry names as its
 *    `firstScene` whose own chapter string equals that entry's title — so two
 *    same-named chapters side by side stay apart. Blank strings are unassigned
 *    and break runs.
 *  - Pairing: an anchored run takes its anchoring entry; every other run takes
 *    the first unclaimed entry with its title, in config order (projects saved
 *    before anchors existed behave exactly as before); otherwise its id is
 *    derived. Entries no run claims are planned chapters.
 *
 * Pure and deterministic, so it's unit-testable.
 */
export function chapterRuns(
  scenes: ReadonlyArray<{ title: string; chapter?: string }>,
  chapters: StructureGroup[] | undefined
): ChapterRunsResult {
  const cfgs = (chapters ?? []).filter((c) => c && typeof c.title === "string");
  const labels = scenes.map((s) => (s.chapter ?? "").trim());
  const indexOf = new Map<string, number>();
  scenes.forEach((s, i) => {
    if (!indexOf.has(s.title)) indexOf.set(s.title, i);
  });

  // Valid anchors: scene index → the entry it opens (first entry wins).
  const anchorAt = new Map<number, StructureGroup>();
  for (const c of cfgs) {
    if (typeof c.firstScene !== "string") continue;
    const i = indexOf.get(c.firstScene);
    if (i === undefined || !labels[i] || labels[i] !== c.title || anchorAt.has(i)) continue;
    anchorAt.set(i, c);
  }

  const runs: ChapterRun[] = [];
  const unassigned: number[] = [];
  let cur: ChapterRun | null = null;
  labels.forEach((label, i) => {
    if (!label) {
      unassigned.push(i);
      cur = null;
      return;
    }
    if (cur && cur.title === label && !anchorAt.has(i)) {
      cur.indices.push(i);
      return;
    }
    cur = { id: "", title: label, indices: [i] };
    runs.push(cur);
  });

  // Pair: anchored runs first (exact), then title order for the rest.
  const claimed = new Set<StructureGroup>();
  for (const run of runs) {
    const cfg = anchorAt.get(run.indices[0]);
    if (cfg) {
      run.cfg = cfg;
      claimed.add(cfg);
    }
  }
  for (const run of runs) {
    if (run.cfg) continue;
    const cfg = cfgs.find((c) => c.title === run.title && !claimed.has(c));
    if (cfg) {
      run.cfg = cfg;
      claimed.add(cfg);
    }
  }

  // Ids: config ids win; derived ids are deterministic and never collide. The
  // first run of a title derives `c:<title>`; a later run of the same title
  // (configured or not before it) derives `c:<title>~<n>` — the marker
  // `serializeOutline` uses to drop it once emptied.
  const used = new Set<string>();
  for (const c of cfgs) if (typeof c.id === "string" && c.id) used.add(c.id);
  const derive = (title: string, occurrence: number): string => {
    let n = occurrence;
    let id = n > 1 ? `c:${title}~${n}` : `c:${title}`;
    while (used.has(id)) id = `c:${title}~${++n}`;
    used.add(id);
    return id;
  };
  const taken = new Set<string>();
  const idFor = (cfg: StructureGroup | undefined, title: string, occurrence: number): string => {
    const own = cfg && typeof cfg.id === "string" && cfg.id && !taken.has(cfg.id) ? cfg.id : null;
    const id = own ?? derive(title, occurrence);
    taken.add(id);
    return id;
  };
  const seen = new Map<string, number>();
  for (const run of runs) {
    const occurrence = (seen.get(run.title) ?? 0) + 1;
    seen.set(run.title, occurrence);
    run.id = idFor(run.cfg, run.title, occurrence);
  }
  const planned = cfgs
    .filter((c) => !claimed.has(c))
    .map((cfg) => ({ id: idFor(cfg, cfg.title, 1), cfg }));

  return { runs, planned, unassigned };
}

/**
 * The runs as the manuscript has them once archived scenes are left out
 * (`isArchived` takes a manuscript index): each run keeps only its counted
 * members, and a run of nothing but archived scenes is dropped. Work the runs
 * out on the FULL scene list first and filter after: dropping scenes before
 * {@link chapterRuns} would lose an archived anchor scene and merge two
 * same-named chapters. Indices still point into the full list. Pure.
 */
export function countedRuns(
  runs: readonly ChapterRun[],
  isArchived: (index: number) => boolean
): ChapterRun[] {
  const out: ChapterRun[] = [];
  for (const run of runs) {
    const indices = run.indices.filter((i) => !isArchived(i));
    if (indices.length) out.push({ ...run, indices });
  }
  return out;
}

/** An id `chapterRuns` derived for a second-or-later unconfigured run of a
 *  title — an artifact of the split, dropped once it empties. */
export function isDerivedDuplicateId(id: string): boolean {
  return /^c:.*~\d+$/.test(id);
}

/**
 * Reconstruct the tree from the stored config arrays + the manuscript scenes.
 *
 * Chapters come from {@link chapterRuns}: config is authoritative for
 * id/target/`actId` and for the order of planned entries. Existing projects
 * carry chapter/act *strings* on scenes with little or no config — so a run
 * with no config entry is **adopted** with a derived id, and its act is
 * *inferred* from its scenes' `act` string (a derived act gets id `a:<title>`).
 * This makes the first render mirror the project's current implicit structure;
 * once the user drags or edits, `applyOutline` persists everything explicitly.
 * Deterministic (no random), so it's unit-testable.
 *
 * Ordering: chapters by manuscript position, planned ones where the config
 * array has them ({@link readingOf}); acts by config order, then derived acts
 * by first appearance. A scene with no chapter is unassigned.
 */
export function buildOutline(
  acts: StructureGroup[] | undefined,
  chapters: StructureGroup[] | undefined,
  scenes: Array<{ title: string; path: string | null; indent: number; chapter?: string; act?: string }>
): OutlineTree {
  const actCfg = acts ?? [];
  const actCfgById = new Map(actCfg.map((a) => [a.id, a] as const));
  const actCfgByTitle = new Map(actCfg.map((a) => [a.title, a] as const));
  const refs: SceneRef[] = scenes.map((s) => ({ title: s.title, path: s.path, indent: s.indent }));
  const { runs, planned, unassigned } = chapterRuns(scenes, chapters);

  // 1. Each chapter's node + its act id (config wins; else inferred from the
  //    run's scenes' act strings, first non-blank).
  const derivedActId = (title: string) => `a:${title}`;
  const resolved = new Map<string, { node: ChapterNode; actId: string | null }>();
  for (const run of runs) {
    const cfg = run.cfg;
    const actGuess = run.indices.map((i) => (scenes[i].act ?? "").trim()).find((a) => a);
    let actId: string | null = null;
    if (cfg?.actId && actCfgById.has(cfg.actId)) actId = cfg.actId;
    else if (actGuess) actId = actCfgByTitle.get(actGuess)?.id ?? derivedActId(actGuess);
    resolved.set(run.id, {
      node: {
        id: run.id,
        title: run.title,
        ...(cfg?.targetWords ? { targetWords: cfg.targetWords } : {}),
        scenes: run.indices.map((i) => refs[i]),
      },
      actId,
    });
  }
  for (const { id, cfg } of planned) {
    resolved.set(id, {
      node: { id, title: cfg.title, ...(cfg.targetWords ? { targetWords: cfg.targetWords } : {}), scenes: [] },
      actId: cfg.actId && actCfgById.has(cfg.actId) ? cfg.actId : null,
    });
  }

  // 2. Build the act list: configured acts (array order) + derived acts (by first
  //    appearance among chapters), then attach chapters in reading order.
  //    Chapters with no act are loose.
  const { chapterIds, reading } = readingOrder(scenes, runs, planned, unassigned, chapters);
  const actNodeById = new Map<string, ActNode>();
  const actOrder: ActNode[] = [];
  const ensureAct = (id: string, title: string) => {
    let node = actNodeById.get(id);
    if (!node) {
      node = { id, title, chapters: [] };
      actNodeById.set(id, node);
      actOrder.push(node);
    }
    return node;
  };
  for (const a of actCfg) ensureAct(a.id, a.title); // configured acts first, in array order
  const looseChapters: ChapterNode[] = [];
  for (const id of chapterIds) {
    const { node, actId } = resolved.get(id)!;
    if (!actId) {
      looseChapters.push(node);
      continue;
    }
    const actTitle = actCfgById.get(actId)?.title ?? actId.replace(/^a:/, "");
    ensureAct(actId, actTitle).chapters.push(node);
  }

  return { acts: actOrder, looseChapters, unassignedScenes: unassigned.map((i) => refs[i]), reading };
}

/**
 * The manuscript as chapters and unassigned scenes. Populated chapters and
 * scenes sit where the scene list has them. A planned (empty) chapter has no
 * scene to say where it goes, so the config array does: after the populated
 * chapters listed before it and ahead of the ones listed after it. Chapters the
 * config doesn't list come first where that leaves a choice, so a planned
 * chapter at the end of the list stays last. With no populated chapter listed
 * at all, planned ones follow the last chapter (and come before the unassigned
 * scenes when there is none).
 */
function readingOrder(
  scenes: ReadonlyArray<{ title: string }>,
  runs: readonly ChapterRun[],
  planned: ChapterRunsResult["planned"],
  unassigned: readonly number[],
  chapters: StructureGroup[] | undefined
): { chapterIds: string[]; reading: string[] } {
  const chapterAt = new Map(runs.map((r) => [r.indices[0], r.id] as const));
  const looseAt = new Set(unassigned);
  const startOf = new Map<StructureGroup, number>();
  for (const r of runs) if (r.cfg) startOf.set(r.cfg, r.indices[0]);
  const plannedId = new Map(planned.map((p) => [p.cfg, p.id] as const));

  // Planned chapters by the start of the chapter they follow (-1 = none), or,
  // when they're listed ahead of every populated chapter, before the first one.
  const listed = [...startOf.values()].sort((a, b) => a - b);
  const lead = listed.length > 0 ? listed[0] : -1;
  const leading: string[] = [];
  const after = new Map<number, string[]>();
  let latest = -1;
  for (const cfg of chapters ?? []) {
    latest = Math.max(latest, startOf.get(cfg) ?? -1);
    const id = plannedId.get(cfg);
    if (id === undefined) continue;
    if (latest < 0 && lead >= 0) {
      leading.push(id);
      continue;
    }
    const end = listed.find((start) => start > latest) ?? scenes.length;
    const follows = runs.reduce((at, r) => (r.indices[0] < end ? r.indices[0] : at), -1);
    const list = after.get(follows);
    if (list) list.push(id);
    else after.set(follows, [id]);
  }

  const chapterIds: string[] = [];
  const reading: string[] = [];
  const put = (id: string) => {
    chapterIds.push(id);
    reading.push(chapterKey(id));
  };
  after.get(-1)?.forEach(put);
  scenes.forEach((s, i) => {
    if (looseAt.has(i)) reading.push(sceneKey(s.title));
    const id = chapterAt.get(i);
    if (id === undefined) return;
    if (i === lead) leading.forEach(put);
    put(id);
    after.get(i)?.forEach(put);
  });
  return { chapterIds, reading };
}

// --- Reading order ----------------------------------------------------------

/** Where an empty act's chapter belongs: before the next act that has chapters,
 *  else after the last one that has; -1/-1 when no act has any. */
function actWindow(tree: OutlineTree, reading: readonly string[], actIndex: number): { from: number; to: number } {
  const at = (a: ActNode): number[] =>
    a.chapters.map((c) => reading.indexOf(chapterKey(c.id))).filter((i) => i >= 0);
  let from = -1;
  let to = -1;
  for (let i = actIndex - 1; i >= 0 && from < 0; i--) from = Math.max(-1, ...at(tree.acts[i]));
  for (let i = actIndex + 1; i < tree.acts.length && to < 0; i++) {
    const starts = at(tree.acts[i]);
    if (starts.length > 0) to = Math.min(...starts);
  }
  return { from, to };
}

/** The slot after the last chapter; the front when there is none. */
function afterLastChapter(reading: readonly string[]): number {
  for (let i = reading.length - 1; i >= 0; i--) if (reading[i].startsWith("chapter:")) return i + 1;
  return 0;
}

/** The slot for a chapter new to `act`: after the act's last chapter; in an
 *  empty act, where the act itself reads. */
function slotInAct(tree: OutlineTree, reading: readonly string[], actIndex: number): number {
  const own = tree.acts[actIndex].chapters.map((c) => reading.indexOf(chapterKey(c.id)));
  const last = Math.max(-1, ...own);
  if (last >= 0) return last + 1;
  const { from, to } = actWindow(tree, reading, actIndex);
  if (to >= 0) return to;
  if (from >= 0) return from + 1;
  const first = reading.findIndex((k) => k.startsWith("chapter:"));
  return Math.max(0, first);
}

/** `tree.reading` with exactly one key per node: keys of vanished nodes are
 *  dropped, nodes without one get the place a new node of their kind takes. */
function readingOf(tree: OutlineTree): string[] {
  const missing = new Map<string, number>();
  const expect = (key: string) => missing.set(key, (missing.get(key) ?? 0) + 1);
  for (const c of allChapters(tree)) expect(chapterKey(c.id));
  for (const s of tree.unassignedScenes) expect(sceneKey(s.title));
  const claim = (key: string): boolean => {
    const n = missing.get(key) ?? 0;
    if (n > 0) missing.set(key, n - 1);
    return n > 0;
  };
  const reading = tree.reading.filter(claim);
  tree.acts.forEach((a, i) =>
    a.chapters.forEach((c, k) => {
      if (!claim(chapterKey(c.id))) return;
      const prev = k > 0 ? reading.indexOf(chapterKey(a.chapters[k - 1].id)) : -1;
      reading.splice(prev >= 0 ? prev + 1 : slotInAct(tree, reading, i), 0, chapterKey(c.id));
    })
  );
  for (const c of tree.looseChapters) {
    if (claim(chapterKey(c.id))) reading.splice(afterLastChapter(reading), 0, chapterKey(c.id));
  }
  for (const s of tree.unassignedScenes) if (claim(sceneKey(s.title))) reading.push(sceneKey(s.title));
  return reading;
}

/** The whole outline front to back, as the manuscript has it. */
export function readingBlocks(tree: OutlineTree): ReadingBlock[] {
  const blocks = new Map<string, ReadingBlock[]>();
  const add = (key: string, block: ReadingBlock) => {
    const list = blocks.get(key);
    if (list) list.push(block);
    else blocks.set(key, [block]);
  };
  for (const act of tree.acts) for (const chapter of act.chapters) add(chapterKey(chapter.id), { kind: "chapter", chapter, act });
  for (const chapter of tree.looseChapters) add(chapterKey(chapter.id), { kind: "chapter", chapter, act: null });
  for (const s of tree.unassignedScenes) add(sceneKey(s.title), { kind: "scene", scene: s });
  return readingOf(tree).map((key) => blocks.get(key)!.shift()!);
}

/** The outline's top level: an act, or neighbouring chapters outside any act. */
export type TopLevelPart = { kind: "act"; act: ActNode } | { kind: "chapters"; chapters: ChapterNode[] };

/**
 * Acts in their own order, with each act-less chapter where it reads: ahead of
 * the first act that starts after it. (One in the middle of an act can't be
 * drawn there, so it follows that act.) An empty act sits with the next act
 * that has chapters; with none after it, before the act-less chapters.
 */
export function topLevel(tree: OutlineTree): TopLevelPart[] {
  const startOf = new Map<ActNode, number>();
  const loose: Array<{ at: number; chapter: ChapterNode }> = [];
  readingBlocks(tree).forEach((b, at) => {
    if (b.kind !== "chapter") return;
    if (!b.act) loose.push({ at, chapter: b.chapter });
    else if (!startOf.has(b.act)) startOf.set(b.act, at);
  });
  const parts: TopLevelPart[] = [];
  const takeBefore = (end: number) => {
    const chapters: ChapterNode[] = [];
    while (loose.length > 0 && loose[0].at < end) chapters.push(loose.shift()!.chapter);
    if (chapters.length > 0) parts.push({ kind: "chapters", chapters });
  };
  tree.acts.forEach((act, i) => {
    const next = tree.acts.slice(i).find((a) => startOf.has(a));
    if (next) takeBefore(startOf.get(next)!);
    parts.push({ kind: "act", act });
  });
  takeBefore(Infinity);
  return parts;
}

export interface OutlineWrites {
  /** New manuscript order (flattened tree). */
  order: IndentedScene[];
  /** sceneTitle → chapter string to write ("" clears). */
  sceneChapter: Map<string, string>;
  /** sceneTitle → act string to write ("" clears). */
  sceneAct: Map<string, string>;
  /** Rebuilt acts config array (order preserved). */
  acts: StructureGroup[];
  /** Rebuilt chapters config array (reading order, which is what places an
   *  empty chapter on the next build; actId set). */
  chapters: StructureGroup[];
}

/**
 * Flatten the tree back into the derived writes. Manuscript order is the tree's
 * reading order, so a tree nobody moved anything in writes back the order it
 * was built from (#102). Each scene keeps its own `indent`. Scene strings are denormalized: a scene's
 * `chapter` = its chapter title, its `act` = that chapter's act title (blank when
 * loose/unassigned). Each populated chapter records its `firstScene`, which is
 * what keeps two same-named chapters apart on the next build.
 */
export function serializeOutline(tree: OutlineTree): OutlineWrites {
  const order: IndentedScene[] = [];
  const sceneChapter = new Map<string, string>();
  const sceneAct = new Map<string, string>();
  const acts: StructureGroup[] = [];
  const chapters: StructureGroup[] = [];

  const emitChapter = (c: ChapterNode, actTitle: string, actId: string | undefined) => {
    // A second same-named run the build split off, now emptied (its scenes were
    // dragged back where they belong): nothing to keep.
    if (c.scenes.length === 0 && isDerivedDuplicateId(c.id)) return;
    chapters.push({
      id: c.id,
      title: c.title,
      ...(c.targetWords ? { targetWords: c.targetWords } : {}),
      ...(actId ? { actId } : {}),
      ...(c.scenes.length > 0 ? { firstScene: c.scenes[0].title } : {}),
    });
    for (const s of c.scenes) {
      order.push({ title: s.title, indent: s.indent });
      sceneChapter.set(s.title, c.title);
      sceneAct.set(s.title, actTitle);
    }
  };

  for (const a of tree.acts) acts.push({ id: a.id, title: a.title });
  for (const b of readingBlocks(tree)) {
    if (b.kind === "chapter") {
      emitChapter(b.chapter, b.act?.title ?? "", b.act?.id);
      continue;
    }
    order.push({ title: b.scene.title, indent: b.scene.indent });
    sceneChapter.set(b.scene.title, "");
    sceneAct.set(b.scene.title, "");
  }

  return { order, sceneChapter, sceneAct, acts, chapters };
}

// --- Tree transforms (pure; each returns a new tree) ------------------------

/** All chapter nodes across acts + loose, by bucket. */
function allChapters(tree: OutlineTree): ChapterNode[] {
  return [...tree.acts.flatMap((a) => a.chapters), ...tree.looseChapters];
}

/** Deep-ish clone, with a complete `reading`, so callers can treat transforms as immutable. */
function clone(tree: OutlineTree): OutlineTree {
  return {
    acts: tree.acts.map((a) => ({ ...a, chapters: a.chapters.map((c) => ({ ...c, scenes: [...c.scenes] })) })),
    looseChapters: tree.looseChapters.map((c) => ({ ...c, scenes: [...c.scenes] })),
    unassignedScenes: [...tree.unassignedScenes],
    reading: readingOf(tree),
  };
}

/** Put every bucket in the order its members read. */
function arranged(tree: OutlineTree): OutlineTree {
  const chapters = new Map<ActNode | null, ChapterNode[]>();
  const unassignedScenes: SceneRef[] = [];
  for (const b of readingBlocks(tree)) {
    if (b.kind === "scene") {
      unassignedScenes.push(b.scene);
      continue;
    }
    const list = chapters.get(b.act);
    if (list) list.push(b.chapter);
    else chapters.set(b.act, [b.chapter]);
  }
  return {
    acts: tree.acts.map((a) => ({ ...a, chapters: chapters.get(a) ?? [] })),
    looseChapters: chapters.get(null) ?? [],
    unassignedScenes,
    reading: tree.reading,
  };
}

/** Remove a scene from wherever it lives (its reading key too, if it had one). */
function detachScene(tree: OutlineTree, title: string): SceneRef | null {
  for (const list of [...allChapters(tree).map((c) => c.scenes), tree.unassignedScenes]) {
    const i = list.findIndex((s) => s.title === title);
    if (i < 0) continue;
    if (list === tree.unassignedScenes) tree.reading.splice(tree.reading.indexOf(sceneKey(title)), 1);
    return list.splice(i, 1)[0];
  }
  return null;
}

/**
 * Move a scene into a chapter (`targetChapterId`) or the unassigned bucket
 * (null), placing it relative to `anchorTitle` — before it, or after it when
 * `after` is true. Without an anchor it goes last: in the chapter, or, when
 * unassigned, in the manuscript.
 */
export function moveScene(
  tree: OutlineTree,
  sceneTitle: string,
  targetChapterId: string | null,
  anchorTitle: string | null = null,
  after = false
): OutlineTree {
  if (sceneTitle === anchorTitle) return tree; // dropped on itself
  const next = clone(tree);
  const ref = detachScene(next, sceneTitle);
  if (!ref) return tree;
  if (targetChapterId === null) {
    next.unassignedScenes.push(ref);
    insertRelative(next.reading, sceneKey(sceneTitle), (k) => anchorTitle !== null && k === sceneKey(anchorTitle), after);
    return arranged(next);
  }
  const dest = allChapters(next).find((c) => c.id === targetChapterId)?.scenes;
  if (!dest) return tree;
  insertRelative(dest, ref, (s) => s.title === anchorTitle, after);
  return next;
}

/**
 * Finish a chapter or act move. Unassigned scenes aren't drawn between the
 * chapters, so a move that leaves the chapters in the order they had (`was`)
 * must not slip one past such a scene: the manuscript stays as it is. It's also
 * what makes a move that has landed recognizable, since an empty chapter's
 * place among unassigned scenes isn't saved.
 */
function settled(tree: OutlineTree, was: string[]): OutlineTree {
  const chapters = (reading: string[]) => reading.filter((k) => k.startsWith("chapter:"));
  const now = chapters(tree.reading);
  const same = chapters(was).every((k, i) => k === now[i]);
  return arranged(same ? { ...tree, reading: was } : tree);
}

/** Remove a chapter from its bucket and from `reading`; `at` = where it read. */
function detachChapter(tree: OutlineTree, id: string): { node: ChapterNode; at: number } | null {
  for (const list of [...tree.acts.map((a) => a.chapters), tree.looseChapters]) {
    const i = list.findIndex((c) => c.id === id);
    if (i < 0) continue;
    const at = tree.reading.indexOf(chapterKey(id));
    tree.reading.splice(at, 1);
    return { node: list.splice(i, 1)[0], at };
  }
  return null;
}

/**
 * Move a chapter into an act (`targetActId`) or out of every act (null), before
 * or after an anchor chapter. Without an anchor: into an act, after its last
 * chapter; into an empty act, or out of its act, it keeps its place in the
 * manuscript (as far as the order of the acts allows).
 */
export function moveChapter(
  tree: OutlineTree,
  chapterId: string,
  targetActId: string | null,
  anchorChapterId: string | null = null,
  after = false
): OutlineTree {
  if (chapterId === anchorChapterId) return tree; // dropped on itself
  const next = clone(tree);
  const was = [...next.reading];
  const moved = detachChapter(next, chapterId);
  if (!moved) return tree;
  const actIndex = next.acts.findIndex((a) => a.id === targetActId);
  if (targetActId !== null && actIndex < 0) return tree;
  const dest = targetActId === null ? next.looseChapters : next.acts[actIndex].chapters;

  let slot = moved.at;
  if (anchorChapterId !== null && dest.some((c) => c.id === anchorChapterId)) {
    slot = next.reading.indexOf(chapterKey(anchorChapterId)) + (after ? 1 : 0);
  } else if (targetActId !== null && dest.length > 0) {
    slot = slotInAct(next, next.reading, actIndex);
  } else if (targetActId !== null) {
    const { from, to } = actWindow(next, next.reading, actIndex);
    slot = Math.max(slot, from + 1);
    if (to >= 0) slot = Math.min(slot, to);
  }
  dest.push(moved.node);
  next.reading.splice(slot, 0, chapterKey(chapterId));
  return settled(next, was);
}

/**
 * Put a chapter outside the acts, just before the act `beforeActId` starts, or
 * (null) after every other chapter. An empty act starts where {@link topLevel}
 * draws it: at the next act that has chapters.
 */
export function moveChapterOutside(tree: OutlineTree, chapterId: string, beforeActId: string | null): OutlineTree {
  const next = clone(tree);
  const was = [...next.reading];
  const moved = detachChapter(next, chapterId);
  if (!moved) return tree;
  let slot = afterLastChapter(next.reading);
  if (beforeActId !== null) {
    const actIndex = next.acts.findIndex((a) => a.id === beforeActId);
    if (actIndex < 0) return tree;
    const own = next.acts[actIndex].chapters.map((c) => next.reading.indexOf(chapterKey(c.id)));
    slot = own.length > 0 ? Math.min(...own) : slotInAct(next, next.reading, actIndex);
  }
  next.looseChapters.push(moved.node);
  next.reading.splice(slot, 0, chapterKey(chapterId));
  return settled(next, was);
}

/**
 * Drop a chapter; the scenes it has become unassigned, right where they read.
 */
export function dissolveChapter(tree: OutlineTree, chapterId: string): OutlineTree {
  const next = clone(tree);
  const gone = detachChapter(next, chapterId);
  if (!gone) return tree;
  next.unassignedScenes.push(...gone.node.scenes);
  next.reading.splice(gone.at, 0, ...gone.node.scenes.map((s) => sceneKey(s.title)));
  return arranged(next);
}

/** Which entries of `tree.reading` move with `act`: its chapters, and anything
 *  act-less that reads between them. */
function travelsWithAct(tree: OutlineTree, act: ActNode): (key: string, at: number) => boolean {
  const own = new Set(act.chapters.map((c) => chapterKey(c.id)));
  const others = new Set(tree.acts.flatMap((a) => (a === act ? [] : a.chapters.map((c) => chapterKey(c.id)))));
  const first = tree.reading.findIndex((k) => own.has(k));
  const last = tree.reading.reduce((at, k, j) => (own.has(k) ? j : at), first);
  return (k, j) => first >= 0 && j >= first && j <= last && !others.has(k);
}

/** Titles of the scenes {@link moveAct} takes along with the act. */
export function scenesOfAct(tree: OutlineTree, actId: string): string[] {
  const full = clone(tree);
  const act = full.acts.find((a) => a.id === actId);
  if (!act) return [];
  const travels = travelsWithAct(full, act);
  return readingBlocks(full).flatMap((b, i) => (travels(full.reading[i], i) ? scenesOf(b) : []));
}

/** Titles of a chapter's scenes. */
export function scenesOfChapter(tree: OutlineTree, chapterId: string): string[] {
  return (allChapters(tree).find((c) => c.id === chapterId)?.scenes ?? []).map((s) => s.title);
}

const scenesOf = (b: ReadingBlock): string[] => (b.kind === "chapter" ? b.chapter.scenes.map((s) => s.title) : [b.scene.title]);

/** Titles of everything that reads as one piece with a scene: its chapter's
 *  scenes, or just itself when it has no chapter (empty = no such scene). */
export function blockScenes(tree: OutlineTree, title: string): string[] {
  return readingBlocks(tree).map(scenesOf).find((titles) => titles.includes(title)) ?? [];
}

/**
 * Move the piece holding `scene` (its chapter, or the scene itself when it has
 * none) right before or after the piece holding `target`: the reorder of a
 * surface that shows the manuscript as one flat list (a serial's Runway).
 * A chapter dropped between two chapters of one act joins that act. Between two
 * acts it keeps its own if it's one of the two, or if it has none; from any
 * other act it joins the target's. Returns the tree itself when nothing that
 * holds a scene changes place or act.
 */
export function moveBlock(tree: OutlineTree, scene: string, target: string, after: boolean): OutlineTree {
  const next = clone(tree);
  const blocks = readingBlocks(next);
  const holding = (title: string) => blocks.findIndex((b) => scenesOf(b).includes(title));
  const from = holding(scene);
  const to = holding(target);
  if (from < 0 || to < 0 || from === to) return tree;
  const moved = blocks[from];
  const order = blocks.filter((b) => b !== moved);
  const at = order.indexOf(blocks[to]) + (after ? 1 : 0);
  const filled = (list: ReadingBlock[]) => list.filter((b) => scenesOf(b).length > 0);
  const chapterAct = (list: ReadingBlock[]) => filled(list).find((b) => b.kind === "chapter");
  const actOf = (b: ReadingBlock | undefined) => (b?.kind === "chapter" ? b.act : undefined);

  let act = actOf(moved) ?? null;
  if (moved.kind === "chapter") {
    const before = actOf(chapterAct(order.slice(0, at).reverse()));
    const behind = actOf(chapterAct(order.slice(at)));
    if (before !== undefined && before === behind) act = before;
    else if (act !== null && act !== before && act !== behind) act = actOf(blocks[to]) ?? act;
  }

  order.splice(at, 0, moved);
  const was = filled(blocks);
  const rehomed = moved.kind === "chapter" && act !== moved.act;
  if (!rehomed && filled(order).every((b, i) => b === was[i])) return tree;
  if (moved.kind === "chapter" && rehomed) {
    const out = moved.act?.chapters ?? next.looseChapters;
    out.splice(out.indexOf(moved.chapter), 1);
    (act?.chapters ?? next.looseChapters).push(moved.chapter);
  }
  next.reading = order.map((b) => (b.kind === "chapter" ? chapterKey(b.chapter.id) : sceneKey(b.scene.title)));
  return arranged(next);
}

/**
 * Reorder an act relative to `anchorActId` (before, or after when `after`; null
 * = last). Its chapters move with it, and so does anything act-less that reads
 * between them.
 */
export function moveAct(
  tree: OutlineTree,
  actId: string,
  anchorActId: string | null = null,
  after = false
): OutlineTree {
  if (actId === anchorActId) return tree; // dropped on itself
  const next = clone(tree);
  const i = next.acts.findIndex((a) => a.id === actId);
  if (i < 0) return tree;
  const [act] = next.acts.splice(i, 1);
  insertRelative(next.acts, act, (a) => a.id === anchorActId, after);

  if (act.chapters.length === 0) return next;
  const travels = travelsWithAct(next, act);
  const block = next.reading.filter(travels);
  const rest = next.reading.filter((k, j) => !travels(k, j));

  const { from, to } = actWindow(next, rest, next.acts.indexOf(act));
  // No other act has a chapter: the acts' order says nothing about the manuscript.
  if (from < 0 && to < 0) return next;
  const follow = to < 0 || (from >= 0 && (after || anchorActId === null));
  rest.splice(follow ? from + 1 : to, 0, ...block);
  return settled({ ...next, reading: rest }, next.reading);
}

/** Insert `item` before (or after) the first anchor match; append if no match. */
function insertRelative<T>(list: T[], item: T, isAnchor: (x: T) => boolean, after: boolean): void {
  const i = list.findIndex(isAnchor);
  if (i < 0) list.push(item);
  else list.splice(after ? i + 1 : i, 0, item);
}

/**
 * Rebase a desired manuscript order onto the CURRENT stored scene list, so an
 * outline computed from a (possibly stale) tree can never lose scenes created
 * or resurrect scenes deleted while the user was dragging:
 *  - desired entries whose title no longer exists are dropped (concurrently
 *    deleted — a reorder must not re-add them);
 *  - current entries the desired order doesn't know are appended at the end,
 *    keeping their stored indent (concurrently created — they survive, showing
 *    up as loose scenes for the next render to place).
 */
export function rebaseSceneOrder(
  desired: IndentedScene[],
  current: IndentedScene[]
): IndentedScene[] {
  const currentTitles = new Set(current.map((s) => s.title));
  const desiredTitles = new Set(desired.map((s) => s.title));
  const kept = desired.filter((s) => currentTitles.has(s.title));
  const appended = current.filter((s) => !desiredTitles.has(s.title));
  return [...kept, ...appended];
}

/**
 * Where a new scene for chapter `chapterId` belongs in the manuscript: after
 * the chapter's own last scene, else after the last scene that reads before the
 * chapter (the order `serializeOutline` writes). `null` = in front of every
 * scene (an empty prologue); `undefined` = there's nothing to place it by, so
 * the caller appends. Pair with an anchor write when the chapter is empty — its
 * first scene then can't fold into a same-named chapter just before it. Asking
 * for many chapters of one tree? Pass its `blocks` along.
 */
export function sceneSlotForChapter(
  tree: OutlineTree,
  chapterId: string,
  blocks: readonly ReadingBlock[] = readingBlocks(tree)
): string | null | undefined {
  let last: string | undefined;
  for (const b of blocks) {
    if (b.kind === "scene") {
      last = b.scene.title;
      continue;
    }
    if (b.chapter.scenes.length > 0) last = b.chapter.scenes[b.chapter.scenes.length - 1].title;
    if (b.chapter.id !== chapterId) continue;
    if (last !== undefined) return last;
    return blocks.some((x) => x.kind === "chapter" && x.chapter.scenes.length > 0) ? null : undefined;
  }
  return undefined;
}

/** A fresh empty chapter node (for "+ Add chapter"). */
export function newChapterNode(title: string): ChapterNode {
  return { id: newStructureId(), title, scenes: [] };
}
/** A fresh empty act node (for "+ Add act"). */
export function newActNode(title: string): ActNode {
  return { id: newStructureId(), title, chapters: [] };
}
