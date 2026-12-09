/**
 * #83 — "Move to log" on a to-do marker, end to end over the in-memory vault:
 * the marker leaves the scene (frontmatter and line endings untouched), an
 * applied "marker" entry lands in the index's revision log, the editor is
 * flushed before and told after; and when the marker can't be found, nothing
 * changes anywhere (the log entry written first is taken back out).
 */
import { beforeEach, describe, expect, it } from "vitest";
import { FakeApp } from "./fakes/fake-app";
import { capturedNotices } from "./fakes/obsidian";
import { findGaps } from "../src/lib/placeholders";
import { stripFrontmatter } from "../src/lib/frontmatter";
import { toLf } from "../src/lib/line-endings";
import { moveMarkerToLog } from "../src/revisions/move-to-log";
import type { Project } from "../src/projects/types";
import type { RevisionDecision } from "../src/revisions/types";

const INDEX = "Book/Book.md";
const SCENE = "Book/Scenes/One.md";
const FRONT = "---\r\nstatus: draft\r\nsynopsis: The tide turns\r\n---\r\n";
const BODY = "She ran [TODO: check the tides] to the sea.\r\n\r\nThe end.\r\n";

function setup(): { app: FakeApp; project: Project } {
  const app = new FakeApp({
    [INDEX]: "---\nlongform:\n  format: scenes\n  title: Book\n  sceneFolder: Scenes\n  scenes:\n    - One\n---\n",
    [SCENE]: FRONT + BODY,
  });
  const project: Project = {
    vaultPath: INDEX,
    draft: {
      format: "scenes",
      title: "Book",
      titleInFrontmatter: true,
      draftTitle: null,
      workflow: null,
      sceneFolder: "Scenes",
      scenes: [{ title: "One", indent: 0 }],
      ignoredFiles: [],
      sceneTemplate: null,
    },
    scenes: [{ title: "One", indent: 0, path: SCENE }],
    unknownFiles: [],
    inkswell: null,
  };
  return { app, project };
}

/** The marker as the revision log's scan sees it. */
function scan(app: FakeApp) {
  return findGaps(toLf(stripFrontmatter(app.vault.raw(SCENE) ?? "")))[0];
}

function logged(app: FakeApp): RevisionDecision[] {
  const fm = app.metadataCache.getFileCache(app.file(INDEX) as never)?.frontmatter ?? {};
  return ((fm["inkswell"] as { revisions?: RevisionDecision[] } | undefined)?.revisions ?? []);
}

describe("moveMarkerToLog", () => {
  let calls: string[];
  const hooks = () => ({
    flush: async () => void calls.push("flush"),
    changed: (path: string) => void calls.push(`changed:${path}`),
  });

  beforeEach(() => {
    calls = [];
    capturedNotices.length = 0;
  });

  it("takes the marker out of the scene and logs it as applied", async () => {
    const { app, project } = setup();
    const hit = scan(app);
    const ok = await moveMarkerToLog(app.asApp(), project, { title: "One", path: SCENE }, hit, hooks());

    expect(ok).toBe(true);
    // Frontmatter byte-identical, CRLF kept, one space tidied away.
    expect(app.vault.raw(SCENE)).toBe(FRONT + "She ran to the sea.\r\n\r\nThe end.\r\n");
    const log = logged(app);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      text: "TODO: check the tides",
      scene: "One",
      status: "applied",
      type: "marker",
    });
    expect(calls).toEqual(["flush", `changed:${SCENE}`]);
  });

  it("changes nothing when the marker is no longer in the scene", async () => {
    const { app, project } = setup();
    const hit = scan(app);
    // The writer deleted the marker after the log was scanned.
    const edited = FRONT + "She ran to the sea.\r\n";
    await app.vault.modify(app.file(SCENE) as never, edited);

    const ok = await moveMarkerToLog(app.asApp(), project, { title: "One", path: SCENE }, hit, hooks());

    expect(ok).toBe(false);
    expect(app.vault.raw(SCENE)).toBe(edited);
    expect(logged(app)).toEqual([]); // the entry written first was taken back out
    expect(calls).toEqual(["flush"]); // no editor reload for a scene that didn't change
    expect(capturedNotices.at(-1)).toMatch(/isn't where it was/);
  });

  it("keeps the log's other entries", async () => {
    const { app, project } = setup();
    await app.fileManager.processFrontMatter(app.file(INDEX) as never, (fm) => {
      fm["inkswell"] = {
        revisions: [{ id: "d1", text: "Mara knew Coll", scene: null, status: "pending", created: "2026-01-01" }],
      };
    });
    await moveMarkerToLog(app.asApp(), project, { title: "One", path: SCENE }, scan(app), hooks());
    expect(logged(app).map((d) => d.id)[0]).toBe("d1");
    expect(logged(app)).toHaveLength(2);
  });
});
