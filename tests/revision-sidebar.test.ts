// @vitest-environment happy-dom
/**
 * The Revision log (Write's side panel and the sidebar companion) follows a
 * scene switch or a save in place: drawing a long book's list again from
 * nothing cost ~100 ms per switch on a 1,500-chapter serial. The real
 * RevisionSidebar renders under happy-dom over the in-memory FakeApp; each
 * refresh goes the way the hosts do it (update in place, else render).
 */
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { TFile } from "obsidian";
import { ProjectStore } from "../src/projects/project-store";
import { ActiveProject } from "../src/projects/active-project";
import { RevisionSidebar } from "../src/revisions/revision-sidebar";
import { parseNote } from "../src/lib/frontmatter";
import type { RevisionDecision } from "../src/revisions/types";
import { FakeApp, flushAsync } from "./fakes/fake-app";
import { installObsidianDom } from "./fakes/obsidian-dom";

beforeAll(installObsidianDom);

const INDEX = "Book/Book.md";
const S = (name: string) => `Book/Scenes/${name}.md`;
const index = (scenes: string[]) =>
  "---\nlongform:\n  format: scenes\n  title: Book\n  sceneFolder: Scenes\n  scenes:\n" +
  scenes.map((s) => `    - ${s}\n`).join("") +
  "inkswell:\n  revisions:\n" +
  "    - id: d1\n      text: Fix the tide\n      scene: Three\n      status: pending\n      created: 2026-01-01\n" +
  "    - id: d2\n      text: Mara is left-handed\n      scene: null\n      status: pending\n      created: 2026-01-01\n" +
  "---\n";

let app: FakeApp;
let panel: RevisionSidebar;
let host: HTMLElement;

const file = (name: string) => app.file(S(name)) as unknown as TFile;

/** What the hosts do on a scene switch or a store refresh. */
function refresh(f: TFile | null): void {
  const p = panel as unknown as { update?: (h: HTMLElement, f: TFile | null) => boolean };
  if (!p.update?.(host, f)) panel.render(host, f);
}

/** The groups' headings, in list order. */
function headings(root: HTMLElement = host): string[] {
  return Array.from(root.querySelectorAll(".inkswell-revsidebar__list > details > summary > span:first-child")).map(
    (s) => s.textContent ?? ""
  );
}

function group(title: string): HTMLDetailsElement {
  const box = Array.from(host.querySelectorAll<HTMLDetailsElement>(".inkswell-revsidebar__list > details")).find(
    (d) => {
      const h = d.querySelector("summary > span")?.textContent ?? "";
      return h === title || h === `${title} — this scene`;
    }
  );
  if (!box) throw new Error(`no group ${title}`);
  return box;
}

const rows = (box: HTMLElement) => box.querySelectorAll(".inkswell-todos__row, .inkswell-revision__row").length;

function open(box: HTMLDetailsElement): void {
  box.querySelector("summary")?.click();
  box.open = true;
}

function logged(): RevisionDecision[] {
  const ink = parseNote(app.vault.raw(INDEX) ?? "").data["inkswell"] as { revisions?: RevisionDecision[] };
  return ink.revisions ?? [];
}

beforeEach(async () => {
  app = new FakeApp({
    [INDEX]: index(["One", "Two", "Three", "Four"]),
    [S("One")]: "One [TODO: a].\n",
    [S("Two")]: "Two.\n",
    [S("Three")]: "Three [NOTE: b].\n",
    [S("Four")]: "Four [TODO: c] and [TODO: d].\n",
  });
  const store = new ProjectStore(app.asApp());
  store.load();
  await flushAsync();
  const editor = { flush: async () => {}, changed: () => {}, beforeWrite: () => {} };
  panel = new RevisionSidebar(app.asApp(), store, new ActiveProject(INDEX), () => {}, undefined, editor);
  host = document.createElement("div");
  document.body.replaceChildren(host);
  panel.render(host, file("One"));
  await flushAsync();
});

describe("Revision log: in-place updates", () => {
  it("draws the current scene first, then the whole-project group, then the rest in book order", () => {
    expect(headings()).toEqual(["One — this scene", "Whole project", "Three", "Four"]);
  });

  it("a scene switch moves 'this scene' and keeps every other group's element", async () => {
    const whole = group("Whole project");
    const three = group("Three");
    const one = group("One");
    refresh(file("Four"));
    await flushAsync();

    expect(headings()).toEqual(["Four — this scene", "Whole project", "One", "Three"]);
    expect(group("Whole project")).toBe(whole);
    expect(group("Three")).toBe(three);
    // The old "this scene" is drawn again, collapsed, in its place in the book.
    expect(group("One")).not.toBe(one);
    expect(group("One").open).toBe(false);
    expect(group("Four").open).toBe(true);

    // The same list a fresh draw gives.
    const fresh = document.createElement("div");
    panel.render(fresh, file("Four"));
    await flushAsync();
    expect(headings(fresh)).toEqual(headings());
  });

  it("a save that changes no marker keeps every element", async () => {
    const before = Array.from(host.querySelectorAll(".inkswell-revsidebar__list > details"));
    await app.vault.modify(app.file(S("One")), "One [TODO: a], longer now.\n");
    await flushAsync();
    refresh(file("One"));
    await flushAsync();
    const after = Array.from(host.querySelectorAll(".inkswell-revsidebar__list > details"));
    expect(after.slice(1)).toEqual(before.slice(1));
    expect(after.slice(1).every((el, i) => el === before[i + 1])).toBe(true);
  });

  it("a marker added or removed in a save shows at once; the rest stay put", async () => {
    const three = group("Three");
    await app.vault.modify(app.file(S("One")), "One [TODO: a] and [RESEARCH: e].\n");
    await app.vault.modify(app.file(S("Two")), "Two [TODO: f].\n");
    await app.vault.modify(app.file(S("Four")), "Four, all done.\n");
    await flushAsync();
    refresh(file("One"));
    await flushAsync();

    expect(headings()).toEqual(["One — this scene", "Whole project", "Two", "Three"]);
    expect(rows(group("One"))).toBe(2);
    expect(group("Three")).toBe(three);
  });

  it("a group the writer opened stays open, with its rows, across a save", async () => {
    const three = group("Three");
    open(three);
    expect(rows(three)).toBe(2); // the decision and the marker
    await app.vault.modify(app.file(S("Four")), "Four [TODO: c].\n");
    await flushAsync();
    refresh(file("One"));
    await flushAsync();
    expect(group("Three")).toBe(three);
    expect(three.open).toBe(true);
    expect(rows(three)).toBe(2);
  });

  it("a collapsed group's rows are drawn when it's first opened", () => {
    expect(rows(group("One"))).toBe(1);
    expect(rows(group("Whole project"))).toBe(1);
    const four = group("Four");
    expect(rows(four)).toBe(0);
    open(four);
    expect(rows(four)).toBe(2);
    open(four); // drawn once
    expect(rows(four)).toBe(2);
  });

  it("after an edit moves a marker, its row moves that marker (not the old offset)", async () => {
    await app.vault.modify(app.file(S("Four")), "Four, a new opening line.\nFour [TODO: c] and [TODO: d].\n");
    await flushAsync();
    refresh(file("One"));
    await flushAsync();
    const four = group("Four");
    open(four);
    four.querySelector<HTMLButtonElement>(".inkswell-todos__move")?.click();
    await flushAsync();
    expect(app.vault.raw(S("Four"))).toBe("Four, a new opening line.\nFour and [TODO: d].\n");
    expect(logged().map((d) => [d.text, d.status])).toContainEqual(["TODO: c", "applied"]);
  });

  it("another scene list (a scene added to the book) draws the list afresh", async () => {
    const p = panel as unknown as { update?: (h: HTMLElement, f: TFile | null) => boolean };
    expect(p.update?.(host, file("One"))).toBe(true);
    await app.vault.modify(app.file(INDEX), index(["One", "Two", "Three", "Four", "Five"]));
    await flushAsync();
    expect(p.update?.(host, file("One"))).toBe(false);
  });
});
