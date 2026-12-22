/**
 * Arc and thread writes against the index (gotcha 10): `updateArcs` reads the
 * CURRENT list, a scene rename moves an arc's anchor, a removed scene passes it
 * on, and a Grid edit of a plotline keeps the thread's status and payoff.
 */
import { beforeEach, describe, expect, it } from "vitest";
import {
  removeSceneFromIndex,
  renameSceneInIndex,
  updateArcs,
  updatePlotlines,
  updateScenes,
} from "../src/projects/index-writer";
import { upsertPlotline } from "../src/outliner/plotgrid";
import { anchorArc, newArcId, upsertArc } from "../src/serial/arcs";
import { FakeApp } from "./fakes/fake-app";

const INDEX_PATH = "Books/Serial/Serial.md";
const INDEX = `---
longform:
  format: scenes
  title: Serial
  sceneFolder: Chapters
  scenes:
    - Ch 1
    - Ch 2
    - Ch 3
  ignoredFiles: []
inkswell:
  form: serial
  arcs:
    - id: a1
      title: Arc One
      firstScene: Ch 2
    - id: a2
      title: Later
      later: kept
---
Body stays.
`;

function inkswellOf(app: FakeApp): Record<string, unknown> {
  const cache = app.metadataCache.getFileCache(app.vault.getAbstractFileByPath(INDEX_PATH) as never);
  return (cache?.frontmatter?.["inkswell"] as Record<string, unknown>) ?? {};
}

describe("arc writes", () => {
  let app: FakeApp;
  beforeEach(() => {
    app = new FakeApp({ [INDEX_PATH]: INDEX });
  });

  it("updateArcs: two edits from the same pre-state both survive; unknown keys survive", async () => {
    const file = app.file(INDEX_PATH);
    await Promise.all([
      updateArcs(app.asApp(), file, (cur) => upsertArc(cur, "a1", { summary: "Kai arrives" })),
      updateArcs(app.asApp(), file, (cur) => upsertArc(cur, "a2", { targetChapters: 12 })),
    ]);
    expect(inkswellOf(app)["arcs"]).toEqual([
      { id: "a1", title: "Arc One", firstScene: "Ch 2", summary: "Kai arrives" },
      { id: "a2", title: "Later", later: "kept", targetChapters: 12 },
    ]);
    expect(inkswellOf(app)["form"]).toBe("serial");
  });

  it("updateArcs: adding and anchoring compose; emptying the list deletes the key", async () => {
    const file = app.file(INDEX_PATH);
    const id = newArcId();
    await updateArcs(app.asApp(), file, (cur) => anchorArc(upsertArc(cur, id, { title: "Arc Two" }), id, "Ch 3"));
    expect((inkswellOf(app)["arcs"] as { title: string; firstScene?: string }[]).map((a) => [a.title, a.firstScene])).toEqual([
      ["Arc One", "Ch 2"],
      ["Later", undefined],
      ["Arc Two", "Ch 3"],
    ]);
    await updateArcs(app.asApp(), file, () => []);
    expect(inkswellOf(app)).not.toHaveProperty("arcs");
  });

  it("a scene rename moves the arc anchor in the same write", async () => {
    await renameSceneInIndex(app.asApp(), app.file(INDEX_PATH), "Ch 2", "The Draw");
    expect((inkswellOf(app)["arcs"] as { firstScene?: string }[])[0].firstScene).toBe("The Draw");
  });

  it("removing the anchor scene passes the anchor to the next scene", async () => {
    await removeSceneFromIndex(app.asApp(), app.file(INDEX_PATH), "Ch 2");
    expect((inkswellOf(app)["arcs"] as { firstScene?: string }[])[0].firstScene).toBe("Ch 3");
  });

  it("any scene-list transform that drops the anchor passes it on; an untouched list writes no inkswell change", async () => {
    const file = app.file(INDEX_PATH);
    await updateScenes(app.asApp(), file, (scenes) => scenes.filter((s) => s.title !== "Ch 2" && s.title !== "Ch 3"));
    // Ch 2 left (anchor → Ch 3), then Ch 3 left too, with nothing after it → planned.
    expect((inkswellOf(app)["arcs"] as { firstScene?: string }[])[0]).not.toHaveProperty("firstScene");
    const before = JSON.stringify(inkswellOf(app));
    await updateScenes(app.asApp(), file, (scenes) => scenes);
    expect(JSON.stringify(inkswellOf(app))).toBe(before);
  });
});

describe("thread fields on plotlines", () => {
  it("a Grid recolor or rename keeps a thread's status and payoff", async () => {
    const app = new FakeApp({ [INDEX_PATH]: INDEX });
    const file = app.file(INDEX_PATH);
    await updatePlotlines(app.asApp(), file, () => [{ id: "p", title: "Locket", status: "resolved", payoff: "Ch 40" }]);
    await updatePlotlines(app.asApp(), file, (cur) => upsertPlotline(cur, { id: "p", title: "The Locket", color: "#e06c75" }));
    expect(inkswellOf(app)["plotlines"]).toEqual([
      { id: "p", title: "The Locket", color: "#e06c75", status: "resolved", payoff: "Ch 40" },
    ]);
    await updatePlotlines(app.asApp(), file, (cur) => upsertPlotline(cur, { id: "p", title: "The Locket", color: "" }));
    expect(inkswellOf(app)["plotlines"]).toEqual([{ id: "p", title: "The Locket", status: "resolved", payoff: "Ch 40" }]);
  });
});
