// @vitest-environment happy-dom
/**
 * The Codex and its companion list entries in the same order (#101): pinned in
 * the book, then by `codex-order`, then A–Z. Before 1.34 the companion ignored
 * pins. Both real renderers draw under happy-dom over the in-memory FakeApp.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { TFile } from "obsidian";
import type InkswellPlugin from "../main";
import { CodexPanel } from "../src/codex/codex-panel";
import { CodexOrderModal } from "../src/codex/order-modal";
import type { CodexEntity } from "../src/codex/types";
import { CodexReference } from "../src/companions/codex-reference";
import { ActiveProject } from "../src/projects/active-project";
import { ProjectStore } from "../src/projects/project-store";
import type { Project } from "../src/projects/types";
import { SelfWriteRegistry } from "../src/lib/self-write";
import { FakeApp, flushAsync } from "./fakes/fake-app";
import { capturedNotices } from "./fakes/obsidian";
import { installObsidianDom } from "./fakes/obsidian-dom";

beforeAll(installObsidianDom);

const index = (title: string) =>
  `---\nlongform:\n  format: scenes\n  title: ${title}\n  sceneFolder: Scenes\n  scenes:\n    - ${title} one\n---\n`;
const entry = (category: string, extra = "") => `---\ncodex: ${category}\n${extra}---\n`;
const pinnedIn = (book: string) => `codex-pinned:\n  - "[[${book}]]"\n`;

let app: FakeApp;
let plugin: InkswellPlugin;
let store: ProjectStore;

beforeEach(async () => {
  app = new FakeApp({
    "First/First.md": index("First"),
    "First/Scenes/First one.md": "Rain.\n",
    "Second/Second.md": index("Second"),
    "Second/Scenes/Second one.md": "Snow.\n",
    "Codex/Ada.md": entry("character"),
    "Codex/Bea.md": entry("character", "codex-order: 2\n"),
    "Codex/Cal.md": entry("character", pinnedIn("Second")),
    "Codex/Dov.md": entry("character", `codex-order: 3\n${pinnedIn("First")}`),
    "Codex/Eli.md": entry("character", "codex-order: 2\n"),
    "Codex/Zoe.md": entry("character", 'codex-order: "1"\n'),
    // A type nobody defined: the Uncategorized group.
    "Codex/Ash.md": entry("dragon"),
    "Codex/Wyrm.md": entry("dragon", "codex-order: 1\n"),
    "Codex/Yth.md": entry("dragon", pinnedIn("Second")),
  });
  store = new ProjectStore(app.asApp());
  store.load();
  await flushAsync();
  plugin = {
    app: app.asApp(),
    store,
    activeProject: new ActiveProject("First/First.md"),
    selfWrites: new SelfWriteRegistry(),
    settings: { customCategories: [], categoryOverrides: {}, baseFolder: "Writing" },
  } as unknown as InkswellPlugin;
});

interface Shown {
  names: string[];
  /** The entries drawn with the rule that closes the pinned run. */
  ruled: string[];
}

const read = (root: HTMLElement, row: string, name: string): Shown => {
  const rows = Array.from(root.querySelectorAll<HTMLElement>(row));
  const label = (r: HTMLElement) => r.querySelector(name)?.textContent ?? "";
  return { names: rows.map(label), ruled: rows.filter((r) => r.classList.contains("is-last-pinned")).map(label) };
};

function codex(active: string | null, search = ""): Shown {
  plugin.activeProject.set(active);
  const panel = new CodexPanel(app.asApp(), plugin);
  (panel as unknown as { search: string }).search = search;
  const host = document.createElement("div");
  panel.render(host);
  return read(host.querySelector<HTMLElement>(".inkswell-codex__list") ?? host, ".inkswell-codex__row", ".inkswell-codex__name");
}

function companion(book: string, scene: string | null, search = ""): Shown {
  const ref = new CodexReference({
    app: app.asApp(),
    plugin,
    requestRender: () => {},
    openScene: () => {},
  });
  (ref as unknown as { search: string }).search = search;
  const host = document.createElement("div");
  ref.render(host, store.getProject(book) as Project, scene ? (app.file(scene) as unknown as TFile) : null);
  const groups = search ? host : Array.from(host.querySelectorAll("details")).pop();
  return read(groups as HTMLElement, ".inkswell-companion__row", ".inkswell-companion__rowname");
}

const FIRST: Shown = {
  names: ["Dov", "Zoe", "Bea", "Eli", "Ada", "Cal", "Wyrm", "Ash", "Yth"],
  ruled: ["Dov"],
};
const SECOND: Shown = {
  names: ["Cal", "Zoe", "Bea", "Eli", "Dov", "Ada", "Yth", "Wyrm", "Ash"],
  ruled: ["Cal", "Yth"],
};

describe("the Codex list", () => {
  it("lists pinned entries, then numbered ones, then the rest", () => {
    expect(codex("First/First.md")).toEqual(FIRST);
    expect(codex("Second/Second.md")).toEqual(SECOND);
  });

  it("follows the numbers with no book open", () => {
    expect(codex(null)).toEqual({
      names: ["Zoe", "Bea", "Eli", "Dov", "Ada", "Cal", "Wyrm", "Ash", "Yth"],
      ruled: [],
    });
  });
});

describe("the Codex companion", () => {
  it("matches the Codex for the same book", () => {
    expect(companion("First/First.md", "First/Scenes/First one.md")).toEqual(FIRST);
    expect(companion("First/First.md", null)).toEqual(FIRST);
  });

  it("reads pins against the scene's book, not the active one", () => {
    plugin.activeProject.set("First/First.md");
    expect(companion("Second/Second.md", "Second/Scenes/Second one.md")).toEqual(SECOND);
  });

  it("orders search results the same way", () => {
    plugin.activeProject.set("First/First.md");
    const hits = companion("Second/Second.md", "Second/Scenes/Second one.md", "a");
    expect(hits).toEqual({ names: ["Cal", "Bea", "Ada", "Ash"], ruled: ["Cal"] });
    expect(codex("Second/Second.md", "a")).toEqual(hits);
  });
});

describe("Set order… (the dialog's box)", () => {
  function submit(current: number | undefined, value: string, badInput = false) {
    const save = vi.fn(async (_order: number | null) => true);
    const modal = new CodexOrderModal(app.asApp(), { name: "Mira", order: current } as CodexEntity, save);
    const inner = modal as unknown as { input: unknown; submit(): boolean | Promise<boolean> };
    inner.input = { value, validity: { badInput } };
    capturedNotices.length = 0;
    return { result: inner.submit(), saved: save.mock.calls.map((c) => c[0]) };
  }

  it("saves the number, and an emptied box clears it", () => {
    expect(submit(undefined, "1").saved).toEqual([1]);
    expect(submit(1, "0").saved).toEqual([0]);
    expect(submit(1, "-1.5").saved).toEqual([-1.5]);
    expect(submit(1, "").saved).toEqual([null]);
  });

  it("closes without writing when nothing changed", () => {
    expect(submit(2, "2")).toEqual({ result: true, saved: [] });
    expect(submit(undefined, "")).toEqual({ result: true, saved: [] });
  });

  it("stays open on a half-typed number instead of clearing it", () => {
    expect(submit(2, "", true)).toEqual({ result: false, saved: [] });
    expect(capturedNotices).toHaveLength(1);
  });
});
