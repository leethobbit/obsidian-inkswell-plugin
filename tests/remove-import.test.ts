/**
 * Remove this import (D10, decision 8): the index, the scenes it lists,
 * Images/ and Import notes go to the trash; scenes edited since the import are
 * offered unticked; notes the writer added are never touched; the folder goes
 * only once empty.
 */
import { describe, expect, it } from "vitest";
import { ImportDeps, runImport } from "../src/import/import-io";
import { JournalStorage } from "../src/import/import-journal";
import { canRemoveImport, planRemoveImport, removeImport } from "../src/import/remove-import";
import { updateScenes } from "../src/projects/index-writer";
import { FakeApp } from "./fakes/fake-app";
import { buildPlan, sampleSpec } from "./fakes/import-plan";

const FOLDER = "Writing/The Glass Harbor";
const INDEX = `${FOLDER}/The Glass Harbor.md`;
const SCENES = `${FOLDER}/Draft 1`;
const IMAGE = `${FOLDER}/Images/image1.png`;
const MIN = 60 * 1000;
const T0 = Date.UTC(2026, 11, 23, 14, 0, 20);

const noJournal: JournalStorage = { read: () => null, write: () => {} };

async function imported() {
  const app = new FakeApp({ "Writing/Other.md": "other\n" });
  const clock = { now: T0 };
  app.vault.clock = () => clock.now;
  const holds = { taken: 0, open: 0 };
  const deps: ImportDeps = {
    app: app.asApp(),
    settings: { baseFolder: "Writing", codexFolder: "Codex", coLocateCodex: false },
    holdRefresh: () => {
      holds.taken++;
      holds.open++;
      return () => void holds.open--;
    },
    journal: noJournal,
    now: () => clock.now,
    yieldToUi: async () => {},
  };
  const spec = sampleSpec();
  spec.chapters[0].scenes[0].text = "A map: {img:rId7}";
  const { plan, read, render, renderNotes } = buildPlan(spec, {
    rId7: { name: "image1.png", mime: "image/png", data: new Uint8Array([1, 2]) },
  });
  const result = await runImport(deps, {
    plan,
    read,
    source: "Glass.docx",
    book: { title: "The Glass Harbor", baseFolder: "Writing", sceneFolder: "Draft 1" },
    renderScene: render,
    renderNotes,
  });
  expect(result.kind).toBe("created");
  const removeDeps = { app: app.asApp(), holdRefresh: deps.holdRefresh };
  return { app, clock, holds, removeDeps };
}

describe("planRemoveImport", () => {
  it("is offered only on an imported book", async () => {
    const app = new FakeApp({
      "Book/Book.md": "---\nlongform:\n  format: scenes\n  title: Book\n  sceneFolder: /\n  scenes: []\n---\n",
    });
    expect(await planRemoveImport(app.asApp(), app.file("Book/Book.md"))).toBeNull();
    expect(canRemoveImport(null)).toBe(false);
    expect(canRemoveImport({ imported: { from: "md", started: "2026-12-23T13:59+00:00", at: "2026-12-23T14:00+00:00" } })).toBe(true);
  });

  it("right after the import: everything it made, and nothing else", async () => {
    const { app } = await imported();
    const plan = (await planRemoveImport(app.asApp(), app.file(INDEX)))!;
    expect(plan.files).toEqual(
      [
        INDEX,
        IMAGE,
        `${FOLDER}/Import notes.md`,
        `${SCENES}/Opening.md`,
        `${SCENES}/Chapter 1 - Salt – 1.md`,
        `${SCENES}/Chapter 1 - Salt – 2.md`,
        `${SCENES}/Anna.md`,
        `${SCENES}/Anna 2.md`,
      ].sort()
    );
    expect(plan.edited).toEqual([]);
    expect(plan.keep).toEqual([]);
    expect(plan.trashRoot).toBe(true);
    expect(plan.imported).toMatchObject({ from: "docx", source: "Glass.docx" });
  });
});

describe("the writer's older files (moving a note keeps its mtime)", () => {
  it("an old note added as a scene and an old picture in Images are kept unless ticked", async () => {
    const { app, clock, removeDeps } = await imported();
    clock.now = T0 + 30 * MIN;
    const old = `${SCENES}/The chapter I wrote in spring.md`;
    const picture = `${FOLDER}/Images/map.png`;
    (await app.vault.create(old, "Months of work.\n")).stat.mtime = T0 - 200 * 24 * 60 * MIN;
    (await app.vault.createBinary(picture, new Uint8Array([7]).buffer)).stat.mtime = T0 - 90 * 24 * 60 * MIN;
    await updateScenes(app.asApp(), app.file(INDEX), (scenes) => [
      ...scenes,
      { title: "The chapter I wrote in spring", indent: 0 },
    ]);

    const plan = (await planRemoveImport(app.asApp(), app.file(INDEX)))!;
    expect(plan.edited).toEqual([old, picture].sort());
    const result = await removeImport(removeDeps, plan);
    expect(result.kept).toEqual([old, picture].sort());
    expect(app.vault.raw(old)).toBe("Months of work.\n");
    expect(app.vault.binary(picture)).toEqual(new Uint8Array([7]));
    expect(app.vault.getAbstractFileByPath(INDEX)).toBeNull();
  });
});

describe("removeImport moves whole folders when it can", () => {
  it("a compiled manuscript keeps the book folder; the scenes still go in one move, the index last", async () => {
    const { app, removeDeps } = await imported();
    await app.vault.create(`${FOLDER}/Manuscript.md`, "compiled\n");
    const plan = (await planRemoveImport(app.asApp(), app.file(INDEX)))!;
    const result = await removeImport(removeDeps, plan);
    expect(app.fileManager.trashed).toEqual([`${FOLDER}/Images`, SCENES, `${FOLDER}/Import notes.md`, INDEX]);
    expect(result.trashed).toEqual(plan.files);
    expect(result.kept).toEqual([`${FOLDER}/Manuscript.md`]);
    expect(result.rootRemoved).toBe(false);
  });

  it("a folder holding something only the disk knows (a .git folder, a file just synced) stays", async () => {
    const { app, removeDeps } = await imported();
    const { adapter } = app.vault;
    const list = adapter.list;
    adapter.list = async (path) => {
      if (path === `${FOLDER}/.git`) return { files: [`${FOLDER}/.git/HEAD`], folders: [] };
      const res = await list(path);
      if (path === FOLDER) return { ...res, folders: [...res.folders, `${FOLDER}/.git`] };
      return path === SCENES ? { ...res, files: [...res.files, `${SCENES}/Arriving.md`] } : res;
    };
    const plan = (await planRemoveImport(app.asApp(), app.file(INDEX)))!;
    const result = await removeImport(removeDeps, plan);
    expect(result.trashed).toEqual(plan.files); // every file of ours went...
    expect(app.fileManager.trashed).toContain(`${SCENES}/Opening.md`); // ...one by one
    expect(app.fileManager.trashed).not.toContain(SCENES);
    expect(app.fileManager.trashed).not.toContain(FOLDER);
    expect(result).toMatchObject({ failed: [], rootRemoved: false });
  });

  it("a scene another book uses is that book's: named as staying, never offered", async () => {
    const { app, removeDeps } = await imported();
    const shared = `${SCENES}/Anna.md`;
    const plan = (await planRemoveImport(app.asApp(), app.file(INDEX), new Set([shared])))!;
    expect(plan.keep).toEqual([shared]);
    expect([...plan.files, ...plan.edited]).not.toContain(shared);
    const result = await removeImport(removeDeps, plan);
    expect(result.kept).toEqual([shared]);
    expect(app.vault.raw(shared)).toBeDefined();
  });

  it("an edit only the disk knows about yet (another app wrote it) is listed, or kept if it lands after the plan", async () => {
    const { app, removeDeps } = await imported();
    app.vault.diskTime.set(`${SCENES}/Anna.md`, T0 + 30 * MIN);
    const plan = (await planRemoveImport(app.asApp(), app.file(INDEX)))!;
    expect(plan.edited).toEqual([`${SCENES}/Anna.md`]);
    app.vault.diskTime.set(`${SCENES}/Opening.md`, T0 + 31 * MIN);
    const result = await removeImport(removeDeps, plan);
    expect(result.kept).toEqual([`${SCENES}/Anna.md`, `${SCENES}/Opening.md`]);
    expect(app.vault.raw(`${SCENES}/Opening.md`)).toBeDefined();
  });

  it("a folder move that fails falls back to file by file; a file that can't go is listed", async () => {
    const { app, removeDeps } = await imported();
    const fm = app.fileManager;
    const trash = fm.trashFile.bind(fm);
    fm.trashFile = (f) =>
      f.path === FOLDER || f.path === SCENES || f.path === `${SCENES}/Anna.md` ? Promise.reject(new Error("locked")) : trash(f);
    const plan = (await planRemoveImport(app.asApp(), app.file(INDEX)))!;
    const result = await removeImport(removeDeps, plan);
    expect(result.failed).toEqual([`${SCENES}/Anna.md`]);
    expect(result.trashed).toHaveLength(plan.files.length - 1);
    expect(app.vault.raw(`${SCENES}/Anna.md`)).toBeDefined();
  });
});

describe("removeImport", () => {
  it("keeps edited and added scenes (unless ticked) and the writer's own notes; the index always goes", async () => {
    const { app, clock, holds, removeDeps } = await imported();
    clock.now = T0 + 30 * MIN;
    // The writer revised a scene, compiled a manuscript, and added a scene of their own.
    await app.vault.modify(app.file(`${SCENES}/Anna.md`), "Anna woke early, revised.\n");
    await app.vault.create(`${FOLDER}/Manuscript.md`, "compiled\n");
    await app.vault.create(`${SCENES}/New scene.md`, "added later\n");
    await updateScenes(app.asApp(), app.file(INDEX), (scenes) => [...scenes, { title: "New scene", indent: 0 }]);

    const plan = (await planRemoveImport(app.asApp(), app.file(INDEX)))!;
    // The added scene is listed in the index: offered with the edited ones.
    expect(plan.edited).toEqual([`${SCENES}/Anna.md`, `${SCENES}/New scene.md`]);
    expect(plan.keep).toEqual([`${FOLDER}/Manuscript.md`]);
    expect(plan.files).toContain(INDEX); // edited by Inkswell itself, still the book

    const result = await removeImport(removeDeps, plan);
    expect(result.failed).toEqual([]);
    expect(result.kept).toEqual([`${SCENES}/Anna.md`, `${SCENES}/New scene.md`, `${FOLDER}/Manuscript.md`]);
    expect(result.trashed).toEqual(plan.files);
    expect(app.vault.raw(`${SCENES}/Anna.md`)).toBe("Anna woke early, revised.\n");
    expect(app.vault.raw(`${FOLDER}/Manuscript.md`)).toBe("compiled\n");
    expect(app.vault.getAbstractFileByPath(INDEX)).toBeNull();
    // Images emptied out and went; the folders holding kept notes stay.
    expect(app.vault.getAbstractFileByPath(`${FOLDER}/Images`)).toBeNull();
    expect(app.vault.getAbstractFileByPath(SCENES)).not.toBeNull();
    expect(result.rootRemoved).toBe(false);
    expect(app.vault.raw("Writing/Other.md")).toBe("other\n");
    expect(holds).toEqual({ taken: 2, open: 0 });
  });

  it("a ticked edited scene goes too", async () => {
    const { app, clock, removeDeps } = await imported();
    clock.now = T0 + 30 * MIN;
    await app.vault.modify(app.file(`${SCENES}/Anna.md`), "revised\n");
    const plan = (await planRemoveImport(app.asApp(), app.file(INDEX)))!;
    const result = await removeImport(removeDeps, plan, new Set([`${SCENES}/Anna.md`]));
    expect(result.kept).toEqual([]);
    expect(result.rootRemoved).toBe(true);
    expect(app.vault.getAbstractFileByPath(FOLDER)).toBeNull();
  });

  it("an untouched book goes in one move", async () => {
    const { app, clock, removeDeps } = await imported();
    clock.now = T0 + 90 * 1000; // within the slack: still the import's
    const plan = (await planRemoveImport(app.asApp(), app.file(INDEX)))!;
    const result = await removeImport(removeDeps, plan);
    expect(result.rootRemoved).toBe(true);
    expect(app.fileManager.trashed).toEqual([FOLDER]);
    expect(result.trashed).toHaveLength(8);
  });

  it("a scene edited between the plan and the click is kept", async () => {
    const { app, clock, removeDeps } = await imported();
    const plan = (await planRemoveImport(app.asApp(), app.file(INDEX)))!;
    clock.now = T0 + 30 * MIN;
    await app.vault.modify(app.file(`${SCENES}/Opening.md`), "typed just now\n");
    const result = await removeImport(removeDeps, plan);
    expect(result.kept).toEqual([`${SCENES}/Opening.md`]);
    expect(app.vault.raw(`${SCENES}/Opening.md`)).toBe("typed just now\n");
    expect(app.vault.getAbstractFileByPath(FOLDER)).not.toBeNull();
  });
});
