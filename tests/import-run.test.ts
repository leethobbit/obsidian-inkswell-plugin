/**
 * The dialog's Create step (import-run.ts) against the in-memory vault: the
 * renderers bound to the full source with the SPLITTER's break rule, the
 * Import notes parts kept for the final report, and Cancel trashing only
 * what the run made (plan §7 D6).
 */
import { describe, expect, it } from "vitest";
import type { ImportDeps } from "../src/import/import-io";
import { runBookImport } from "../src/import/import-run";
import { isBreakPara, detectRules, splitPlan } from "../src/import/split";
import { defaultIsBreak, joinImportNotes } from "../src/import/to-markdown";
import { FakeApp } from "./fakes/fake-app";
import { H, docx, para, prose } from "./helpers/import-paras";
import type { ReadResult } from "../src/import/types";

const NEIGHBOUR = "Writing/Other/Note.md";
const NEIGHBOUR_TEXT = "---\nstatus: draft\n---\nA neighbour's prose.\r\n";
const BOOK = { title: "The Glass Harbor", baseFolder: "Writing", sceneFolder: "Draft 1" };
const FOLDER = "Writing/The Glass Harbor";

function harness() {
  const app = new FakeApp({ [NEIGHBOUR]: NEIGHBOUR_TEXT });
  let journal: string | null = null;
  const deps: ImportDeps = {
    app: app.asApp(),
    settings: { baseFolder: "Writing", codexFolder: "Codex", coLocateCodex: false },
    holdRefresh: () => () => {},
    journal: { read: () => journal, write: (t) => (journal = t) },
    yieldToUi: async () => {},
  };
  return { app, deps };
}

/** Copyright (skipped), then two chapters whose scenes are split by a ❦ ornament. */
function source(): ReadResult {
  return docx([
    para("Copyright 2026 Jane Roe"), // 0
    H(1, "Chapter 1", { breakBefore: "page" }), // 1
    para("The harbor was glass."), // 2
    para("❦"), // 3
    para("Morning came late."), // 4
    H(1, "Chapter 2"), // 5
    prose(), // 6
    para("❦"), // 7
    prose(), // 8
  ]);
}

const bodyOf = (app: FakeApp, path: string) => (app.vault.raw(path) ?? "").replace(/^---\n[\s\S]*?---\n/, "");

describe("runBookImport", () => {
  it("a break left inside an unsplit scene is written as * * *, by the splitter's own rule", async () => {
    const read = source();
    // The premise: the splitter sees ❦ as a break, the renderer's default rule doesn't.
    expect(isBreakPara(read.paras[3])).toBe(true);
    expect(defaultIsBreak(read.paras[3])).toBe(false);

    const { app, deps } = harness();
    const plan = splitPlan(read, detectRules(read, "novel"), { noSceneSplit: [1] });
    expect(plan.chapters[0].scenes).toHaveLength(1);
    const { result } = await runBookImport(deps, { read, plan, source: "Glass.docx", book: BOOK });
    expect(result.kind).toBe("created");
    if (result.kind !== "created") return;
    const scene = result.created.find((p) => p.endsWith("/Chapter 1.md"))!;
    expect(bodyOf(app, scene).trim()).toBe("The harbor was glass.\n\n* * *\n\nMorning came late.");
  });

  it("keeps the Import notes parts it wrote, for the final report", async () => {
    const read = source();
    const { app, deps } = harness();
    const plan = splitPlan(read, detectRules(read, "novel"));
    const { result, notes } = await runBookImport(deps, { read, plan, source: "Glass.docx", book: BOOK });
    expect(result.kind).toBe("created");
    if (result.kind !== "created" || !notes) throw new Error("expected notes");
    expect(notes.sections.map((s) => [s.kind, s.heading])).toEqual([["skipped", "Skipped: Copyright"]]);
    const notePath = result.created.find((p) => p.endsWith("/Import notes.md"))!;
    expect(bodyOf(app, notePath)).toContain(joinImportNotes(notes).trim());
  });

  it("Cancel mid-run: nothing of the book is left, no notes, the neighbour byte-identical", async () => {
    const read = source();
    const { app, deps } = harness();
    const plan = splitPlan(read, detectRules(read, "novel"));
    const ctrl = new AbortController();
    const { result, notes } = await runBookImport(deps, {
      read,
      plan,
      source: "Glass.docx",
      book: BOOK,
      signal: ctrl.signal,
      onProgress: (done) => {
        if (done === 2) ctrl.abort();
      },
    });
    expect(result.kind).toBe("cancelled");
    expect(notes).toBeNull();
    expect(app.vault.getAbstractFileByPath(FOLDER)).toBeNull();
    expect(app.fileManager.trashed.length).toBeGreaterThan(0);
    expect(app.vault.raw(NEIGHBOUR)).toBe(NEIGHBOUR_TEXT);
  });

  it("a run that fails after writing Import notes reports no notes (they went to the trash)", async () => {
    const read = source();
    const { app, deps } = harness();
    const create = app.vault.create.bind(app.vault);
    let notesWritten = false;
    app.vault.create = async (path: string, text: string) => {
      if (path === `${FOLDER}/The Glass Harbor.md`) throw new Error("disk full");
      if (path.endsWith("/Import notes.md")) notesWritten = true;
      return create(path, text);
    };
    const plan = splitPlan(read, detectRules(read, "novel"));
    const { result, notes } = await runBookImport(deps, { read, plan, source: "Glass.docx", book: BOOK });
    expect(notesWritten).toBe(true);
    expect(result.kind).toBe("failed");
    expect(notes).toBeNull();
    expect(app.vault.getAbstractFileByPath(FOLDER)).toBeNull();
  });

  it("a refused run writes nothing and has no notes", async () => {
    const read = source();
    const { app, deps } = harness();
    app.vault.seed(`${FOLDER}/Draft 1/Chapter 1.md`, "already here\n");
    const plan = splitPlan(read, detectRules(read, "novel"));
    const before = app.vault.getFiles().length;
    const { result, notes } = await runBookImport(deps, { read, plan, source: "Glass.docx", book: { ...BOOK, folder: FOLDER } });
    expect(result.kind).toBe("refused");
    expect(notes).toBeNull();
    expect(app.vault.getFiles().length).toBe(before);
    expect(app.vault.raw(`${FOLDER}/Draft 1/Chapter 1.md`)).toBe("already here\n");
  });
});

describe("isBreakPara is the splitter's own break rule", () => {
  it("scenes split exactly where it says a paragraph is a break", () => {
    const candidates = [
      para("* * *"),
      para("❦"),
      para("oOo"),
      para("#"),
      para("Oh"),
      para("…"),
      para("", { kind: "rule", rule: "border", runs: [], empty: true }),
      para("x", { runs: [{ text: "***", code: true }] }),
      para("x", { runs: [{ text: "* * *" }, { comment: "c1" }] }),
    ];
    const verdicts = candidates.map((c) => {
      const read = docx([H(1, "Chapter 1"), prose(), c, prose(), H(1, "Chapter 2"), prose(), para("* * *"), prose()]);
      const plan = splitPlan(read, { ...detectRules(read, "novel"), chapters: { by: "heading", level: 1 } });
      return [plan.chapters[0].scenes.length === 2, isBreakPara(c)];
    });
    for (const [split, brk] of verdicts) expect(split).toBe(brk);
    expect(verdicts.map(([, brk]) => brk)).toEqual([true, true, true, true, false, false, true, false, false]);
  });
});
