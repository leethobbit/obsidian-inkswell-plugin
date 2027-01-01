// @vitest-environment happy-dom
/**
 * Track → Drafts compares every draft with the book's FIRST draft (#115). The
 * table is the panel's own; the vault is the in-memory one.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { ProjectStore } from "../src/projects/project-store";
import { Project } from "../src/projects/types";
import { StatsPanel } from "../src/stats/stats-view";
import { FakeApp, flushAsync } from "./fakes/fake-app";
import { installObsidianDom } from "./fakes/obsidian-dom";

beforeAll(() => installObsidianDom());

const index = (draftTitle: string, folder: string, created?: string) =>
  `---\nlongform:\n  format: scenes\n  title: Story\n  draftTitle: ${draftTitle}\n  sceneFolder: ${folder}\n  scenes:\n    - One\n` +
  `${created ? `inkswell:\n  draftCreated: ${created}\n` : ""}---\n`;
const words = (n: number) => `${Array.from({ length: n }, () => "word").join(" ")}\n`;

/** The table as text: label, words, Δ, scenes, age (the status bar left out). */
async function table(files: Record<string, string>, active: string): Promise<string[]> {
  const app = new FakeApp(files);
  const store = new ProjectStore(app.asApp());
  store.load();
  await flushAsync();
  const plugin = { activeProject: { get: () => active }, settings: { listOverrides: {} } };
  const stats = {
    projectWords: async (p: Project) =>
      p.scenes.reduce((n, s) => n + (app.vault.raw(s.path!) ?? "").split(/\s+/).filter(Boolean).length, 0),
  };
  const panel = new StatsPanel(app.asApp(), plugin as never, {} as never, store, stats as never);
  const host = document.createElement("div");
  (panel as unknown as { renderDrafts(c: HTMLElement): void }).renderDrafts(host);
  await flushAsync();
  return [...host.querySelectorAll(".inkswell-draft-row:not(.inkswell-draft-row--head)")].map((row) =>
    [...row.children].filter((c) => !c.classList.contains("inkswell-draft__mix")).map((c) => c.textContent).join(" | ")
  );
}

describe("Track → Drafts (#115)", () => {
  const daysAgo = (days: number, ms = 0) => new Date(Date.now() - days * 86_400_000 + ms).toISOString();
  const DEV = "S/Drafts/Dev Edits/Story — Dev Edits.md";
  const LINE = "S/Drafts/Line Edits/Story — Line Edits.md";
  // Stamped the way 1.4.0 to 1.36.0 did: Draft 1 a few seconds after its copy.
  const books = (first: string) => ({
    [`${first}/Story.md`]: index("Draft 1", "Draft 1", daysAgo(40, 9000)),
    [`${first}/Draft 1/One.md`]: words(100),
    [DEV]: index("Dev Edits", "Scenes", daysAgo(40)),
    "S/Drafts/Dev Edits/Scenes/One.md": words(130),
    [LINE]: index("Line Edits", "Scenes", daysAgo(5)),
    "S/Drafts/Line Edits/Scenes/One.md": words(90),
  });
  const EXPECTED = ["Draft 1 | 100 | — | 1 | —", "Dev Edits | 130 | +30 | 1 | 1 mo", "Line Edits | 90 | −10 | 1 | 5 days"];

  it("the first draft is the one the others are measured against", async () => {
    expect(await table(books("S"), LINE)).toEqual(EXPECTED);
  });

  it("also after it was moved in with the other drafts", async () => {
    expect(await table(books("S/Drafts/Draft 1"), DEV)).toEqual(EXPECTED);
  });
});
