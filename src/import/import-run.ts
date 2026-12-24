/**
 * The dialog's Create step: binds the renderers to the source and runs the
 * create-only import (`runImport`, plan §7). Kept out of the modal so the
 * wiring is tested against the in-memory vault:
 *
 * - `renderScene` and `renderNotes` are bound to the FULL ReadResult with the
 *   splitter's own break rule (`isBreakPara`), so a break left inside an
 *   unsplit scene is written as `* * *` exactly where the splitter saw one.
 * - The Import notes parts are kept, for the final report.
 */
import { type ImportBook, type ImportDeps, type ImportResult, runImport } from "./import-io";
import { isBreakPara } from "./split";
import { type ImportNotesParts, importNotesParts, joinImportNotes, renderScene } from "./to-markdown";
import type { ImportPlan, ReadResult } from "./types";

export interface BookRun {
  read: ReadResult;
  plan: ImportPlan;
  /** The picked file's name (D1: only its name and bytes were ever used). */
  source: string;
  book: ImportBook;
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
}

export interface BookRunResult {
  result: ImportResult;
  /** What Import notes holds; null when the run stopped before writing it. */
  notes: ImportNotesParts | null;
}

export async function runBookImport(deps: ImportDeps, run: BookRun): Promise<BookRunResult> {
  const { read } = run;
  let notes: ImportNotesParts | null = null;
  const result = await runImport(deps, {
    plan: run.plan,
    read,
    source: run.source,
    book: run.book,
    renderScene: (body, options) => renderScene(read, [...body], { ...options, isBreak: isBreakPara }),
    renderNotes: (plan, info, options) => {
      notes = importNotesParts(read, plan, info, { ...options, isBreak: isBreakPara });
      return joinImportNotes(notes);
    },
    onProgress: run.onProgress,
    signal: run.signal,
  });
  return { result, notes: result.kind === "created" ? notes : null };
}
