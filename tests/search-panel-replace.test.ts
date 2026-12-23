/**
 * Find & replace: Replace rewrites exactly what its confirm dialog stated, even
 * when a rescan (scope or Whole word just changed) is still running when the
 * writer clicks Replace (#41, 2026-12 data-safety audit). Runs the real
 * SearchPanel with no DOM: its list/button handles stay null and the fake
 * `Modal.open` is captured instead of shown.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SearchPanel } from "../src/views/search-panel";
import type { Project } from "../src/projects/types";
import { capturedNotices, Modal } from "./fakes/obsidian";
import { FakeApp, flushAsync } from "./fakes/fake-app";

function sceneProject(indexPath: string, title: string, scenePaths: string[]): Project {
  return {
    vaultPath: indexPath,
    draft: {
      format: "scenes",
      title,
      titleInFrontmatter: true,
      draftTitle: null,
      workflow: null,
      sceneFolder: "Scenes",
      scenes: scenePaths.map((_, i) => ({ title: `S${i}`, indent: 0 })),
      ignoredFiles: [],
      sceneTemplate: null,
    },
    scenes: scenePaths.map((p, i) => ({ title: `${title} S${i}`, indent: 0, path: p })),
    unknownFiles: [],
    inkswell: null,
  } as unknown as Project;
}

interface PanelInternals {
  scope: "draft" | "story" | "series" | "vault";
  query: string;
  replacement: string;
  wholeWord: boolean;
  runScan(): Promise<void>;
  promptReplace(): void;
}
interface ConfirmInternals {
  opts: { find: string; matches: number; scenes: number; needsAck: boolean };
  ack: boolean;
  submit(): boolean | void;
}

describe("Replace does what its dialog confirmed (#41)", () => {
  let modals: ConfirmInternals[];

  beforeEach(() => {
    modals = [];
    capturedNotices.length = 0;
    vi.spyOn(Modal.prototype, "open").mockImplementation(function (this: Modal) {
      modals.push(this as unknown as ConfirmInternals);
    });
  });
  afterEach(() => vi.restoreAllMocks());

  function makePanel(
    app: FakeApp,
    projects: Project[],
    activePath: string,
    beforeWrite?: (path: string) => void
  ): PanelInternals {
    const store = { getProjects: () => projects };
    const active = { get: () => activePath };
    const panel = new SearchPanel(app.asApp(), store as never, active as never, {
      onOpenInWrite: () => {},
      beforeReplace: async () => {},
      afterReplace: () => {},
      beforeWrite,
    });
    return panel as unknown as PanelInternals;
  }

  it("switching scope to Whole vault, then Replace, edits only the scenes the dialog confirmed", async () => {
    const a = ["A/Scenes/A1.md", "A/Scenes/A2.md"];
    const b = ["B/Scenes/B1.md", "B/Scenes/B2.md", "B/Scenes/B3.md"];
    const app = new FakeApp({
      "A/A.md": "---\nlongform:\n  format: scenes\n  title: A\n---\n",
      "B/B.md": "---\nlongform:\n  format: scenes\n  title: B\n---\n",
      [a[0]]: "Anna laughed. Anna left.\n",
      [a[1]]: "Anna stayed.\n",
      [b[0]]: "Anna in book B.\n",
      [b[1]]: "Anna again in B.\n",
      [b[2]]: "And Anna once more.\n",
    });
    const projects = [sceneProject("A/A.md", "A", a), sceneProject("B/B.md", "B", b)];
    const panel = makePanel(app, projects, "A/A.md");

    // "This draft": Anna → 3 hits in 2 scenes.
    panel.query = "Anna";
    panel.replacement = "Ines";
    await panel.runScan();

    // Scope → Whole vault: render() kicks off a new scan (search-panel.ts:139)
    // while this.results still holds the draft results and Replace stays enabled.
    panel.scope = "vault";
    const vaultScan = panel.runScan();
    panel.promptReplace(); // the click, before the vault scan lands
    expect(modals).toHaveLength(1);
    const dialog = modals[0];
    expect(dialog.opts.scenes).toBe(2); // what the writer is told
    expect(dialog.opts.matches).toBe(3);

    await vaultScan; // the scan completes while the writer reads the dialog
    dialog.ack = true; // "I understand this edits 2 scenes across the whole vault"
    dialog.submit();
    await flushAsync();

    const changed = [...a, ...b].filter((p) => (app.vault.raw(p) ?? "").includes("Ines"));
    // Correct: only what the dialog confirmed was rewritten.
    expect(changed.length).toBe(dialog.opts.scenes);
    for (const p of b) expect(app.vault.raw(p)).not.toContain("Ines");
  });

  it("turning Whole word off just before Replace does not apply more occurrences than confirmed", async () => {
    const s = ["A/Scenes/A1.md"];
    const app = new FakeApp({
      "A/A.md": "---\nlongform:\n  format: scenes\n  title: A\n---\n",
      [s[0]]: "Ann met Anna and Annabel.\n",
    });
    const panel = makePanel(app, [sceneProject("A/A.md", "A", s)], "A/A.md");
    panel.query = "Ann";
    panel.replacement = "Jo";
    panel.wholeWord = true;
    await panel.runScan(); // 1 whole-word hit

    panel.wholeWord = false; // checkbox onchange → runScan (search-panel.ts:195-197)
    const rescan = panel.runScan();
    panel.promptReplace();
    const dialog = modals[0];
    expect(dialog.opts.matches).toBe(1);
    await rescan;
    dialog.submit();
    await flushAsync();

    const body = app.vault.raw(s[0]) ?? "";
    const applied = (body.match(/Jo/g) ?? []).length;
    expect(applied).toBe(dialog.opts.matches);
  });

  it("announces each scene before rewriting it, so an open Write editor takes the change (#28)", async () => {
    const s = ["A/Scenes/A1.md", "A/Scenes/A2.md"];
    const app = new FakeApp({
      "A/A.md": "---\nlongform:\n  format: scenes\n  title: A\n---\n",
      [s[0]]: "Anna laughed.\n",
      [s[1]]: "Anna stayed.\n",
    });
    const announced: { path: string; body: string }[] = [];
    const panel = makePanel(app, [sceneProject("A/A.md", "A", s)], "A/A.md", (path) =>
      announced.push({ path, body: app.vault.raw(path) ?? "" })
    );
    panel.query = "Anna";
    panel.replacement = "Ines";
    await panel.runScan();
    panel.promptReplace();
    modals[0].submit();
    await flushAsync();

    // Each scene is announced once, before its rewrite lands.
    expect(announced.map((a) => a.path).sort()).toEqual([...s].sort());
    for (const a of announced) expect(a.body).toContain("Anna");
  });
});
