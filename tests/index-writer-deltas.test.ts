/**
 * Regression suite for the stale-snapshot data-loss class (the beats bug): every
 * inkswell sub-key writer must apply DELTAS against the file's CURRENT state, so
 * two edits issued from the same rendered (pre-write) state both survive. With
 * the old wholesale writers, the second write silently erased the first — these
 * tests are the canonical "fill two beat boxes, keep both" repro, per key.
 */
import { beforeEach, describe, expect, it } from "vitest";
import {
  persistChapterChecklistItem,
  persistChecklistItem,
  persistGoalsPatch,
  updateArcTracked,
  updateBeats,
  updateDecisions,
  updateNextUp,
  updateSerial,
  updateStyleEntries,
  writeArchived,
} from "../src/projects/index-writer";
import { setAssignment } from "../src/outliner/beats";
import { renameSceneInBeats } from "../src/outliner/beats";
import { upsertDecision, removeDecision, setDecisionStatus } from "../src/revisions/decisions";
import type { RevisionDecision } from "../src/revisions/types";
import type { BeatSheet } from "../src/outliner/beat-templates";
import type { StyleEntry } from "../src/revisions/stylesheet";
import type { SerialSettings } from "../src/serial/settings";
import { FakeApp } from "./fakes/fake-app";

const INDEX_PATH = "Books/My Novel/My Novel.md";

const INDEX = `---
longform:
  format: scenes
  title: My Novel
  sceneFolder: Scenes
  scenes:
    - Alpha
  ignoredFiles: []
---
# My Novel

Hand-written index body — must survive every write byte-for-byte.
`;

const SCENE = "---\nstatus: draft\n---\nThe lamplighter came at dusk.\n";
const SCENE_PATH = "Books/My Novel/Scenes/Alpha.md";

function inkswellOf(app: FakeApp): Record<string, unknown> {
  const cache = app.metadataCache.getFileCache(app.vault.getAbstractFileByPath(INDEX_PATH) as never);
  return ((cache?.frontmatter?.["inkswell"] as Record<string, unknown>) ?? {});
}

function decision(id: string, text: string): RevisionDecision {
  return { id, text, scene: null, status: "pending", created: "2026-08-11T00:00:00Z" };
}

describe("inkswell delta writers (stale-snapshot regression)", () => {
  let app: FakeApp;

  beforeEach(() => {
    app = new FakeApp({ [INDEX_PATH]: INDEX, [SCENE_PATH]: SCENE });
  });

  it("nextUp: sets, trims, and clears without touching sibling keys", async () => {
    const file = app.file(INDEX_PATH);
    await updateBeats(app.asApp(), file, (cur) =>
      setAssignment(cur, "catalyst", { note: "Keep me." })
    );
    await updateNextUp(app.asApp(), file, "  Finish the bridge scene  ");
    expect(inkswellOf(app)["nextUp"]).toBe("Finish the bridge scene");
    expect((inkswellOf(app)["beats"] as BeatSheet).assignments["catalyst"]?.note).toBe("Keep me.");

    await updateNextUp(app.asApp(), file, "   ");
    expect(inkswellOf(app)).not.toHaveProperty("nextUp");
    expect((inkswellOf(app)["beats"] as BeatSheet).assignments["catalyst"]?.note).toBe("Keep me.");
  });

  it("archived: sets true, clears by deleting the key, never touches sibling keys", async () => {
    const file = app.file(INDEX_PATH);
    await updateNextUp(app.asApp(), file, "Keep me.");
    await writeArchived(app.asApp(), file, true);
    expect(inkswellOf(app)["archived"]).toBe(true);
    expect(inkswellOf(app)["nextUp"]).toBe("Keep me.");

    await writeArchived(app.asApp(), file, false);
    expect(inkswellOf(app)).not.toHaveProperty("archived");
    expect(inkswellOf(app)["nextUp"]).toBe("Keep me.");
    expect(app.vault.raw(INDEX_PATH)).toContain("Hand-written index body — must survive every write byte-for-byte.");
  });

  it("archived + another key written from the same pre-state: both survive", async () => {
    const file = app.file(INDEX_PATH);
    await Promise.all([
      writeArchived(app.asApp(), file, true),
      updateNextUp(app.asApp(), file, "From the same render."),
    ]);
    expect(inkswellOf(app)["archived"]).toBe(true);
    expect(inkswellOf(app)["nextUp"]).toBe("From the same render.");
  });

  it("beats: notes written box-after-box from the same pre-state both survive", async () => {
    const file = app.file(INDEX_PATH);
    // Both writes express only their own delta — like two textareas blurring in
    // sequence while the panel never re-rendered in between.
    await updateBeats(app.asApp(), file, (cur) =>
      setAssignment(cur, "opening-image", { note: "NOTE ONE" })
    );
    await updateBeats(app.asApp(), file, (cur) =>
      setAssignment(cur, "theme-stated", { note: "NOTE TWO" })
    );

    const beats = inkswellOf(app)["beats"] as BeatSheet;
    expect(beats.assignments["opening-image"]?.note).toBe("NOTE ONE");
    expect(beats.assignments["theme-stated"]?.note).toBe("NOTE TWO");
  });

  it("beats: template switch preserves assignments saved since the panel rendered", async () => {
    const file = app.file(INDEX_PATH);
    await updateBeats(app.asApp(), file, (cur) =>
      setAssignment(cur, "catalyst", { note: "The letter arrives." })
    );
    // A stale panel switches templates knowing nothing about the note above.
    await updateBeats(app.asApp(), file, (cur) => ({
      template: "romancing-the-beat",
      assignments: cur?.assignments ?? {},
    }));

    const beats = inkswellOf(app)["beats"] as BeatSheet;
    expect(beats.template).toBe("romancing-the-beat");
    expect(beats.assignments["catalyst"]?.note).toBe("The letter arrives.");
  });

  it("beats: scene-link list ops compose (add + add + remove by title)", async () => {
    const file = app.file(INDEX_PATH);
    const link = (title: string) =>
      updateBeats(app.asApp(), file, (cur) => {
        const scenes = cur?.assignments["midpoint"]?.scenes ?? [];
        return setAssignment(cur, "midpoint", {
          scenes: scenes.includes(title) ? scenes : [...scenes, title],
        });
      });
    await link("Alpha");
    await link("Beta");
    await updateBeats(app.asApp(), file, (cur) =>
      setAssignment(cur, "midpoint", {
        scenes: (cur?.assignments["midpoint"]?.scenes ?? []).filter((s) => s !== "Alpha"),
      })
    );
    const beats = inkswellOf(app)["beats"] as BeatSheet;
    expect(beats.assignments["midpoint"]?.scenes).toEqual(["Beta"]);
  });

  it("beats: a null transform result skips the write (rename with no references)", async () => {
    const file = app.file(INDEX_PATH);
    await updateBeats(app.asApp(), file, (cur) =>
      setAssignment(cur, "finale", { scenes: ["Alpha"] })
    );
    const before = app.vault.raw(INDEX_PATH);
    await updateBeats(app.asApp(), file, (cur) => renameSceneInBeats(cur, "Nowhere", "Elsewhere"));
    expect(app.vault.raw(INDEX_PATH)).toBe(before);
    // And a rename that DOES match rewrites the link against current state.
    await updateBeats(app.asApp(), file, (cur) => renameSceneInBeats(cur, "Alpha", "Alpha Prime"));
    const beats = inkswellOf(app)["beats"] as BeatSheet;
    expect(beats.assignments["finale"]?.scenes).toEqual(["Alpha Prime"]);
  });

  it("checklist: ticking two checkpoints in a row keeps both ticks", async () => {
    const file = app.file(INDEX_PATH);
    await persistChecklistItem(app.asApp(), file, "story", "premise", { done: true });
    await persistChecklistItem(app.asApp(), file, "page", "adverbs", { note: "sweep ch. 3" });

    const data = inkswellOf(app)["revisionChecklist"] as Record<string, Record<string, unknown>>;
    expect(data["story"]["premise"]).toEqual({ done: true });
    expect(data["page"]["adverbs"]).toEqual({ note: "sweep ch. 3" });
  });

  it("checklist: clearing the only engaged item prunes item, tier, and key", async () => {
    const file = app.file(INDEX_PATH);
    await persistChecklistItem(app.asApp(), file, "story", "premise", { done: true });
    await persistChecklistItem(app.asApp(), file, "story", "premise", { done: false });
    expect("revisionChecklist" in inkswellOf(app)).toBe(false);
  });

  it("chapter checklist: two ticks compose and pin the derived chapter id once", async () => {
    const file = app.file(INDEX_PATH);
    const chapter = { id: "c:One", title: "One", firstScene: "Alpha" };
    await persistChapterChecklistItem(app.asApp(), file, chapter, "hook", { done: true });
    await persistChapterChecklistItem(app.asApp(), file, chapter, "paced", { note: "slow start" });
    await persistChecklistItem(app.asApp(), file, "story", "premise", { done: true });

    const ink = inkswellOf(app);
    const data = ink["revisionChecklist"] as Record<string, Record<string, unknown>>;
    expect(data["chapter"]).toEqual({ "c:One": { hook: { done: true }, paced: { note: "slow start" } } });
    expect(data["story"]).toEqual({ premise: { done: true } });
    expect(ink["chapters"]).toEqual([{ id: "c:One", title: "One", firstScene: "Alpha" }]);
  });

  it("chapter checklist: clearing prunes the key but leaves the pinned chapter", async () => {
    const file = app.file(INDEX_PATH);
    const chapter = { id: "c:One", title: "One", firstScene: "Alpha" };
    await persistChapterChecklistItem(app.asApp(), file, chapter, "hook", { done: true });
    await persistChapterChecklistItem(app.asApp(), file, chapter, "hook", { done: false });
    const ink = inkswellOf(app);
    expect("revisionChecklist" in ink).toBe(false);
    expect(ink["chapters"]).toEqual([{ id: "c:One", title: "One", firstScene: "Alpha" }]);
  });

  it("chapter checklist: an unticked first write doesn't pin anything", async () => {
    const file = app.file(INDEX_PATH);
    await persistChapterChecklistItem(app.asApp(), file, { id: "c:One", title: "One" }, "hook", { done: false });
    expect("chapters" in inkswellOf(app)).toBe(false);
  });

  it("decisions: upsert + upsert + status change from the same pre-state all land", async () => {
    const file = app.file(INDEX_PATH);
    await updateDecisions(app.asApp(), file, (cur) => upsertDecision(cur, decision("d1", "Brother is dead.")));
    await updateDecisions(app.asApp(), file, (cur) => upsertDecision(cur, decision("d2", "Move the duel to ch. 9.")));
    await updateDecisions(app.asApp(), file, (cur) => setDecisionStatus(cur, "d1", "applied"));

    const list = inkswellOf(app)["revisions"] as RevisionDecision[];
    expect(list).toHaveLength(2);
    expect(list.find((d) => d.id === "d1")?.status).toBe("applied");
    expect(list.find((d) => d.id === "d2")?.text).toBe("Move the duel to ch. 9.");
  });

  it("decisions: removing a concurrently-removed id no-ops; emptied list deletes the key", async () => {
    const file = app.file(INDEX_PATH);
    await updateDecisions(app.asApp(), file, (cur) => upsertDecision(cur, decision("d1", "x")));
    await updateDecisions(app.asApp(), file, (cur) => removeDecision(cur, "d1"));
    await updateDecisions(app.asApp(), file, (cur) => removeDecision(cur, "d1"));
    expect("revisions" in inkswellOf(app)).toBe(false);
  });

  it("goals: target and deadline patched from the same pre-state both survive", async () => {
    const file = app.file(INDEX_PATH);
    await persistGoalsPatch(app.asApp(), file, { target: 80000 });
    await persistGoalsPatch(app.asApp(), file, { deadline: "2026-12-31" });
    expect(inkswellOf(app)["goals"]).toEqual({ target: 80000, deadline: "2026-12-31" });

    await persistGoalsPatch(app.asApp(), file, { target: undefined });
    expect(inkswellOf(app)["goals"]).toEqual({ deadline: "2026-12-31" });
    await persistGoalsPatch(app.asApp(), file, { deadline: undefined });
    expect("goals" in inkswellOf(app)).toBe(false);
  });

  it("serial: two patches from the same pre-state both survive (the first edit survives)", async () => {
    const file = app.file(INDEX_PATH);
    // Two inline fields saved one after the other from one rendered header.
    await Promise.all([
      updateSerial(app.asApp(), file, { status: "hiatus" }),
      updateSerial(app.asApp(), file, { plannedChapters: 30 }),
    ]);
    await updateSerial(app.asApp(), file, { schedule: { days: ["mon", "fri"] } });
    expect(inkswellOf(app)["serial"]).toEqual({
      status: "hiatus",
      plannedChapters: 30,
      schedule: { days: ["mon", "fri"] },
    });
  });

  it("serial: a transform reads the CURRENT block, so two day toggles from one render both survive", async () => {
    const file = app.file(INDEX_PATH);
    await updateSerial(app.asApp(), file, { schedule: { days: ["mon"] }, status: "ongoing" });
    // The panel's day buttons, clicked twice before the first write re-renders.
    const toggle = (day: "wed" | "fri") => (cur: SerialSettings) => ({
      schedule: { days: [...(cur.schedule?.days ?? []), day] },
    });
    await Promise.all([updateSerial(app.asApp(), file, toggle("wed")), updateSerial(app.asApp(), file, toggle("fri"))]);
    expect(inkswellOf(app)["serial"]).toEqual({ status: "ongoing", schedule: { days: ["mon", "wed", "fri"] } });
  });

  it("serial: undefined clears a field, an emptied block deletes the key, unknown fields are kept", async () => {
    const file = app.file(INDEX_PATH);
    await updateSerial(app.asApp(), file, { status: "ongoing", bufferFrom: "final" });
    // A field a later version writes must survive this version's edits.
    await app.asApp().fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
      (fm["inkswell"] as Record<string, Record<string, unknown>>)["serial"]["earlyAccess"] = 3;
    });
    await updateSerial(app.asApp(), file, { bufferFrom: undefined });
    expect(inkswellOf(app)["serial"]).toEqual({ status: "ongoing", earlyAccess: 3 });

    await updateSerial(app.asApp(), file, { status: undefined });
    expect(inkswellOf(app)["serial"]).toEqual({ earlyAccess: 3 });
    await app.asApp().fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
      delete (fm["inkswell"] as Record<string, Record<string, unknown>>)["serial"]["earlyAccess"];
    });
    await updateSerial(app.asApp(), file, { plannedChapters: undefined });
    expect("serial" in inkswellOf(app)).toBe(false);
    expect(app.vault.raw(INDEX_PATH)).toContain("Hand-written index body — must survive every write byte-for-byte.");
  });

  it("style sheet: add + add + remove-by-id compose; emptied list deletes the key", async () => {
    const file = app.file(INDEX_PATH);
    const entry = (id: string, canonical: string): StyleEntry => ({
      id,
      canonical,
      variants: [],
      kind: "spelling",
    });
    await updateStyleEntries(app.asApp(), file, (cur) => [...cur, entry("s1", "grey")]);
    await updateStyleEntries(app.asApp(), file, (cur) => [...cur, entry("s2", "Regime")]);
    let sheet = inkswellOf(app)["styleSheet"] as { entries: StyleEntry[] };
    expect(sheet.entries.map((e) => e.canonical)).toEqual(["grey", "Regime"]);

    await updateStyleEntries(app.asApp(), file, (cur) => cur.filter((e) => e.id !== "s1"));
    sheet = inkswellOf(app)["styleSheet"] as { entries: StyleEntry[] };
    expect(sheet.entries.map((e) => e.id)).toEqual(["s2"]);
    await updateStyleEntries(app.asApp(), file, (cur) => cur.filter((e) => e.id !== "s2"));
    expect("styleSheet" in inkswellOf(app)).toBe(false);
  });

  it("arc tracked: add + add + remove compose through the wikilink codec", async () => {
    const file = app.file(INDEX_PATH);
    const codec = {
      parse: (raw: unknown) =>
        Array.isArray(raw)
          ? raw
              .filter((x): x is string => typeof x === "string")
              .map((x) => x.replace(/^\[\[|\]\]$/g, ""))
          : [],
      serialize: (names: string[]) => names.map((n) => `[[${n}]]`),
    };
    await updateArcTracked(app.asApp(), file, (names) => [...names, "Mara"], codec);
    await updateArcTracked(app.asApp(), file, (names) => [...names, "Teo"], codec);
    expect(inkswellOf(app)["arcTracked"]).toEqual(["[[Mara]]", "[[Teo]]"]);
    await updateArcTracked(app.asApp(), file, (names) => names.filter((n) => n !== "Mara"), codec);
    expect(inkswellOf(app)["arcTracked"]).toEqual(["[[Teo]]"]);
  });

  it("cross-key interleave: concurrent writes to three keys all land; bodies untouched", async () => {
    const file = app.file(INDEX_PATH);
    const sceneBefore = app.vault.raw(SCENE_PATH);
    await Promise.all([
      updateBeats(app.asApp(), file, (cur) => setAssignment(cur, "setup", { done: true })),
      persistChecklistItem(app.asApp(), file, "story", "stakes", { done: true }),
      updateDecisions(app.asApp(), file, (cur) => upsertDecision(cur, decision("d9", "z"))),
      persistGoalsPatch(app.asApp(), file, { target: 50000 }),
    ]);

    const ink = inkswellOf(app);
    expect((ink["beats"] as BeatSheet).assignments["setup"]).toEqual({ done: true });
    expect((ink["revisionChecklist"] as Record<string, unknown>)["story"]).toEqual({
      stakes: { done: true },
    });
    expect((ink["revisions"] as RevisionDecision[]).map((d) => d.id)).toEqual(["d9"]);
    expect(ink["goals"]).toEqual({ target: 50000 });

    // Gotcha #3 invariant, extended to the delta writers: scene files and the
    // index BODY are byte-identical after any index-frontmatter write.
    expect(app.vault.raw(SCENE_PATH)).toBe(sceneBefore);
    expect(app.vault.raw(INDEX_PATH)).toContain(
      "Hand-written index body — must survive every write byte-for-byte."
    );
  });
});
