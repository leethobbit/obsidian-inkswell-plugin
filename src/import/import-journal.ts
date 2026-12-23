/**
 * The unfinished-import journal (decision 9): a device-local record of what an
 * import run is creating, so that after a crash (or the app being killed) the
 * next import can offer to move the orphaned files to the trash.
 *
 * - Saved before the first create, with EVERY path the run may create (from
 *   the preflight), so a crash between a create and a save can't leave a file
 *   the journal doesn't know. Only journal paths that still exist are offered.
 * - Refreshed while the run goes (time-batched): `updatedAt` is the last
 *   moment the run was known alive. A journal file modified later than that
 *   (+ the D10 slack) was touched after the run died: it's kept unless ticked,
 *   and one CREATED later is the writer's and never offered.
 * - Cleared at the commit point (the index note exists), or once a failed or
 *   cancelled run has trashed everything it made.
 *
 * Storage: `window.localStorage`, keyed by vault name (the repo's device-local
 * pattern, `src/tracking/device.ts`). Obsidian's vault-scoped
 * `App.saveLocalStorage` needs 1.8.7, above the 1.7.4 floor.
 */

import { App, TFile, TFolder } from "obsidian";
import { DEFAULT_SLACK_MS, OwnedRemovalPlan, planOwnedRemoval } from "../lib/owned-removal";
import { OwnedRemovalResult, executeOwnedRemoval, presentFile, walkFolder } from "../lib/owned-removal-io";

export interface ImportJournal {
  v: 1;
  /** The book folder. */
  folder: string;
  /** Topmost folder the run creates: the book folder, or the first base-folder level it had to make. */
  root: string;
  /** Folders the run creates, parents first (missing base-folder levels included). */
  folders: string[];
  /** Files the run may create, relative to `folder`, creation order. */
  files: string[];
  /** The index note's path, relative to `folder`: when it exists, the run committed. */
  index: string;
  startedAt: number;
  /** Last time the run was known alive (epoch ms). */
  updatedAt: number;
  /** Files created so far (informational). */
  done: number;
}

/** Device-local text storage for the journal list. */
export interface JournalStorage {
  read(): string | null;
  write(text: string | null): void;
}

/** `window.localStorage` under `inkswell-import-journal:<vault name>`; failures are swallowed. */
export function localJournalStorage(vaultName: string): JournalStorage {
  const key = `inkswell-import-journal:${vaultName}`;
  return {
    read: () => {
      try {
        return window.localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    write: (text) => {
      try {
        if (text === null) window.localStorage.removeItem(key);
        else window.localStorage.setItem(key, text);
      } catch {
        /* no journal: the run is still safe, only crash recovery is lost */
      }
    },
  };
}

const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === "string");

function parseJournal(raw: unknown): ImportJournal | null {
  if (!raw || typeof raw !== "object") return null;
  const j = raw as Record<string, unknown>;
  if (j["v"] !== 1 || typeof j["folder"] !== "string" || !j["folder"]) return null;
  if (typeof j["root"] !== "string" || !isStrings(j["folders"]) || !isStrings(j["files"])) return null;
  if (typeof j["index"] !== "string" || typeof j["startedAt"] !== "number") return null;
  const updatedAt = typeof j["updatedAt"] === "number" ? j["updatedAt"] : j["startedAt"];
  return {
    v: 1,
    folder: j["folder"],
    root: j["root"],
    folders: j["folders"],
    files: j["files"],
    index: j["index"],
    startedAt: j["startedAt"],
    updatedAt,
    done: typeof j["done"] === "number" ? j["done"] : 0,
  };
}

/** Every journal on this device for this vault, oldest first. Unreadable entries are dropped. */
export function readJournals(storage: JournalStorage): ImportJournal[] {
  const text = storage.read();
  if (!text) return [];
  try {
    const list: unknown = JSON.parse(text);
    if (!Array.isArray(list)) return [];
    return list.map(parseJournal).filter((j): j is ImportJournal => j !== null);
  } catch {
    return [];
  }
}

function writeJournals(storage: JournalStorage, list: ImportJournal[]): void {
  storage.write(list.length ? JSON.stringify(list) : null);
}

/** Forget the journal of `folder` (cleared, or the writer chose to keep the files). */
export function forgetJournal(storage: JournalStorage, folder: string): void {
  const list = readJournals(storage);
  const next = list.filter((j) => j.folder !== folder);
  if (next.length !== list.length) writeJournals(storage, next);
}

/** How often a running import refreshes `updatedAt` (well inside the 2-minute slack). */
export const JOURNAL_SAVE_MS = 1000;

/** The running import's journal: started before the first create, cleared at the commit point. */
export class JournalRecorder {
  private entry: ImportJournal;
  private lastSave = 0;
  private cleared = false;

  constructor(
    private storage: JournalStorage,
    init: Omit<ImportJournal, "v" | "updatedAt" | "done">,
    private now: () => number
  ) {
    this.entry = { v: 1, ...init, updatedAt: init.startedAt, done: 0 };
  }

  start(): void {
    this.save();
  }

  /** Note progress; saves at most every {@link JOURNAL_SAVE_MS}. */
  progress(done: number): void {
    this.entry.done = done;
    if (!this.cleared && this.now() - this.lastSave >= JOURNAL_SAVE_MS) this.save();
  }

  /** The run committed, or cleaned up everything it made. Later progress is ignored. */
  clear(): void {
    this.cleared = true;
    forgetJournal(this.storage, this.entry.folder);
  }

  private save(): void {
    this.entry.updatedAt = this.now();
    this.lastSave = this.entry.updatedAt;
    const others = readJournals(this.storage).filter((j) => j.folder !== this.entry.folder);
    writeJournals(this.storage, [...others, this.entry]);
  }
}

export interface UnfinishedImport {
  journal: ImportJournal;
  /** What the cleanup would take: `files` go, `edited` are offered unticked, `keep` stay. */
  plan: OwnedRemovalPlan;
  /** `updatedAt` + slack: a planned file changed after this is kept unless ticked. */
  editedAfter: number;
}

const joinRel = (folder: string, rel: string): string => (folder ? `${folder}/${rel}` : rel);

/**
 * The oldest import on this device that never reached its commit point and
 * left something behind, or null. Journals that are done with (the index
 * exists, or the folder is gone) are forgotten on the way.
 */
export function findUnfinishedImport(app: App, storage: JournalStorage): UnfinishedImport | null {
  const list = readJournals(storage);
  const stale: string[] = [];
  let found: UnfinishedImport | null = null;
  for (const journal of list) {
    const folder = app.vault.getAbstractFileByPath(journal.folder);
    const committed = app.vault.getAbstractFileByPath(joinRel(journal.folder, journal.index)) instanceof TFile;
    if (!(folder instanceof TFolder) || committed) {
      stale.push(journal.folder);
      continue;
    }
    if (found) continue;
    const root = app.vault.getAbstractFileByPath(journal.root);
    const top = root instanceof TFolder ? root : folder;
    const present = walkFolder(top);
    const owned = new Set(journal.files.map((rel) => joinRel(journal.folder, rel)));
    const editedAfter = journal.updatedAt + DEFAULT_SLACK_MS;
    found = {
      journal,
      editedAfter,
      plan: planOwnedRemoval({
        root: top.path,
        owned,
        files: present.files.map(presentFile),
        folders: present.folders.filter((d) => journal.folders.includes(d)),
        since: journal.updatedAt,
      }),
    };
  }
  if (stale.length) writeJournals(storage, list.filter((j) => !stale.includes(j.folder)));
  return found;
}

export interface CleanupDeps {
  app: App;
  storage: JournalStorage;
  /** Hold the store's refreshes; returns the release (`ProjectStore.holdRefresh`). */
  holdRefresh: () => () => void;
}

/**
 * Move an unfinished import's files to the trash: only journal paths that
 * still exist, never one modified after the run died unless `ticked`, never a
 * file the journal doesn't list. Folders the run made go once empty. The
 * journal is forgotten once nothing of the run's is left but kept files.
 */
export async function trashUnfinishedImport(
  deps: CleanupDeps,
  found: UnfinishedImport,
  ticked?: ReadonlySet<string>
): Promise<OwnedRemovalResult> {
  const release = deps.holdRefresh();
  try {
    const result = await executeOwnedRemoval(deps.app, found.plan, { ticked, editedAfter: found.editedAfter });
    if (result.failed.length === 0) forgetJournal(deps.storage, found.journal.folder);
    return result;
  } finally {
    release();
  }
}
