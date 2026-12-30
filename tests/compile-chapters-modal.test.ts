// @vitest-environment happy-dom
/** The "Compile some chapters" dialog: what it hands to the compile, and what it refuses. */
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { CompileExcerpt } from "../src/compile/excerpt";
import { CompileChaptersModal } from "../src/views/compile-chapters-modal";
import { capturedNotices } from "./fakes/obsidian";
import { installObsidianDom } from "./fakes/obsidian-dom";

beforeAll(installObsidianDom);
beforeEach(() => void (capturedNotices.length = 0));

const CHAPTERS = [
  { label: "One", paths: ["1a.md", "1b.md"] },
  { label: "Two", paths: ["2.md"] },
  { label: "Three", paths: ["3.md"] },
];
const WORDS: Record<string, number> = { "1a.md": 1000, "1b.md": 500, "2.md": 2000, "3.md": 10 };

async function open(wordsOf: ((path: string) => Promise<number>) | null = async (p) => WORDS[p]) {
  const runs: CompileExcerpt[] = [];
  const modal = new CompileChaptersModal(
    {} as never,
    { title: "Book", chapters: CHAPTERS, fullName: "manuscript", wordsOf },
    (e) => runs.push(e)
  );
  modal.onOpen();
  for (let i = 0; i < 20; i++) await Promise.resolve();
  const el = modal.contentEl;
  const boxes = [...el.querySelectorAll<HTMLInputElement>("input[type=checkbox]")];
  const name = el.querySelector<HTMLInputElement>("input[type=text]") as HTMLInputElement;
  const total = () => el.querySelector(".inkswell-compile-chapters__total")?.textContent;
  const tick = (i: number, on = true) => {
    boxes[i].checked = on;
    boxes[i].onchange?.(new Event("change"));
  };
  const type = (text: string) => {
    name.value = text;
    name.oninput?.(new Event("input") as InputEvent);
  };
  const submit = () => (modal as unknown as { submit(): boolean }).submit();
  return { runs, el, name, total, tick, type, submit };
}

describe("CompileChaptersModal", () => {
  it("starts with nothing ticked and refuses to run that way", async () => {
    const m = await open();
    expect(m.name.value).toBe("");
    expect(m.submit()).toBe(false);
    expect(m.runs).toEqual([]);
    expect(capturedNotices).toEqual(["Tick at least one chapter."]);
  });

  it("adds up the words of what's ticked", async () => {
    const m = await open();
    expect([...m.el.querySelectorAll(".inkswell-compile-chapters__words")].map((e) => e.textContent)).toEqual([
      "1,500",
      "2,000",
      "10",
    ]);
    m.tick(0);
    m.tick(1);
    expect(m.total()).toBe("Ticked: 2 · 3,500 words");
    m.tick(0, false);
    expect(m.total()).toBe("Ticked: 1 · 2,000 words");
  });

  it("shows no word counts when they're turned off", async () => {
    const m = await open(null);
    m.tick(0);
    expect(m.total()).toBe("Ticked: 1");
  });

  it("hands over every scene of the ticked chapters and the suggested name", async () => {
    const m = await open();
    m.tick(1);
    m.tick(0);
    expect(m.submit()).toBe(true);
    expect(m.runs).toEqual([{ paths: new Set(["2.md", "1a.md", "1b.md"]), basename: "manuscript - One to Two" }]);
  });

  it("keeps a typed name when more chapters are ticked, and suggests again once it's cleared", async () => {
    const m = await open();
    m.tick(0);
    m.type("For Sam");
    m.tick(1);
    expect(m.name.value).toBe("For Sam");
    m.type("");
    m.tick(2);
    expect(m.name.value).toBe("manuscript - One to Three");
  });

  it("refuses the full manuscript's name and an empty one", async () => {
    const m = await open();
    m.tick(0);
    for (const bad of ["Manuscript", " ", ".."]) {
      m.type(bad);
      expect(m.submit()).toBe(false);
    }
    expect(m.runs).toEqual([]);
  });
});
