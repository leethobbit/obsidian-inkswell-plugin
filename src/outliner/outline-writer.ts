/**
 * The one queue every outline edit goes through (Structure's Tree, Board and
 * Grid, and the Scenes companion beside them), owned by the plugin.
 *
 * An edit applies to the outline as the vault has it NOW, never to a tree built
 * at render: the host doesn't re-render while a field has focus, and writing
 * that tree back undid another device's scene moves and planned chapters
 * (data-safety #43). Edits run one at a time, and one waits a moment for the
 * edit before it to show up in the store: until then the scene notes can be
 * re-read and the index not, and an edit to that mix left an empty chapter
 * behind. What still doesn't show is replayed first ({@link replayPending}), so
 * a quick second edit can't undo the first, whichever surface made it.
 */

import { App, TFile } from "obsidian";
import { ProjectStore } from "../projects/project-store";
import { Project, isMultiScene } from "../projects/types";
import { OutlineReceipt, applyOutline, currentOutline } from "./apply-outline";
import { OutlineTree } from "./outline";
import { OutlineOp, opRestore, replayPending, sameOutline } from "./outline-ops";

/** How long an edit waits for the one before it to show up, in ms. */
const LANDING_MS = 500;

export interface CommitOptions {
  /** Told the outline this edit makes, before it's written. */
  planned?: (tree: OutlineTree) => void;
  /**
   * Write a scene's `chapter`/`act` only where THIS edit moves it. Without
   * it every scene is brought in line with the outline, which also clears an
   * `act` on scenes without a chapter: right in Structure, too much for a drag
   * in a list of scenes.
   */
  onlyChanges?: boolean;
}

/** An edit that was written. */
export interface CommittedEdit {
  /** Put the outline back as it was before this edit. False (and nothing
   *  written) when it has changed since, or when the write failed. */
  undo(): Promise<boolean>;
}

export class OutlineWriter {
  /** Edits run one at a time. */
  private writing: Promise<unknown> = Promise.resolve();
  /** Edits asked for and not finished. */
  private running = 0;
  /** Per index path, the edits not yet seen in the store. */
  private pending = new Map<string, OutlineOp[]>();
  /** Store subscription that prunes `pending`; held only while it's non-empty. */
  private unwatch: (() => void) | null = null;
  /** The edit waiting for `path`'s earlier ones to show up. */
  private waiting: { path: string; go: () => void } | null = null;

  constructor(
    private app: App,
    private store: ProjectStore,
    /** Marks a path as the app's own write, so the host refreshes in place. */
    private mark: (path: string) => void
  ) {}

  /** The book's outline with every edit made so far, landed or not. */
  outline(path: string): OutlineTree | null {
    return this.read(path)?.base ?? null;
  }

  /** Apply `op` and write it. Null when it changed nothing or couldn't be saved
   *  (the writer was told). */
  commit(path: string, op: OutlineOp, opts: CommitOptions = {}): Promise<CommittedEdit | null> {
    return this.queue(() => this.write(path, op, opts));
  }

  /** Stop watching the store (plugin unload). */
  dispose(): void {
    this.pending.clear();
    this.unwatch?.();
    this.unwatch = null;
    this.waiting?.go();
  }

  /** Resolves once the store shows every edit made to `path`, or after a while. */
  private landed(path: string): Promise<void> {
    if (!this.read(path)?.pending.length) return Promise.resolve();
    return new Promise((resolve) => {
      const go = () => {
        window.clearTimeout(timer);
        this.waiting = null;
        resolve();
      };
      const timer = window.setTimeout(go, LANDING_MS);
      this.waiting = { path, go };
    });
  }

  private queue<T>(run: () => Promise<T>): Promise<T> {
    this.running++;
    const done = this.writing.then(run).finally(() => this.running--);
    this.writing = done.catch(() => undefined);
    return done;
  }

  private read(path: string): { project: Project; file: TFile; base: OutlineTree; pending: OutlineOp[] } | null {
    const project = this.store.getProject(path);
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!project || !isMultiScene(project.draft) || !(file instanceof TFile)) return null;
    return { project, file, ...replayPending(currentOutline(this.app, project), this.pending.get(path) ?? []) };
  }

  private async write(
    path: string,
    op: OutlineOp,
    opts: CommitOptions,
    undoing?: OutlineReceipt
  ): Promise<CommittedEdit | null> {
    await this.landed(path);
    const now = this.read(path);
    if (!now) return null;
    const { project, file, base, pending } = now;
    const next = op(base);
    if (sameOutline(next, base)) {
      this.setPending(path, pending);
      return null;
    }
    this.setPending(path, [...pending, op]);
    opts.planned?.(next);
    const receipt = await applyOutline(this.app, file, project, { before: base, after: next }, {
      moved: op.moved?.(base) ?? [],
      mark: this.mark,
      onlyChanges: opts.onlyChanges,
      undoing,
    });
    if (!receipt) {
      this.setPending(path, (this.pending.get(path) ?? []).filter((p) => p !== op));
      return null;
    }
    return {
      undo: async () => {
        const back = opRestore(base, next, op.moved);
        return (await this.queue(() => this.write(path, back, { onlyChanges: opts.onlyChanges }, receipt))) !== null;
      },
    };
  }

  /**
   * Record the edits still pending for `path`. While any are, every store
   * refresh drops the ones it now shows: an edit stays pending only until the
   * store has it, so a later change made elsewhere to the same chapter or
   * scene is never redone by the next edit here.
   */
  private setPending(path: string, ops: OutlineOp[]): void {
    if (ops.length > 0) this.pending.set(path, ops);
    else this.pending.delete(path);
    if (this.waiting && !this.pending.has(this.waiting.path)) this.waiting.go();
    if (this.pending.size > 0 && !this.unwatch) {
      // subscribe() calls back at once, before `unwatch` is set: skip that call.
      let ready = false;
      const unsub = this.store.subscribe(() => {
        if (ready) this.prunePending();
      });
      ready = true;
      this.unwatch = unsub;
    }
    if (this.pending.size === 0 && this.unwatch) {
      this.unwatch();
      this.unwatch = null;
    }
  }

  private prunePending(): void {
    for (const [path, ops] of [...this.pending]) {
      const project = this.store.getProject(path);
      let left: OutlineOp[] = [];
      if (project && isMultiScene(project.draft)) {
        const current = currentOutline(this.app, project);
        const replayed = replayPending(current, ops);
        // A move and its undo, both written, each still "change" something but
        // add up to nothing. Kept, they'd redo the move after a later change.
        const cancelled = this.running === 0 && sameOutline(replayed.base, current);
        left = cancelled ? [] : replayed.pending;
      }
      if (left.length !== ops.length) this.setPending(path, left);
    }
  }
}
