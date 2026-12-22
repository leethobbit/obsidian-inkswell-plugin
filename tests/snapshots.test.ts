import { describe, expect, it } from "vitest";
import { parseYaml } from "obsidian";
import {
  linkPathOfSnapshot,
  parseSnapshotBody,
  readSnapshotMeta,
  serializeSnapshot,
  snapshotBasename,
  snapshotStamp,
  sortNewestFirst,
} from "../src/snapshots/snapshot-format";
import { diffProse, paragraphs } from "../src/snapshots/text-diff";
import {
  createSnapshot,
  listSnapshots,
  readSnapshotBody,
  repairSnapshotLinks,
  restoreOnDisk,
  setSnapshotLabel,
  snapshotFolder,
} from "../src/snapshots/snapshot-io";
import { FakeApp } from "./fakes/fake-app";

const meta = { of: "[[The Storm]]", taken: "2026-12-22T14:30", label: "Before the cut", words: 12 };

/** The frontmatter block of a serialized note, parsed the way Obsidian would. */
const frontmatterOf = (note: string): Record<string, unknown> =>
  parseYaml(note.split("\n---\n")[0].replace(/^---\n/, "")) as Record<string, unknown>;

describe("snapshot format round trip", () => {
  const bodies: [string, string][] = [
    ["plain prose", "She opened the door.\n\nRain."],
    ["a trailing newline", "Line one.\n"],
    ["two trailing newlines", "Line one.\n\n"],
    ["an empty body", ""],
    ["only a newline", "\n"],
    ["Windows line endings", "One.\r\n\r\nTwo.\r\n"],
    ["fenced code inside", "Text\n\n```js\nx()\n```\n\nMore ````` five"],
    ["a line that looks like our fence", "````inkswell-snapshot\nnot really\n````"],
    ["frontmatter-looking text", "---\ntitle: no\n---\nbody"],
    ["links and tags", "[[Mina]] met #villain at [[Places/Harbor|the harbor]]."],
    ["non-Latin text", "她打开了门。\n\n「雨だ」"],
  ];
  for (const [name, body] of bodies) {
    it(`gives back ${name} byte for byte`, () => {
      expect(parseSnapshotBody(serializeSnapshot(meta, body))).toBe(body);
    });
  }

  it("writes frontmatter Obsidian parses back to the same values", () => {
    const tricky = { ...meta, label: 'He said "no": #1 [[x]] \\ end', of: "[[Folder/Scene: one]]" };
    const fm = frontmatterOf(serializeSnapshot(tricky, "x"));
    expect(readSnapshotMeta(fm)).toEqual(tricky);
  });

  it("leaves out an empty label", () => {
    const note = serializeSnapshot({ ...meta, label: "  " }, "x");
    expect(note).not.toContain("snapshotLabel");
    expect(readSnapshotMeta(frontmatterOf(note))).toEqual({ of: meta.of, taken: meta.taken, words: 12 });
  });

  it("uses a fence longer than any backtick run in the prose", () => {
    const note = serializeSnapshot(meta, "a `````` b");
    expect(note).toContain("```````inkswell-snapshot\n");
  });

  it("returns null for a note without a snapshot block", () => {
    expect(parseSnapshotBody("---\nsnapshotOf: x\n---\nJust text.")).toBeNull();
    expect(parseSnapshotBody("````inkswell-snapshot\nno closing fence")).toBeNull();
  });
});

describe("readSnapshotMeta", () => {
  it("is null for notes that aren't snapshots", () => {
    expect(readSnapshotMeta(undefined)).toBeNull();
    expect(readSnapshotMeta({ title: "x" })).toBeNull();
    expect(readSnapshotMeta({ snapshotOf: "  " })).toBeNull();
  });

  it("tolerates hand-edited values", () => {
    expect(readSnapshotMeta({ snapshotOf: "[[A]]", snapshotWords: "many" })).toEqual({ of: "[[A]]", taken: "", words: 0 });
  });
});

describe("snapshot names and order", () => {
  const at = new Date(2026, 11, 2, 9, 5);

  it("stamps local time", () => {
    expect(snapshotStamp(at)).toBe("2026-12-02T09:05");
  });

  it("names the file after the scene and the minute, numbering clashes", () => {
    expect(snapshotBasename("The Storm", at, () => false)).toBe("The Storm 2026-12-02 0905");
    const used = new Set(["The Storm 2026-12-02 0905", "The Storm 2026-12-02 0905 2"]);
    expect(snapshotBasename("The Storm", at, (n) => used.has(n))).toBe("The Storm 2026-12-02 0905 3");
  });

  it("makes a scene name safe as a file name", () => {
    expect(snapshotBasename("Who? Me: yes", at, () => false)).toBe("Who- Me- yes 2026-12-02 0905");
    expect(snapshotBasename("...", at, () => false)).toBe("Scene 2026-12-02 0905");
  });

  it("reads the link path out of the wikilink", () => {
    expect(linkPathOfSnapshot("[[Folder/Scene|alias]]")).toBe("Folder/Scene");
    expect(linkPathOfSnapshot("[[Scene#Heading]]")).toBe("Scene");
    expect(linkPathOfSnapshot("Scene")).toBe("Scene");
  });

  it("sorts newest first", () => {
    const list = ["2026-12-01T10:00", "2026-12-22T09:00", "2026-12-05T23:59"].map((taken) => ({
      meta: { ...meta, taken },
    }));
    expect(sortNewestFirst(list).map((s) => s.meta.taken)).toEqual([
      "2026-12-22T09:00",
      "2026-12-05T23:59",
      "2026-12-01T10:00",
    ]);
  });
});

describe("diffProse", () => {
  it("splits paragraphs on blank lines, any line endings", () => {
    expect(paragraphs("\n\nA\r\n\r\nB\nstill B\n\n\n\nC\n")).toEqual(["A", "B\nstill B", "C"]);
  });

  it("reports identical texts", () => {
    const d = diffProse("A.\n\nB.", "A.\r\n\r\nB.\r\n");
    expect(d.identical).toBe(true);
    expect(d.wordsAdded + d.wordsRemoved).toBe(0);
  });

  it("marks words inside an edited paragraph", () => {
    const d = diffProse("The rain fell hard on the roof.", "The rain fell softly on the old roof.");
    expect(d.rows).toEqual([
      {
        kind: "changed",
        segs: [
          { kind: "same", text: "The rain fell " },
          { kind: "removed", text: "hard" },
          { kind: "added", text: "softly" },
          { kind: "same", text: " on the" },
          { kind: "added", text: " old" },
          { kind: "same", text: " roof." },
        ],
      },
    ]);
    expect(d.wordsAdded).toBe(2);
    expect(d.wordsRemoved).toBe(1);
  });

  it("shows a rewritten paragraph as removed + added", () => {
    const d = diffProse("Completely different words here.", "Nothing alike at all now, truly.");
    expect(d.rows.map((r) => r.kind)).toEqual(["removed", "added"]);
  });

  it("shows cut and new paragraphs whole", () => {
    const d = diffProse("A.\n\nCut me.\n\nB.", "A.\n\nB.\n\nNew one.");
    expect(d.rows).toEqual([
      { kind: "same", text: "A." },
      { kind: "removed", text: "Cut me." },
      { kind: "same", text: "B." },
      { kind: "added", text: "New one." },
    ]);
    expect(d.wordsRemoved).toBe(2);
    expect(d.wordsAdded).toBe(2);
  });

  it("folds unchanged paragraphs away from a change, keeping one each side", () => {
    const old = ["P1", "P2", "P3", "P4 old", "P5", "P6", "P7"].join("\n\n");
    const now = ["P1", "P2", "P3", "P4 new", "P5", "P6", "P7"].join("\n\n");
    expect(diffProse(old, now).rows.map((r) => r.kind)).toEqual(["fold", "same", "changed", "same", "fold"]);
    expect(diffProse(old, now).rows[0]).toEqual({ kind: "fold", count: 2 });
  });

  it("handles a long scene with a small edit without a huge table", () => {
    const paras = Array.from({ length: 3000 }, (_, i) => `Paragraph ${i} with some words in it.`);
    const edited = [...paras];
    edited[1500] = "Paragraph 1500 with other words in it.";
    const started = Date.now();
    const d = diffProse(paras.join("\n\n"), edited.join("\n\n"));
    expect(Date.now() - started).toBeLessThan(1000);
    expect(d.rows.filter((r) => r.kind === "changed")).toHaveLength(1);
  });

  it("falls back to replaced paragraphs when the middle is too big to compare", () => {
    const a = Array.from({ length: 2000 }, (_, i) => `a${i}`).join("\n\n");
    const b = Array.from({ length: 2000 }, (_, i) => `b${i}`).join("\n\n");
    const d = diffProse(a, b);
    expect(d.wordsRemoved).toBe(2000);
    expect(d.wordsAdded).toBe(2000);
  });
});

describe("snapshot I/O", () => {
  const scene = "Book/Scenes/The Storm.md";
  const seed = (): FakeApp =>
    new FakeApp({
      "Book/Book.md": "---\nlongform:\n  title: Book\n---\n",
      [scene]: "---\r\nstatus: draft\r\n---\r\nRain fell.\r\n\r\nThunder.",
      "Book/Scenes/Other.md": "Other scene.",
    });
  const folder = snapshotFolder("Book/Book.md");

  it("puts snapshots beside the index note", () => {
    expect(folder).toBe("Book/Snapshots");
    expect(snapshotFolder("Root.md")).toBe("Snapshots");
  });

  it("creates a snapshot the scene's list finds, newest first", async () => {
    const app = seed();
    const at = (h: number) => new Date(2026, 11, 22, h, 0);
    await createSnapshot(app.asApp(), { scene: app.file(scene), folder, body: "First.", now: at(9) });
    await createSnapshot(app.asApp(), { scene: app.file(scene), folder, body: "Second take.", label: " Cut ", now: at(10) });
    await createSnapshot(app.asApp(), { scene: app.file("Book/Scenes/Other.md"), folder, body: "x", now: at(11) });
    // A foreign note in the folder is ignored.
    await app.vault.create("Book/Snapshots/Notes.md", "---\ntitle: mine\n---\nmine");

    const list = listSnapshots(app.asApp(), app.file(scene), folder);
    expect(list.map((s) => [s.file.path, s.meta.label, s.meta.words])).toEqual([
      ["Book/Snapshots/The Storm 2026-12-22 1000.md", "Cut", 2],
      ["Book/Snapshots/The Storm 2026-12-22 0900.md", undefined, 1],
    ]);
    expect(list[0].meta.of).toBe("[[The Storm]]");
    expect(await readSnapshotBody(app.asApp(), list[0].file)).toBe("Second take.");
  });

  it("numbers a second snapshot in the same minute", async () => {
    const app = seed();
    const now = new Date(2026, 11, 22, 9, 0);
    await createSnapshot(app.asApp(), { scene: app.file(scene), folder, body: "a", now });
    const second = await createSnapshot(app.asApp(), { scene: app.file(scene), folder, body: "b", now });
    expect(second.path).toBe("Book/Snapshots/The Storm 2026-12-22 0900 2.md");
  });

  it("sets and clears a label", async () => {
    const app = seed();
    const file = await createSnapshot(app.asApp(), { scene: app.file(scene), folder, body: "a" });
    await setSnapshotLabel(app.asApp(), file, "  Before  ");
    expect(listSnapshots(app.asApp(), app.file(scene), folder)[0].meta.label).toBe("Before");
    await setSnapshotLabel(app.asApp(), file, "");
    expect(listSnapshots(app.asApp(), app.file(scene), folder)[0].meta.label).toBeUndefined();
    expect(await readSnapshotBody(app.asApp(), file)).toBe("a");
  });

  it("restores the body on disk, keeping frontmatter and the file's line endings", async () => {
    const app = seed();
    await restoreOnDisk(app.asApp(), app.file(scene), "Old one.\n\nOld two.");
    expect(app.vault.raw(scene)).toBe("---\r\nstatus: draft\r\n---\r\nOld one.\r\n\r\nOld two.");
  });

  it("round-trips a scene through snapshot and restore byte for byte", async () => {
    const app = seed();
    const original = app.vault.raw(scene) as string;
    const body = original.slice("---\r\nstatus: draft\r\n---\r\n".length);
    const snap = await createSnapshot(app.asApp(), { scene: app.file(scene), folder, body });
    await restoreOnDisk(app.asApp(), app.file(scene), "Something else.");
    await restoreOnDisk(app.asApp(), app.file(scene), (await readSnapshotBody(app.asApp(), snap)) as string);
    expect(app.vault.raw(scene)).toBe(original);
  });

  it("repoints snapshots at a renamed scene when the link no longer resolves", async () => {
    const app = seed();
    const snap = await createSnapshot(app.asApp(), { scene: app.file(scene), folder, body: "a" });
    await app.vault.rename(app.file(scene), "Book/Scenes/The Calm.md");
    expect(listSnapshots(app.asApp(), app.file("Book/Scenes/The Calm.md"), folder)).toHaveLength(0);
    const fixed = await repairSnapshotLinks(app.asApp(), [{ file: app.file("Book/Scenes/The Calm.md"), oldPath: scene }]);
    expect(fixed).toBe(1);
    const list = listSnapshots(app.asApp(), app.file("Book/Scenes/The Calm.md"), folder);
    expect(list.map((s) => s.file.path)).toEqual([snap.path]);
    expect(list[0].meta.of).toBe("[[The Calm]]");
    // Nothing left to repair the second time.
    expect(await repairSnapshotLinks(app.asApp(), [{ file: app.file("Book/Scenes/The Calm.md"), oldPath: scene }])).toBe(0);
  });

  it("leaves snapshots alone when an unrelated note is renamed", async () => {
    const app = seed();
    await createSnapshot(app.asApp(), { scene: app.file(scene), folder, body: "a" });
    await app.vault.rename(app.file("Book/Scenes/Other.md"), "Book/Scenes/Renamed.md");
    expect(
      await repairSnapshotLinks(app.asApp(), [{ file: app.file("Book/Scenes/Renamed.md"), oldPath: "Book/Scenes/Other.md" }])
    ).toBe(0);
  });
});
