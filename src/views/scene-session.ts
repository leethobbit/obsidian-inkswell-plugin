/**
 * SceneSession: the single owner of "the scene currently loaded in the Write
 * editor" — its body/frontmatter baselines, dirty/conflict state, save
 * serialization, debounced autosave, and external-change handling. WritePanel
 * creates one per scene load and drops the reference on switch, so an orphaned
 * session's async continuations can only touch the orphaned session (no
 * cross-scene state clobbering).
 *
 * The safety contract, in order of importance:
 *  1. A save NEVER overwrites disk text it hasn't seen: the on-disk body is
 *     compared to the loaded baseline INSIDE `vault.process`; a mismatch aborts
 *     the write (throw ⇒ no modify) and flips the session to "conflict" for the
 *     user to arbitrate. Frontmatter-only disk changes are not conflicts.
 *  2. Saves are serialized on one promise chain, so a blur-save, an autosave,
 *     and a teardown flush can never interleave their read-modify-writes.
 *  3. `flush()` captures the editor text SYNCHRONOUSLY, so callers may destroy
 *     the editor immediately after calling it — and `load()` callers await the
 *     previous session's flush before reading, so a rebuilt editor can never be
 *     seeded from pre-save bytes.
 *  4. No write without an edit. CodeMirror turns every line break into "\n",
 *     so editor-vs-disk comparisons ignore line endings (`sameText`), and a real
 *     save writes the file's own endings back (`withEol`). Opening a Windows
 *     ("\r\n") scene and clicking away never rewrites it — a spurious write is
 *     a sync hazard (#64).
 *  5. Words never leave with the editor. A teardown flush that can't write —
 *     the scene is in conflict, or the write fails — backs the editor text up
 *     to "Inkswell conflicts" and says so (a notice that stays until closed).
 *     The file keeps the disk version.
 *  6. An older copy of the session's OWN text is not someone else's edit
 *     (#88). When the disk body is a version this session has since written
 *     past (`BaselineHistory`), it holds no unseen words: the editor's newer
 *     text (and the frontmatter it last saw, #38) is written back over it,
 *     with no reload and no conflict. A sync loop that re-stamps notes on
 *     another device did this every few seconds; the old handling stopped all
 *     saving for half an hour of typing. But content alone can't tell that
 *     echo from someone going back on purpose (a snapshot restored on another
 *     device, Move to log, File recovery), so the write-back is limited
 *     (`olderCopyIsEcho`): once per older version (the second arrival is meant,
 *     #27), only while this session wrote recently (#33), and never for a
 *     change an Inkswell action announced (`acceptChangesFor`, #28). A
 *     deliberate older version reloads like any other change; a clean editor's
 *     newer text is backed up first, and unsaved edits raise the conflict.
 *  7. A detached session never adopts the disk (#1): its queued teardown flush
 *     must see the change and back the editor text up, not write over it. And
 *     a version the writer turned down with "Keep my version" coming back
 *     raises the conflict again instead of quietly reloading over their choice.
 *
 * EditorView-free by design (`getDoc` is a thunk): fully unit-testable against
 * the FakeApp harness.
 */

import { App, Notice, TFile, debounce, Debouncer } from "obsidian";
import { t } from "../i18n";
import { fingerprint } from "../lib/fingerprint";
import { applyFrontmatterEdit, parseNote, splitFrontmatter } from "../lib/frontmatter";
import { writeConflictBackup } from "../lib/conflict-backup";
import { Eol, detectEol, sameText, withEol } from "../lib/line-endings";
import { BaselineHistory } from "./scene-history";

export type SessionState = "clean" | "dirty" | "conflict";
export type SaveResult = "saved" | "noop" | "conflict" | "error";
/** "teardown": the editor is going away, so text that can't be written is backed up. */
export type SaveContext = "editor-alive" | "teardown";

/** Thrown out of the `vault.process` transform to abort a stale write. */
export class ConflictError extends Error {
  constructor() {
    super("Scene changed on disk since it was loaded.");
  }
}

export interface SceneSessionOptions {
  app: App;
  file: TFile;
  /** Read the live editor text; null once the editor is gone / re-owned. */
  getDoc: () => string | null;
  /** State changed (clean/dirty/conflict) — the panel re-renders its banner. */
  onStateChange: (state: SessionState) => void;
  /** Disk changed while clean and the session reloaded in place — the panel
   *  must reseed the editor with `body`. */
  onReloaded: (body: string) => void;
  /** Autosave debounce in ms (default 2000; tests pass 0-ish values). */
  autosaveMs?: number;
  /** Clock (tests). */
  now?: () => number;
}

/**
 * An older copy of the session's own text is written over as a sync echo only
 * this soon after the session last wrote (#33). Echoes come back within a sync
 * round trip; an older version turning up long after is someone going back.
 */
export const OLDER_COPY_WINDOW_MS = 5 * 60_000;

/** How many times Keep my version re-reads when the other device keeps saving meanwhile (#2). */
const KEEP_MINE_ATTEMPTS = 4;

export class SceneSession {
  readonly file: TFile;
  /** Body baseline: what this session believes is on disk. */
  loadedBody: string;
  /** Frontmatter of the loaded scene (kept fresh on every save/reload). */
  loadedFrontmatter: string;
  state: SessionState = "clean";
  /** The file's own line endings, written back on a real save. */
  private eol: Eol;

  private app: App;
  private getDoc: () => string | null;
  private onStateChange: (state: SessionState) => void;
  private onReloaded: (body: string) => void;
  /** Serializes save/flush/resolve/external-modify ops (persistChain pattern). */
  private chain: Promise<unknown> = Promise.resolve();
  private autosave: Debouncer<[], void>;
  private disposed = false;
  /** Editor text already backed up by a conflicted teardown (quit, then close). */
  private rescued: string | null = null;
  /** Every baseline this session has held, to spot an older copy of its own text (contract 6). */
  private history = new BaselineHistory();
  /** The "older copy replaced" notice is shown once per session, not per sync round. */
  private olderCopyNoticed = false;
  private now: () => number;
  /** When this session last wrote the file (the older-copy window, #33). */
  private lastWriteAt = 0;
  /** Older versions already written over once: the next arrival is meant (#27). */
  private restoredOnce = new Set<string>();
  /** Until then, a change to an older version was announced by an Inkswell action (#28). */
  private acceptUntil = 0;
  /** Disk versions the writer turned down with Keep my version. */
  private rejected = new Set<string>();

  private constructor(opts: SceneSessionOptions, frontmatter: string, body: string) {
    this.app = opts.app;
    this.file = opts.file;
    this.getDoc = opts.getDoc;
    this.onStateChange = opts.onStateChange;
    this.onReloaded = opts.onReloaded;
    this.now = opts.now ?? (() => Date.now());
    this.loadedFrontmatter = frontmatter;
    this.loadedBody = body;
    this.history.record(body, false);
    this.eol = detectEol(body);
    this.autosave = debounce(
      () => void this.save("editor-alive"),
      opts.autosaveMs ?? 2000,
      false
    );
  }

  /** Read the scene and seed baselines. Factory — never half-initialized. */
  static async load(opts: SceneSessionOptions): Promise<SceneSession> {
    const content = await opts.app.vault.cachedRead(opts.file);
    const { frontmatter, body } = splitFrontmatter(content);
    return new SceneSession(opts, frontmatter, body);
  }

  /** A live editor edit: mark dirty and (re)arm the autosave. */
  noteChange(): void {
    if (this.disposed || this.state === "conflict") return; // banner arbitrates; don't spin on ConflictError
    this.setState("dirty");
    this.autosave();
  }

  /**
   * Save the current editor text (captured when the queued op RUNS, so the
   * latest keystrokes win). Serialized with every other session op.
   */
  save(ctx: SaveContext = "editor-alive"): Promise<SaveResult> {
    return this.enqueue(() => {
      const body = this.getDoc();
      if (body === null) return Promise.resolve<SaveResult>("noop"); // editor gone; flush() handles teardown
      return this.writeBody(body, ctx);
    });
  }

  /**
   * Flush: capture the editor text NOW (synchronously — the caller may destroy
   * the editor on the next line), cancel the pending autosave, and queue the
   * final save. Await the returned promise wherever ordering matters (scene
   * switch re-seeds, app quit). Pass "editor-alive" when the editor stays up
   * (the flush before Search's replace), so a conflict stays with the banner.
   */
  flush(ctx: SaveContext = "teardown"): Promise<SaveResult> {
    const body = this.getDoc();
    this.autosave.cancel();
    if (body === null) return Promise.resolve("noop");
    return this.enqueue(() => this.writeBody(body, ctx));
  }

  /**
   * A vault `modify` landed for this file. Classified by CONTENT, not by time
   * window: disk body === baseline ⇒ our own write (or an identical one) —
   * refresh the frontmatter baseline and move on. An older copy of text this
   * session already wrote past gets the editor's newer text written back over
   * it (contract 6). Any other disk body reloads in place when the editor is
   * clean (baselines + `onReloaded`); with unsaved edits it flips to
   * "conflict" — the user's words stay in the buffer and the banner arbitrates.
   */
  handleExternalModify(): Promise<void> {
    return this.enqueue(async () => {
      let content: string;
      try {
        content = await this.app.vault.cachedRead(this.file);
      } catch {
        return; // deleted/unreadable — deletion flows own their messaging
      }
      const { frontmatter, body } = splitFrontmatter(content);
      if (body === this.loadedBody) {
        this.loadedFrontmatter = frontmatter;
        return;
      }
      // Only the line endings changed (another tool or device rewrote them):
      // the words are the ones we loaded — adopt the new baseline, no conflict.
      if (sameText(body, this.loadedBody)) {
        this.adoptBaseline(frontmatter, body);
        return;
      }
      const doc = this.getDoc();
      // Detached (a switch or close is tearing the editor down): keep the
      // baseline, so the queued teardown flush sees this change and backs the
      // editor text up instead of writing over it (contract 7, #1).
      if (doc === null) return;
      let olderOnPurpose = false;
      // A pending conflict stays with its banner: the writer is choosing.
      if (this.state !== "conflict") {
        const key = fingerprint(body);
        if (this.history.isSuperseded(body)) {
          if (this.olderCopyIsEcho(key)) {
            await this.restoreNewer(doc);
            return;
          }
          olderOnPurpose = this.now() >= this.acceptUntil; // announced changes need no backup
        }
        if (this.rejected.has(key)) {
          this.setState("conflict"); // the version the writer turned down is back
          return;
        }
      }
      if (!sameText(doc, this.loadedBody)) {
        this.setState("conflict");
        return;
      }
      // Clean editor: reload. Going back to an older version replaces newer text
      // this session wrote, so that is backed up first (contract 6).
      const backup = olderOnPurpose ? await this.backUpReplaced() : null;
      this.adoptBaseline(frontmatter, body);
      this.setState("clean");
      this.onReloaded(body);
      if (olderOnPurpose) {
        new Notice(
          backup
            ? t("write.save.olderVersionTaken", { name: this.file.basename, path: backup })
            : t("write.save.olderVersionTakenNoBackup", { name: this.file.basename }),
          0
        );
      }
    });
  }

  /**
   * An Inkswell action is about to change this scene on disk on purpose (Move
   * to log, Find & replace): for the next `ms`, a change back to an older
   * version is taken as meant, not written over as a sync echo (#28).
   */
  acceptChangesFor(ms = 10_000): void {
    this.acceptUntil = this.now() + ms;
  }

  /**
   * Conflict resolution: adopt the disk version. The editor's unsaved text is
   * backed up FIRST (to "Inkswell conflicts"), then baselines reset from disk
   * and `onReloaded` reseeds the editor. Returns the backup path ("" when the
   * editor held nothing worth backing up).
   */
  resolveReloadFromDisk(): Promise<string> {
    return this.enqueue(async () => {
      const doc = this.getDoc();
      const content = await this.app.vault.cachedRead(this.file);
      const { frontmatter, body } = splitFrontmatter(content);
      let backupPath = "";
      if (doc !== null && doc.trim() && !sameText(doc, body)) {
        backupPath = await writeConflictBackup(
          this.app,
          this.file.basename,
          "unsaved editor text",
          this.loadedFrontmatter + withEol(doc, this.eol)
        );
      }
      this.adoptBaseline(frontmatter, body);
      this.rejected.delete(fingerprint(body));
      this.setState("clean");
      this.onReloaded(body);
      return backupPath;
    });
  }

  /**
   * Conflict resolution: keep the editor's version. The DISK version is backed
   * up FIRST, then the editor text is force-written (no baseline check — the
   * user just chose). Returns the backup path.
   */
  resolveKeepMine(): Promise<string> {
    return this.enqueue(async () => {
      const doc = this.getDoc();
      if (doc === null) return "";
      const out = withEol(doc, this.eol);
      // The write only goes ahead over the exact disk version that was backed
      // up: a save from the other device landing in between is backed up too,
      // then the write is tried again (#2). Never words destroyed unbacked.
      for (let attempt = 0; attempt < KEEP_MINE_ATTEMPTS; attempt++) {
        const diskContent = await this.app.vault.read(this.file);
        const diskBody = splitFrontmatter(diskContent).body;
        const backupPath = await writeConflictBackup(this.app, this.file.basename, "disk version", diskContent);
        let moved = false;
        await this.app.vault.process(this.file, (cur) => {
          const { frontmatter, body } = splitFrontmatter(cur);
          if (body !== diskBody) {
            moved = true;
            return cur; // unchanged: no write
          }
          this.loadedFrontmatter = frontmatter;
          return frontmatter + out;
        });
        if (moved) continue;
        this.rejected.add(fingerprint(diskBody));
        this.loadedBody = out;
        this.history.record(out, true);
        this.lastWriteAt = this.now();
        this.setState("clean");
        return backupPath;
      }
      throw new Error("The scene kept changing on disk; Keep my version gave up.");
    });
  }

  /** Detach: cancel the autosave and mute callbacks. Callers that care about
   *  the final write call (and may await) `flush()` FIRST. */
  dispose(): void {
    this.disposed = true;
    this.autosave.cancel();
  }

  // --- internals -------------------------------------------------------------

  /** Queue an op on the serialization chain; the chain never rejects. */
  private enqueue<T>(op: () => Promise<T> | T): Promise<T> {
    const run = this.chain.then(op);
    this.chain = run.catch(() => {});
    return run;
  }

  private setState(next: SessionState): void {
    if (this.state === next) return;
    this.state = next;
    if (!this.disposed) this.onStateChange(next);
  }

  /** After a successful save: clean if the editor matches what we wrote. */
  private reconcileState(savedBody: string): void {
    const doc = this.getDoc();
    this.setState(doc === null || sameText(doc, savedBody) ? "clean" : "dirty");
  }

  /** A new on-disk baseline (reload, or a disk change we've accepted). */
  private adoptBaseline(frontmatter: string, body: string): void {
    this.loadedBody = body;
    this.loadedFrontmatter = frontmatter;
    this.eol = detectEol(body);
    this.history.record(body, false);
  }

  /**
   * Write `out` (already in the file's endings) after the CURRENT frontmatter,
   * atomically: the disk body must be the baseline, or an older copy of text
   * this session wrote past (contract 6). Anything else is words this session
   * never saw, and the write aborts with `ConflictError`.
   */
  private async writeChecked(out: string): Promise<void> {
    let overwrote: string | null = null;
    await this.app.vault.process(this.file, (cur) => {
      const { frontmatter, body: diskBody, data } = parseNote(cur);
      if (!sameText(diskBody, this.loadedBody)) {
        const key = fingerprint(diskBody);
        if (!this.history.isSuperseded(diskBody) || !this.olderCopyIsEcho(key)) throw new ConflictError();
        overwrote = key;
      }
      // Writing over an older copy of our own text: its properties are older
      // too, so the values this session last saw go back with the body (#38: a
      // Status set here must not silently revert). Keys only the copy has (the
      // other device's fresh `updated:` stamp) are kept.
      const fm = overwrote !== null ? withTheirNewKeys(this.loadedFrontmatter, data) : frontmatter;
      this.loadedFrontmatter = fm;
      return fm + out;
    });
    if (overwrote !== null) this.restoredOnce.add(overwrote);
    this.loadedBody = out;
    this.history.record(out, true);
    this.lastWriteAt = this.now();
  }

  /**
   * Is an older copy of this session's own text (already `isSuperseded`) a
   * sync echo to write over (contract 6)? Not when an Inkswell action
   * announced the change, not when it was written over once already and came
   * back, and not long after this session last wrote.
   */
  private olderCopyIsEcho(key: string): boolean {
    const now = this.now();
    if (now < this.acceptUntil) return false;
    if (this.restoredOnce.has(key)) return false;
    return this.lastWriteAt > 0 && now - this.lastWriteAt <= OLDER_COPY_WINDOW_MS;
  }

  /** Back up the version a reload is about to replace (this session's newer text). */
  private async backUpReplaced(): Promise<string | null> {
    try {
      return await writeConflictBackup(
        this.app,
        this.file.basename,
        "newer version",
        this.loadedFrontmatter + this.loadedBody
      );
    } catch (e) {
      console.error("[Inkswell] Couldn't back up the newer scene text before reloading", e);
      return null;
    }
  }

  /**
   * The disk holds an older copy of this session's own text (contract 6): put
   * the editor's newer text back. The editor isn't touched, so nothing the
   * writer sees moves. If the disk changes again before the write lands, the
   * write aborts and that change's own `modify` classifies it.
   */
  private async restoreNewer(doc: string): Promise<void> {
    const out = withEol(doc, this.eol);
    try {
      await this.writeChecked(out);
    } catch (e) {
      if (e instanceof ConflictError) return;
      console.error("[Inkswell] Failed to restore the newer scene text", e);
      new Notice(t("write.save.failedInEditor", { name: this.file.basename }));
      return;
    }
    this.reconcileState(out);
    if (!this.olderCopyNoticed) {
      this.olderCopyNoticed = true;
      new Notice(t("write.save.olderCopyReplaced", { name: this.file.basename }));
    }
  }

  private async writeBody(body: string, ctx: SaveContext): Promise<SaveResult> {
    if (this.state === "conflict") {
      // The banner owns the file until resolved — unless the editor is going.
      if (ctx === "teardown") await this.rescueConflict(body);
      return "conflict";
    }
    // The editor's "\n" text equals the baseline in everything but endings —
    // nothing was edited, so nothing is written (contract 4).
    if (sameText(body, this.loadedBody)) {
      this.reconcileState(this.loadedBody);
      return "noop";
    }
    const out = withEol(body, this.eol);
    try {
      // Atomic read-check-write: the CURRENT frontmatter is reattached and the
      // CURRENT body must equal the baseline (endings aside), or be an older
      // copy of our own text — otherwise the disk holds words this session
      // never saw, and writing would destroy them.
      await this.writeChecked(out);
      this.reconcileState(out);
      return "saved";
    } catch (e) {
      if (e instanceof ConflictError) {
        this.setState("conflict");
        if (ctx === "teardown") await this.rescueConflict(body);
        return "conflict";
      }
      console.error("[Inkswell] Failed to save scene body", e);
      await this.reportSaveFailure(body, ctx);
      return "error";
    }
  }

  /** Honest failure messaging: name where the text still lives. */
  private async reportSaveFailure(body: string, ctx: SaveContext): Promise<void> {
    if (ctx === "editor-alive") {
      new Notice(t("write.save.failedInEditor", { name: this.file.basename }));
      return;
    }
    // The editor is going away — the old "still in the editor" claim would be a
    // lie here. Best-effort backup, then say exactly where the words are, in a
    // notice that stays until closed (the writer must not miss it).
    const path = await this.backUpUnsaved(body);
    new Notice(
      path
        ? t("write.save.failedBackedUp", { name: this.file.basename, path })
        : t("write.save.failedNoBackup", { name: this.file.basename }),
      0
    );
  }

  /**
   * Teardown of a scene in conflict: the file holds words this session never
   * saw, so the editor's version can't be written, and the editor is about to
   * go. The file keeps the disk version and the editor's goes to "Inkswell
   * conflicts" — skipped when it's empty, matches the disk after all, or was
   * already backed up (a quit flush, then the view closing).
   */
  private async rescueConflict(body: string): Promise<void> {
    if (!body.trim() || (this.rescued !== null && sameText(body, this.rescued))) return;
    try {
      const { body: diskBody } = splitFrontmatter(await this.app.vault.cachedRead(this.file));
      if (sameText(body, diskBody)) return;
    } catch {
      // Unreadable or deleted: back it up regardless.
    }
    const path = await this.backUpUnsaved(body);
    if (path) this.rescued = body;
    // Stays until closed: the scene now shows OLDER text than the writer typed,
    // and a five-second notice was missed (#88).
    new Notice(
      path
        ? t("write.save.conflictBackedUp", { name: this.file.basename, path })
        : t("write.save.conflictNoBackup", { name: this.file.basename }),
      0
    );
  }

  /** Back the editor text up to "Inkswell conflicts"; null (after a console dump) if that fails too. */
  private async backUpUnsaved(body: string): Promise<string | null> {
    try {
      return await writeConflictBackup(
        this.app,
        this.file.basename,
        "unsaved editor text",
        this.loadedFrontmatter + withEol(body, this.eol)
      );
    } catch (backupErr) {
      console.error("[Inkswell] Backup also failed; dumping unsaved text:", backupErr);
      console.error(body);
      return null;
    }
  }
}

/**
 * `ours` (a frontmatter block, or "") plus the keys of `theirs` it lacks. Ours
 * comes back byte-identical when there is nothing to add. A block that isn't
 * valid YAML is kept as it is.
 */
function withTheirNewKeys(ours: string, theirs: Record<string, unknown>): string {
  const extra = Object.keys(theirs).filter((k) => !(k in parseNote(ours).data));
  if (extra.length === 0) return ours;
  try {
    return applyFrontmatterEdit(ours, (fm) => {
      for (const k of extra) fm[k] = theirs[k];
    });
  } catch {
    return ours;
  }
}
