/**
 * Divider-led scenes vs frontmatter writes (data-safety review 2026-12, #4/#5).
 *
 * Inkswell reads a leading `---…---` block as frontmatter only when it parses as
 * a YAML mapping, so a scene whose body opens with a `---` divider is all prose.
 * Obsidian's `processFrontMatter` (`O4` in the 1.15.1 bundle; ported as-is in
 * the FakeApp) fences ANY leading pair: it wrote new keys over the opening
 * passage, or with no keys left deleted it with both dividers. Every Inkswell
 * write now goes through lib/frontmatter's `writeFrontmatter` (lint bans the
 * other), and Split gives moved divider-led prose an empty block in front.
 * Live-confirmed against Obsidian before the fix (2026-12-23).
 */
import { describe, expect, it } from "vitest";
import { writeSceneMeta } from "../src/scenes/scene-meta";
import { writeFrontmatterBulk } from "../src/lib/bulk-frontmatter";
import { applyWordTarget, wordTargetChanges } from "../src/scenes/word-target";
import { createSceneFile } from "../src/outliner/create-scene";
import { starterSceneTemplate } from "../src/scenes/scene-template";
import { parseNote } from "../src/lib/frontmatter";
import { SceneSession } from "../src/views/scene-session";
import { FakeApp } from "./fakes/fake-app";

const PASSAGE = "She closed the door for the last time.";
const SCENE_PATH = "Book/Scenes/Alpha.md";
/** Exactly the H2 fixture in tests/frontmatter.test.ts: no frontmatter, divider-led body. */
const DIVIDER_LED = `---\n\n${PASSAGE}\n\n---\n\nThe next morning the street was empty.\n`;

const SETTINGS = { baseFolder: "Inkswell", codexFolder: "Codex", coLocateCodex: true };

describe("pfm-divider-led-scene-loses-opening", () => {
  it("pfm-divider-led-scene-loses-opening: setting Status (writeSceneMeta) keeps the opening passage", async () => {
    const app = new FakeApp({ [SCENE_PATH]: DIVIDER_LED });
    expect(parseNote(DIVIDER_LED).body).toBe(DIVIDER_LED); // Inkswell reads it all as prose

    await writeSceneMeta(app.asApp(), app.file(SCENE_PATH) as never, { status: "draft" });

    const raw = app.vault.raw(SCENE_PATH) ?? "";
    const after = parseNote(raw);
    expect(after.data["status"]).toBe("draft");
    // A frontmatter-only write must leave the body byte-identical.
    expect(raw).toContain(PASSAGE);
    expect(after.body).toBe(DIVIDER_LED);
  });

  it("pfm-divider-led-scene-loses-opening: clicking the Color 'x' with no color set keeps the opening passage", async () => {
    const app = new FakeApp({ [SCENE_PATH]: DIVIDER_LED });
    // scene-meta-form.ts:354 → save({ color: undefined }) → writeSceneMeta.
    await writeSceneMeta(app.asApp(), app.file(SCENE_PATH) as never, { color: undefined });
    const raw = app.vault.raw(SCENE_PATH) ?? "";
    expect(raw).toContain(PASSAGE);
    expect(raw).toBe(DIVIDER_LED); // nothing to clear: the file is untouched
  });

  it("pfm-divider-led-scene-loses-opening: 'Set scene word targets…' (writeFrontmatterBulk) keeps every opening passage", async () => {
    const other = "Book/Scenes/Beta.md";
    const otherText = "---\n\nA second divider-led opening.\n\n---\n\nRest of beta.\n";
    const app = new FakeApp({ [SCENE_PATH]: DIVIDER_LED, [other]: otherText });
    const res = await writeFrontmatterBulk(
      {
        app: app.asApp(),
        holdRefresh: () => () => {},
        flushEditors: async () => {},
        mark: () => {},
      },
      [app.file(SCENE_PATH), app.file(other)] as never,
      // word-target-bulk.ts:73, verbatim
      (fm) => (wordTargetChanges(fm, 3000, false) ? (cur) => applyWordTarget(cur, 3000, false) : null)
    );
    expect(res.error).toBeUndefined();
    expect(res.changed).toBe(2);
    expect(app.vault.raw(SCENE_PATH)).toContain(PASSAGE);
    expect(app.vault.raw(other)).toContain("A second divider-led opening.");
  });

  it("pfm-divider-led-scene-loses-opening: Inkswell-only path (Status → None, then a later edit) keeps the passage", async () => {
    // A scene whose only key is status and whose body opens with a divider
    // directly under the closing fence (what createSceneFile writes for split
    // prose under a template that has frontmatter).
    const start = `---\nstatus: draft\n---\n---\n\n${PASSAGE}\n\n---\n\nRest.\n`;
    const app = new FakeApp({ [SCENE_PATH]: start });
    const file = app.file(SCENE_PATH) as never;
    expect(parseNote(start).body).toContain(PASSAGE);

    await writeSceneMeta(app.asApp(), file, { status: undefined }); // Inspector: Status → None
    expect(app.vault.raw(SCENE_PATH)).toContain(PASSAGE); // still there (now divider-led, no frontmatter)

    await writeSceneMeta(app.asApp(), file, { pov: "Mara" }); // the next Inspector edit
    const raw = app.vault.raw(SCENE_PATH) ?? "";
    expect(parseNote(raw).data["pov"]).toBe("Mara");
    expect(raw).toContain(PASSAGE);
  });

  it("pfm-divider-led-scene-loses-opening: a clean Write session does not reload the editor without the passage", async () => {
    const app = new FakeApp({ [SCENE_PATH]: DIVIDER_LED });
    let doc: string | null = null;
    const session = await SceneSession.load({
      app: app.asApp(),
      file: app.file(SCENE_PATH) as never,
      getDoc: () => doc,
      onStateChange: () => {},
      onReloaded: (body) => {
        doc = body; // the panel reseeds the editor
      },
      autosaveMs: 60000,
    });
    doc = session.loadedBody;
    expect(doc).toContain(PASSAGE);

    // Scene Inspector beside the clean editor: status set.
    await writeSceneMeta(app.asApp(), app.file(SCENE_PATH) as never, { status: "draft" });
    await session.handleExternalModify(); // write-panel.ts:380-383 routes every modify here

    expect(doc).toContain(PASSAGE);
    session.dispose();
  });
});

describe("split-at-divider-loses-text", () => {
  // splitScene (write-panel.ts:796-829) with the cursor on (or at the end of the
  // line before) the first `---` divider: the moved text, leading blank lines
  // dropped, opens with the divider.
  const MOVED = "---\n\nThe rain had stopped by morning.\n\n---\n\nPara3.\n";

  it("split-at-divider-loses-text: no scene template: the new scene keeps all the moved prose", async () => {
    const app = new FakeApp({});
    const file = await createSceneFile(app.asApp(), SETTINGS, {}, "Book/Scenes/Split.md", "Split", {}, MOVED);
    const raw = app.vault.raw(file.path) ?? "";
    expect(raw).toContain("The rain had stopped by morning.");
    expect(parseNote(raw).body).toBe(MOVED);
  });

  it("split-at-divider-loses-text: shipped starter template (no frontmatter): the new scene keeps all the moved prose", async () => {
    const app = new FakeApp({ "Inkswell/Templates/Scene.md": starterSceneTemplate() });
    const file = await createSceneFile(app.asApp(), SETTINGS, {}, "Book/Scenes/Split.md", "Split", {}, MOVED);
    const raw = app.vault.raw(file.path) ?? "";
    expect(raw).toContain("The rain had stopped by morning.");
    expect(parseNote(raw).body).toBe(MOVED);
  });

  it("split-at-divider-loses-text: with `idea` hidden (no keys written) the moved prose and dividers survive", async () => {
    const app = new FakeApp({});
    const settings = { ...SETTINGS, listOverrides: { "scene.status": { hidden: ["idea"] } } };
    const file = await createSceneFile(
      app.asApp(),
      settings as never,
      {},
      "Book/Scenes/Split.md",
      "Split",
      {},
      MOVED
    );
    const raw = app.vault.raw(file.path) ?? "";
    expect(raw).toContain("The rain had stopped by morning.");
    // An empty properties block in front keeps the passage from ever reading
    // as properties; the body is the moved text, byte for byte.
    expect(raw).toBe("---\n---\n" + MOVED);
    expect(parseNote(raw).body).toBe(MOVED);
  });

  it("split-at-divider-loses-text: a mapping-shaped first section stays prose, not a frontmatter key", async () => {
    const moved = "---\nDawn: the city wakes.\n---\n\nPara3.\n";
    const app = new FakeApp({});
    const file = await createSceneFile(app.asApp(), SETTINGS, {}, "Book/Scenes/Split.md", "Split", {}, moved);
    const raw = app.vault.raw(file.path) ?? "";
    // The writer's sentence must be in the Write-visible, compiled body.
    expect(parseNote(raw).body).toContain("Dawn: the city wakes.");
  });
});
