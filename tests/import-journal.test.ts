/**
 * The unfinished-import journal (decision 9): saved before the first create
 * with every planned path, refreshed while the run goes, cleared at the commit
 * point; after a crash the next import offers the orphaned files, trashing
 * only journal paths that still exist and keeping any touched since.
 */
import { describe, expect, it } from "vitest";
import { ImportDeps, ImportRequest, runImport } from "../src/import/import-io";
import {
  JOURNAL_SAVE_MS,
  JournalStorage,
  findUnfinishedImport,
  forgetJournal,
  readJournals,
  trashUnfinishedImport,
} from "../src/import/import-journal";
import { FakeApp, flushAsync } from "./fakes/fake-app";
import { buildPlan, sampleSpec } from "./fakes/import-plan";

const FOLDER = "Writing/The Glass Harbor";
const SCENES = `${FOLDER}/Draft 1`;
const MIN = 60 * 1000;
const T0 = Date.UTC(2026, 11, 23, 14, 0);

function memoryStorage(): JournalStorage & { text: string | null; writes: number } {
  const s = {
    text: null as string | null,
    writes: 0,
    read: () => s.text,
    write: (t: string | null) => {
      s.text = t;
      s.writes++;
    },
  };
  return s;
}

/** A vault and an import whose clocks agree, so mtimes compare with journal times. */
function setup(seed: Record<string, string> = { "Writing/Other.md": "other\n" }) {
  const app = new FakeApp(seed);
  const clock = { now: T0 };
  app.vault.clock = () => clock.now;
  const storage = memoryStorage();
  const holds = { open: 0 };
  const deps: ImportDeps = {
    app: app.asApp(),
    settings: { baseFolder: "Writing", codexFolder: "Codex", coLocateCodex: false },
    holdRefresh: () => {
      holds.open++;
      return () => void holds.open--;
    },
    journal: storage,
    now: () => clock.now,
    yieldToUi: async () => {},
  };
  const { plan, read, render, renderNotes } = buildPlan(sampleSpec());
  const req: ImportRequest = {
    plan,
    read,
    source: "Glass.docx",
    book: { title: "The Glass Harbor", baseFolder: "Writing", sceneFolder: "Draft 1" },
    renderScene: render,
    renderNotes,
  };
  return { app, clock, storage, holds, deps, req };
}

/** Start an import that "crashes" (never goes on) once `scenes` scene notes exist. */
async function crashAfter(s: ReturnType<typeof setup>, scenes: number): Promise<void> {
  let rendered = 0;
  void runImport(s.deps, {
    ...s.req,
    renderScene: (body, options) => {
      if (rendered++ === scenes) return new Promise(() => {}); // the app was killed here
      s.clock.now += 200; // each scene takes a moment
      return s.req.renderScene(body, options);
    },
  });
  await flushAsync();
}

describe("the journal while a run goes", () => {
  it("is saved before the first create, with every path the run may make", async () => {
    const s = setup();
    let atFirstCreate: ReturnType<typeof readJournals> | null = null;
    s.app.vault.on("create", () => {
      atFirstCreate ??= readJournals(s.storage);
    });
    await runImport(s.deps, s.req);
    expect(atFirstCreate).toHaveLength(1);
    const j = atFirstCreate![0];
    expect(j).toMatchObject({ folder: FOLDER, root: FOLDER, index: "The Glass Harbor.md", startedAt: T0 });
    expect(j.folders).toEqual([FOLDER, SCENES]);
    expect(j.files).toEqual([
      "Draft 1/Opening.md",
      "Draft 1/Chapter 1 - Salt – 1.md",
      "Draft 1/Chapter 1 - Salt – 2.md",
      "Draft 1/Anna.md",
      "Draft 1/Anna 2.md",
      "Import notes.md",
      "The Glass Harbor.md",
    ]);
    // Cleared at the commit point.
    expect(s.storage.text).toBeNull();
  });

  it("refreshes `updatedAt` at most every second, and journals the base levels it makes", async () => {
    const s = setup({});
    s.req.book = { ...s.req.book, baseFolder: "Books/Novels" };
    const seen: number[] = [];
    let first: ReturnType<typeof readJournals>[number] | undefined;
    s.app.vault.on("create", () => {
      s.clock.now += 400;
      const j = readJournals(s.storage)[0];
      first ??= j;
      if (j && !seen.includes(j.updatedAt)) seen.push(j.updatedAt);
    });
    await runImport(s.deps, s.req);
    expect(first?.root).toBe("Books");
    expect(first?.folders.slice(0, 3)).toEqual(["Books", "Books/Novels", "Books/Novels/The Glass Harbor"]);
    // 7 notes, 400 ms apart: saved at start, then whenever a second has passed.
    expect(seen.length).toBeGreaterThan(1);
    for (let i = 1; i < seen.length; i++) expect(seen[i] - seen[i - 1]).toBeGreaterThanOrEqual(JOURNAL_SAVE_MS);
    expect(s.storage.writes).toBeLessThan(7);
  });

  it("keeps other imports' journals", async () => {
    const s = setup();
    s.storage.text = JSON.stringify([
      { v: 1, folder: "Writing/Old", root: "Writing/Old", folders: [], files: [], index: "Old.md", startedAt: 1 },
    ]);
    await runImport(s.deps, s.req);
    expect(readJournals(s.storage).map((j) => j.folder)).toEqual(["Writing/Old"]);
  });
});

describe("after a crash: findUnfinishedImport / trashUnfinishedImport", () => {
  it("offers the orphaned files; trashes untouched ones, keeps edited and the writer's own", async () => {
    const s = setup();
    await crashAfter(s, 4); // four scenes written, then the app died
    expect(s.app.vault.getAbstractFileByPath(`${FOLDER}/The Glass Harbor.md`)).toBeNull();

    // Ten minutes later the writer touched one scene and made notes of their own.
    s.clock.now = T0 + 10 * MIN;
    await s.app.vault.modify(s.app.file(`${SCENES}/Chapter 1 - Salt – 2.md`), "Edited after the crash.\n");
    await s.app.vault.create(`${SCENES}/Mine.md`, "mine\n");
    await s.app.vault.create(`${SCENES}/Anna 2.md`, "a journal path, but the writer made it\n");

    const found = await findUnfinishedImport(s.app.asApp(), s.storage);
    const openBefore = s.holds.open; // the crashed run's hold never came back
    expect(found?.journal.folder).toBe(FOLDER);
    expect(found?.plan.files).toEqual([
      `${SCENES}/Anna.md`,
      `${SCENES}/Chapter 1 - Salt – 1.md`,
      `${SCENES}/Opening.md`,
    ]);
    // A note the writer made at a journal path is offered with the edited ones.
    expect(found?.plan.edited).toEqual([`${SCENES}/Anna 2.md`, `${SCENES}/Chapter 1 - Salt – 2.md`]);
    expect(found?.plan.keep).toEqual([`${SCENES}/Mine.md`]);

    const result = await trashUnfinishedImport({ app: s.app.asApp(), storage: s.storage, holdRefresh: s.deps.holdRefresh }, found!);
    expect(result.trashed).toEqual(found!.plan.files);
    expect(result.kept).toEqual([`${SCENES}/Anna 2.md`, `${SCENES}/Chapter 1 - Salt – 2.md`, `${SCENES}/Mine.md`]);
    expect(s.app.vault.raw(`${SCENES}/Chapter 1 - Salt – 2.md`)).toBe("Edited after the crash.\n");
    expect(s.app.vault.raw("Writing/Other.md")).toBe("other\n");
    // The folders hold kept notes: they stay. The journal is done with.
    expect(s.app.vault.getAbstractFileByPath(SCENES)).not.toBeNull();
    expect(readJournals(s.storage)).toEqual([]);
    expect(s.holds.open).toBe(openBefore);
  });

  it("a ticked edited file goes too", async () => {
    const s = setup();
    await crashAfter(s, 2);
    s.clock.now = T0 + 10 * MIN;
    await s.app.vault.modify(s.app.file(`${SCENES}/Opening.md`), "touched\n");
    const found = (await findUnfinishedImport(s.app.asApp(), s.storage))!;
    const result = await trashUnfinishedImport(
      { app: s.app.asApp(), storage: s.storage, holdRefresh: s.deps.holdRefresh },
      found,
      new Set([`${SCENES}/Opening.md`])
    );
    expect(result.kept).toEqual([]);
    expect(result.rootRemoved).toBe(true);
    expect(s.app.vault.getAbstractFileByPath(FOLDER)).toBeNull();
  });

  it("untouched leftovers go in one move, with the base levels the run made", async () => {
    const s = setup({});
    s.req.book = { ...s.req.book, baseFolder: "Books" };
    await crashAfter(s, 3);
    const found = (await findUnfinishedImport(s.app.asApp(), s.storage))!;
    expect(found.journal.root).toBe("Books");
    const result = await trashUnfinishedImport({ app: s.app.asApp(), storage: s.storage, holdRefresh: s.deps.holdRefresh }, found);
    expect(result.rootRemoved).toBe(true);
    expect(s.app.fileManager.trashed).toEqual(["Books"]);
    expect(s.app.vault.getAbstractFileByPath("Books")).toBeNull();
  });

  it("a scene modified within the slack after the run died still counts as the run's", async () => {
    const s = setup();
    await crashAfter(s, 2);
    s.clock.now += 90 * 1000; // sync touching it a moment later
    await s.app.vault.modify(s.app.file(`${SCENES}/Opening.md`), "Same words, new mtime.\n");
    expect((await findUnfinishedImport(s.app.asApp(), s.storage))?.plan.edited).toEqual([]);
  });

  it("forgets journals that are done with: the index exists, or the folder is gone", async () => {
    const s = setup();
    s.storage.text = JSON.stringify([
      { v: 1, folder: "Writing/Gone", root: "Writing/Gone", folders: ["Writing/Gone"], files: ["a.md"], index: "Gone.md", startedAt: 1 },
      { v: 1, folder: "Writing", root: "Writing", folders: [], files: ["Other.md"], index: "Other.md", startedAt: 1 },
    ]);
    expect(await findUnfinishedImport(s.app.asApp(), s.storage)).toBeNull();
    expect(s.storage.text).toBeNull();
  });

  it("reads past junk, and forgetJournal drops one entry", () => {
    const s = setup();
    s.storage.text = "{not json";
    expect(readJournals(s.storage)).toEqual([]);
    s.storage.text = JSON.stringify([{ v: 2 }, null, { v: 1, folder: "A", root: "A", folders: [], files: [], index: "A.md", startedAt: 5 }]);
    expect(readJournals(s.storage)).toEqual([
      { v: 1, folder: "A", root: "A", folders: [], files: [], index: "A.md", startedAt: 5, updatedAt: 5, done: 0 },
    ]);
    forgetJournal(s.storage, "A");
    expect(s.storage.text).toBeNull();
  });
});
