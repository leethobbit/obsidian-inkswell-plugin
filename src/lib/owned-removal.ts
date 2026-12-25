/**
 * Taking away what Inkswell created, and only that (pure, Obsidian-free).
 * One rule for every "remove what we made" action: Remove this import
 * (docs/plans/2026-12-docx-import.md D10), the unfinished-import cleanup
 * (decision 9), and the sample project's Remove (its R3: built on the same
 * shape as `src/sample/removal.ts`, which can switch to this):
 *
 * - A file Inkswell made and nobody touched since goes to the trash.
 * - A file Inkswell made that was modified after it was made (mtime later than
 *   `since` + slack) is listed as EDITED: kept unless the writer ticks it.
 *   That includes a note the writer made later at an owned path (a scene they
 *   added to the imported book): offered, never trashed unasked. Creation
 *   times are deliberately not read: sync tools rewrite them, which would
 *   silently keep a whole book on a second device while its index went.
 * - A file at an owned path that is OLDER than the run (`from`) isn't ours
 *   either: an old note the writer moved into the book and added as a scene
 *   keeps its old mtime. It's listed with the edited ones.
 * - A file Inkswell didn't make is never touched, and neither is a folder
 *   holding one.
 * - A folder goes only once it's empty, deepest first.
 */

export interface PresentFile {
  path: string;
  /** Last modified, epoch ms (`TFile.stat.mtime`). */
  mtime: number;
}

export interface OwnedRemovalInput {
  /** The folder the set lives in. Folders under it are candidates; it is one too. */
  root: string;
  /** Paths Inkswell made (vault paths, exact case). */
  owned: ReadonlySet<string>;
  /** Every file now under `root`, plus owned files elsewhere (they're never in `folders`). */
  files: readonly PresentFile[];
  /** Every folder now under `root` (not `root` itself). */
  folders: readonly string[];
  /** When Inkswell started making them, epoch ms. Absent = no check for older files. */
  from?: number;
  /** When Inkswell finished making them, epoch ms. Absent = no edit check (everything owned goes). */
  since?: number;
  /** Slack on `from` and `since` (default 2 minutes): sync shifts mtimes a little. */
  slackMs?: number;
  /** Owned paths that go even when edited (an import's index note: it IS the book). */
  always?: ReadonlySet<string>;
}

export interface OwnedRemovalPlan {
  root: string;
  /** Nothing under `root` is kept or edited: the whole folder can go in one move. */
  trashRoot: boolean;
  /** Owned, untouched: trashed. */
  files: string[];
  /** Owned but modified since, or older than the run: offered unticked, kept unless ticked. */
  edited: string[];
  /** The `always` paths among `files`: they go even if modified (no re-check at execution). */
  always: string[];
  /** Not Inkswell's: never touched. */
  keep: string[];
  /** Folders under `root` to remove if empty at the end, deepest first. */
  folders: string[];
  /** When an untouched file of ours was last modified: outside this, it isn't one. */
  made: MadeWindow;
}

/** Epoch ms, inclusive, slack included. */
export interface MadeWindow {
  from: number;
  to: number;
}

export const madeWithin = (mtime: number, made: MadeWindow): boolean => mtime >= made.from && mtime <= made.to;

export const DEFAULT_SLACK_MS = 2 * 60 * 1000;

const isUnder = (path: string, dir: string): boolean => dir === "" || dir === "/" || path.startsWith(dir + "/");

const depth = (p: string): number => p.split("/").length;

/** What to trash, offer and keep. Deterministic: every list is sorted. */
export function planOwnedRemoval(input: OwnedRemovalInput): OwnedRemovalPlan {
  const slack = input.slackMs ?? DEFAULT_SLACK_MS;
  const made: MadeWindow = {
    from: input.from === undefined ? -Infinity : input.from - slack,
    to: input.since === undefined ? Infinity : input.since + slack,
  };
  const files: string[] = [];
  const edited: string[] = [];
  const keep: string[] = [];
  const always: string[] = [];
  for (const f of input.files) {
    if (!input.owned.has(f.path)) keep.push(f.path);
    else if (input.always?.has(f.path)) {
      files.push(f.path);
      always.push(f.path);
    }
    else if (!madeWithin(f.mtime, made)) edited.push(f.path);
    else files.push(f.path);
  }
  files.sort();
  edited.sort();
  keep.sort();
  const holdsKept = (dir: string): boolean => keep.some((p) => isUnder(p, dir));
  const trashRoot = keep.every((p) => !isUnder(p, input.root)) && edited.every((p) => !isUnder(p, input.root));
  return {
    root: input.root,
    trashRoot,
    files,
    edited,
    always: always.sort(),
    keep,
    made,
    folders: input.folders
      .filter((d) => isUnder(d, input.root) && !holdsKept(d))
      .sort((a, b) => depth(b) - depth(a) || a.localeCompare(b)),
  };
}
