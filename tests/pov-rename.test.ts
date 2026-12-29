// @vitest-environment happy-dom
/**
 * Renaming a Codex entry and the scenes that name it as POV (#110): who is
 * found, what is written, and when the writer is asked.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { povNeedsRename, scenesWithOldPov } from "../src/codex/pov-rename";
import { getCodexEntities } from "../src/codex/codex-store";
import { ProjectStore } from "../src/projects/project-store";
import { FakeApp } from "./fakes/fake-app";
import { installObsidianDom } from "./fakes/obsidian-dom";
import { TFile } from "./fakes/obsidian";

interface Shown {
  text: string;
  button: HTMLButtonElement | null;
  hidden: boolean;
}
const shown = vi.hoisted(() => [] as Shown[]);
vi.mock("obsidian", async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>();
  return {
    ...real,
    Notice: class {
      private entry: Shown;
      constructor(message: string | DocumentFragment) {
        this.entry =
          typeof message === "string"
            ? { text: message, button: null, hidden: false }
            : { text: message.querySelector("div")?.textContent ?? "", button: message.querySelector("button"), hidden: false };
        shown.push(this.entry);
      }
      setMessage(text: string): void {
        this.entry.text = text;
      }
      hide(): void {
        this.entry.hidden = true;
      }
    },
  };
});
const { PovRenameOffers } = await import("../src/codex/pov-rename-offer");

beforeAll(() => {
  installObsidianDom();
  (globalThis as unknown as Record<string, unknown>)["createFragment"] = (cb: (f: DocumentFragment) => void) => {
    const frag = document.createDocumentFragment();
    const make = (tag: string, o: { text?: string } = {}) => {
      const el = frag.appendChild(document.createElement(tag));
      el.textContent = o.text ?? "";
      return el;
    };
    Object.assign(frag, { createDiv: (o: { text?: string }) => make("div", o), createEl: make });
    cb(frag);
    return frag;
  };
});

describe("povNeedsRename", () => {
  it("matches the whole old name, ignoring case and spaces around it", () => {
    for (const raw of ["Anna", "anna", " Anna "]) expect(povNeedsRename(raw, ["Anna"], "Beth")).toBe(true);
    for (const raw of ["Anna Smith", "Joanna", "Beth", "Omniscient", "", null, undefined, ["Anna"]]) {
      expect(povNeedsRename(raw, ["Anna"], "Beth")).toBe(false);
    }
  });

  it("leaves links to Obsidian", () => {
    expect(povNeedsRename("[[Anna]]", ["Anna"], "Beth")).toBe(false);
  });

  it("fixes capitals only where they differ", () => {
    expect(povNeedsRename("anna", ["anna"], "Anna")).toBe(true);
    expect(povNeedsRename("Anna", ["anna"], "Anna")).toBe(false);
  });

  it("knows a name YAML reads as a number", () => {
    expect(povNeedsRename(7, ["7"], "Seven")).toBe(true);
  });
});

const index = (title: string, scenes: string[], extra = "") =>
  `---\nlongform:\n  format: scenes\n  title: ${title}\n  sceneFolder: Scenes\n  scenes:\n` +
  scenes.map((s) => `    - ${s}\n`).join("") +
  `  ignoredFiles: []\n${extra}---\n`;
const scene = (pov: string, extra = "") => `---\npov: ${pov}\n${extra}---\nAnna walked in.\n`;

const ANNA = "Codex/Anna.md";
const seed = (): Record<string, string> => ({
  [ANNA]: "---\ncodex: character\naliases:\n  - Annie\n---\n",
  "A/A.md": index("Book A", ["A1", "A2", "A3", "A4", "A5"]),
  "A/Scenes/A1.md": scene("Anna", "status: draft\n"),
  "A/Scenes/A2.md": scene("Omniscient"),
  "A/Scenes/A3.md": scene("anna", "inactive: true\n"),
  "A/Scenes/A4.md": scene("Annie"),
  "A/Scenes/A5.md": scene('"[[Anna]]"'),
  // A second draft of the same story.
  "A2/A2.md": index("Book A", ["D1"], "").replace("sceneFolder", "draftTitle: Second\n  sceneFolder"),
  "A2/Scenes/D1.md": scene("Anna"),
  "B/B.md": index("Book B", ["B1"]),
  "B/Scenes/B1.md": scene("Anna"),
});

let app: FakeApp;
let store: ProjectStore;

function start(notes: Record<string, string>): void {
  app = new FakeApp(notes);
  store = new ProjectStore(app.asApp());
  store.load();
}
const entity = (path: string) => getCodexEntities(app.asApp()).find((e) => e.path === path)!;
const found = async (path: string, names: string[]) => {
  await new Promise((resolve) => setTimeout(resolve, 0)); // the store refreshes a moment after an event
  return scenesWithOldPov(app.asApp(), store.getProjects(), entity(path), names)
    .map((f) => f.path)
    .sort();
};
const rename = (from: string, to: string) => app.vault.rename(app.file(from) as unknown as TFile, to);
const povOf = (path: string) => app.vault.raw(path)?.match(/^pov: (.*)$/m)?.[1];

describe("scenesWithOldPov", () => {
  it("finds every draft of every book that sees the entry, archived scenes too, but no alias or link", async () => {
    start(seed());
    await rename(ANNA, "Codex/Beth.md");
    expect(await found("Codex/Beth.md", ["Anna"])).toEqual([
      "A/Scenes/A1.md",
      "A/Scenes/A3.md",
      "A2/Scenes/D1.md",
      "B/Scenes/B1.md",
    ]);
  });

  it("stays inside the entry's own books", async () => {
    start({ ...seed(), [ANNA]: '---\ncodex: character\ncodex-project: "[[B]]"\n---\n' });
    await rename(ANNA, "Codex/Beth.md");
    expect(await found("Codex/Beth.md", ["Anna"])).toEqual(["B/Scenes/B1.md"]);
  });

  it("skips a book where another entry has the old name", async () => {
    start({ ...seed(), "B/Codex/Anna.md": '---\ncodex: character\ncodex-project: "[[B]]"\n---\n' });
    await rename(ANNA, "Codex/Beth.md");
    expect(await found("Codex/Beth.md", ["Anna"])).toEqual(["A/Scenes/A1.md", "A/Scenes/A3.md", "A2/Scenes/D1.md"]);
  });
});

describe("PovRenameOffers", () => {
  let offers: InstanceType<typeof PovRenameOffers>;
  let marks: string[];

  beforeEach(() => {
    vi.useFakeTimers();
    shown.length = 0;
    marks = [];
    start(seed());
    offers = new PovRenameOffers({
      app: app.asApp(),
      store,
      flushEditorsFor: async () => {},
      selfWrites: { mark: (p: string) => marks.push(p) },
    } as never);
    app.vault.on("rename", ((file: TFile, old: string) => offers.noteRenamed(file as never, old)) as never);
  });
  afterEach(() => {
    offers.dispose();
    vi.useRealTimers();
  });
  const settle = () => vi.advanceTimersByTimeAsync(2000);
  const press = async (n: Shown) => {
    n.button?.click();
    await vi.advanceTimersByTimeAsync(5000);
  };

  it("asks once, and changes nothing until the writer agrees", async () => {
    const before = app.vault.raw("A/Scenes/A1.md");
    await rename(ANNA, "Codex/Beth.md");
    await settle();
    expect(shown).toHaveLength(1);
    expect(shown[0].text).toBe("“Anna” is now “Beth”, but 4 scenes still have the old name as their POV.");
    expect(app.vault.raw("A/Scenes/A1.md")).toBe(before);
  });

  it("updates the POV and nothing else in those scenes", async () => {
    const before = app.vault.raw("A/Scenes/A1.md") ?? "";
    await rename(ANNA, "Codex/Beth.md");
    await settle();
    await press(shown[0]);
    expect(app.vault.raw("A/Scenes/A1.md")).toBe(before.replace("pov: Anna", "pov: Beth"));
    expect(["A/Scenes/A3.md", "A2/Scenes/D1.md", "B/Scenes/B1.md"].map(povOf)).toEqual(["Beth", "Beth", "Beth"]);
    expect(["A/Scenes/A2.md", "A/Scenes/A4.md"].map(povOf)).toEqual(["Omniscient", "Annie"]);
    expect(marks).toHaveLength(4);
    expect(shown[0].hidden).toBe(true);
    expect(shown[1].text).toBe("POV changed to “Beth” in 4 scenes.");
  });

  it("follows a second rename: one offer, for the first name and the last", async () => {
    await rename(ANNA, "Codex/Bteh.md");
    await settle();
    await rename("Codex/Bteh.md", "Codex/Beth.md");
    await settle();
    expect(shown[0].hidden).toBe(true);
    expect(shown[1].text).toContain("“Anna” is now “Beth”, but 4 scenes");
    await press(shown[1]);
    expect(povOf("A/Scenes/A1.md")).toBe("Beth");
  });

  it("renaming back and forth finds scenes missed by an earlier rename", async () => {
    offers.dispose();
    await rename(ANNA, "Codex/Beth.md"); // before this version: nobody asked
    offers.dispose();
    await rename("Codex/Beth.md", ANNA);
    await settle();
    expect(shown).toHaveLength(0);
    await rename(ANNA, "Codex/Beth.md");
    await settle();
    expect(shown).toHaveLength(1);
    await press(shown[0]);
    expect(povOf("A/Scenes/A1.md")).toBe("Beth");
  });

  it("doesn't touch a scene whose POV changed while the notice was up", async () => {
    await rename(ANNA, "Codex/Beth.md");
    await settle();
    await app.vault.modify(app.file("A/Scenes/A1.md") as never, scene("Cy"));
    await press(shown[0]);
    expect(povOf("A/Scenes/A1.md")).toBe("Cy");
    expect(povOf("B/Scenes/B1.md")).toBe("Beth");
  });

  it("says nothing for a move, for a note that isn't in the Codex, or when no scene has the name", async () => {
    await rename(ANNA, "Elsewhere/Anna.md");
    await settle();
    expect(shown).toHaveLength(0); // a move, though A3 spells it "anna"
    await rename("A/Scenes/A2.md", "A/Scenes/A2 new.md");
    await rename("Elsewhere/Anna.md", "Elsewhere/anna.md"); // only A1, D1, B1 differ in capitals
    await settle();
    expect(shown.map((s) => s.text)).toEqual(["“Anna” is now “anna”, but 3 scenes still have the old name as their POV."]);
    shown.length = 0;
    await app.vault.create("Codex/Zed.md", "---\ncodex: character\n---\n");
    await rename("Codex/Zed.md", "Codex/Zod.md");
    await settle();
    expect(shown).toHaveLength(0);
  });

  it("does nothing when the entry was deleted before the button was pressed", async () => {
    await rename(ANNA, "Codex/Beth.md");
    await settle();
    await app.vault.delete(app.file("Codex/Beth.md") as never);
    await press(shown[0]);
    expect(povOf("A/Scenes/A1.md")).toBe("Anna");
    expect(shown).toHaveLength(1);
  });
});
