/**
 * Create throughput for an import of 412 and 1,500 scene notes in the FakeApp
 * vault, with a live ProjectStore whose refreshes the run holds (plan §9:
 * real `vault.create` speed is unmeasured; this is the in-memory baseline,
 * the live pass measures desktop and phone). Bounds are generous so CI
 * doesn't flake; the numbers go to the log.
 *
 * The unheld contrast takes about a minute (the store re-scans after every
 * create): run it with IMPORT_SCALE_UNHELD=1. Measured 2026-12-23 on the dev
 * PC: 412 scenes held 330 ms / unheld 6.6 s; 1,500 held 440 ms / unheld 58 s.
 */
import { describe, expect, it } from "vitest";
import { runImport } from "../src/import/import-io";
import { ProjectStore } from "../src/projects/project-store";
import { FakeApp, flushAsync } from "./fakes/fake-app";
import { ChapterSpec, buildPlan } from "./fakes/import-plan";

const PROSE = Array.from({ length: 220 }, (_, i) => `word${i}`).join(" ");

function spec(scenes: number): { chapters: ChapterSpec[] } {
  const chapters: ChapterSpec[] = [];
  for (let i = 0; i < scenes; i++) {
    const c = Math.floor(i / 5);
    if (!chapters[c]) chapters[c] = { title: `Chapter ${c + 1}`, scenes: [] };
    chapters[c].scenes.push({ title: `Chapter ${c + 1} – ${(i % 5) + 1}`, text: PROSE });
  }
  return { chapters };
}

async function measure(scenes: number, held: boolean): Promise<{ ms: number; perFile: number }> {
  const app = new FakeApp({ "Writing/Other.md": "other\n" });
  const store = new ProjectStore(app.asApp());
  store.load();
  await flushAsync();
  const { plan, read, render, renderNotes } = buildPlan(spec(scenes));
  const t0 = performance.now();
  const result = await runImport(
    {
      app: app.asApp(),
      settings: { baseFolder: "Writing", codexFolder: "Codex", coLocateCodex: false },
      holdRefresh: held ? () => store.holdRefresh() : () => () => {},
      journal: { read: () => null, write: () => {} },
      yieldToUi: () => new Promise((r) => setTimeout(r, 0)),
    },
    {
      plan,
      read,
      source: "Big.docx",
      book: { title: "Big Book", baseFolder: "Writing", sceneFolder: "Scenes" },
      renderScene: render,
      renderNotes,
    }
  );
  await flushAsync();
  const ms = performance.now() - t0;
  expect(result.kind).toBe("created");
  expect(store.getProject("Writing/Big Book/Big Book.md")?.scenes).toHaveLength(scenes);
  store.unload();
  return { ms, perFile: ms / (scenes + 2) };
}

describe("import create throughput (FakeApp)", () => {
  it.each([412, 1500])("%i scene notes, store held", async (scenes) => {
    const held = await measure(scenes, true);
    let line = `[import-scale] ${scenes} scenes: held ${held.ms.toFixed(0)} ms (${held.perFile.toFixed(2)} ms/file)`;
    if (process.env.IMPORT_SCALE_UNHELD) {
      const unheld = await measure(scenes, false);
      line += `, unheld ${unheld.ms.toFixed(0)} ms (${unheld.perFile.toFixed(2)} ms/file)`;
    }
    console.log(line);
    expect(held.ms).toBeLessThan(20000);
  }, 120000);
});
