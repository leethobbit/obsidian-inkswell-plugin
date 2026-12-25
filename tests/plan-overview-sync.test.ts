// @vitest-environment happy-dom
/**
 * Plan → Overview and its planning note, from the 2026-12 data-safety review:
 *  - #22: the "lone * — Plan.md sibling" fallback never adopts ANOTHER story's
 *    planning note (two Longform-style stories side by side in one folder).
 *  - #29 / #36: the section boxes follow the note when it changes elsewhere
 *    (Sync, a markdown tab), never under the writer's caret, and a save merges
 *    with what the note holds instead of writing the box's base back over it.
 * The real OverviewPanel renders under happy-dom over the in-memory FakeApp,
 * re-rendering on every store notify the way the host does.
 */
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ProjectStore } from "../src/projects/project-store";
import { ActiveProject } from "../src/projects/active-project";
import { ensurePlanningNote, findPlanningNote, readSection, writeSection } from "../src/plan/planning-note";
import { OverviewPanel } from "../src/plan/overview-panel";
import { FakeApp, flushAsync } from "./fakes/fake-app";
import { capturedNotices, parseYaml } from "./fakes/obsidian";
import { installObsidianDom } from "./fakes/obsidian-dom";

beforeAll(installObsidianDom);

async function loadStore(app: FakeApp): Promise<ProjectStore> {
  const store = new ProjectStore(app.asApp());
  store.load();
  await flushAsync();
  return store;
}

function overviewOf(app: FakeApp, path: string): Record<string, unknown> {
  const m = (app.vault.raw(path) ?? "").match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const fm = m ? ((parseYaml(m[1]) as Record<string, unknown>) ?? {}) : {};
  const ink = (fm["inkswell"] as Record<string, unknown>) ?? {};
  return (ink["overview"] as Record<string, unknown>) ?? {};
}

function single(title: string, extra = ""): string {
  return `---\nlongform:\n  format: single\n  title: ${title}\n${extra}---\n${title} prose.\n`;
}

/** Mount OverviewPanel the way the host does: render now, re-render on every store notify. */
function mountOverview(app: FakeApp, store: ProjectStore, activePath: string) {
  const plugin = { selfWrites: { mark: () => {} }, newProject: () => {}, settings: {} };
  const panel = new OverviewPanel(app.asApp(), plugin as never, store, new ActiveProject(activePath));
  const container = document.createElement("div");
  document.body.appendChild(container);
  store.subscribe(() => panel.render(container));
  const section = (heading: string) =>
    container.querySelector<HTMLTextAreaElement>(`[data-inkswell-field="overview:section:${heading}"]`) as HTMLTextAreaElement;
  return { panel, container, section };
}

/** What the writer does in a textarea: edit, then leave it (Overview saves on `change`). */
function editAndBlur(ta: HTMLTextAreaElement, value: string): void {
  ta.value = value;
  ta.dispatchEvent(new Event("change"));
  ta.blur();
}

// --- #22 plan-note-adopts-other-story -------------------------------------------

describe("planning note of two stories in one folder (#22)", () => {
  const A_PLAN = "Short Stories/Story A — Plan.md";
  const A_PLAN_TEXT =
    "## Synopsis\n\nA lighthouse keeper finds a letter.\n\n## Plot groundwork\n\n## Act I\n\nThe storm.\n\n## Act II\n\n## Act III\n";
  let app: FakeApp;
  let store: ProjectStore;

  beforeEach(async () => {
    app = new FakeApp({
      "Short Stories/Story A.md": single("Story A"),
      "Short Stories/Story B.md": single("Story B"),
      [A_PLAN]: A_PLAN_TEXT,
    });
    store = await loadStore(app);
  });

  it("opening Story B's Overview never links or shows Story A's planning note", async () => {
    const { section } = mountOverview(app, store, "Short Stories/Story B.md");
    await flushAsync();
    expect(overviewOf(app, "Short Stories/Story B.md")["planningNote"]).not.toBe(A_PLAN);
    expect(section("Synopsis").value).not.toContain("lighthouse keeper");
  });

  it("saving Story B's synopsis leaves Story A's planning note untouched", async () => {
    const b = store.getProject("Short Stories/Story B.md")!;
    // OverviewPanel's save path: ensurePlanningNote → writeSection.
    const file = await ensurePlanningNote(app.asApp(), b);
    await writeSection(app.asApp(), file, "Synopsis", "An orchard heir sells the farm.", "");
    expect(app.vault.raw(A_PLAN)).toBe(A_PLAN_TEXT);
    expect(findPlanningNote(app.asApp(), b)?.path).toBe("Short Stories/Story B — Plan.md");
  });

  it("Story B's first Overview edit starts Story B's own note", async () => {
    const { section } = mountOverview(app, store, "Short Stories/Story B.md");
    await flushAsync();
    editAndBlur(section("Synopsis"), "An orchard heir sells the farm.");
    await flushAsync();
    expect(app.vault.raw(A_PLAN)).toBe(A_PLAN_TEXT);
    expect(readSection(app.vault.raw("Short Stories/Story B — Plan.md") ?? "", "Synopsis")).toBe(
      "An orchard heir sells the farm."
    );
    expect(overviewOf(app, "Short Stories/Story B.md")["planningNote"]).toBe("Short Stories/Story B — Plan.md");
  });

  it("a link to Story A's note that Story B already saved is ignored", async () => {
    const linked = new FakeApp({
      "Short Stories/Story A.md": single("Story A"),
      "Short Stories/Story B.md": single("Story B", `inkswell:\n  overview:\n    planningNote: ${A_PLAN}\n`),
      [A_PLAN]: A_PLAN_TEXT,
    });
    const s = await loadStore(linked);
    expect(findPlanningNote(linked.asApp(), s.getProject("Short Stories/Story B.md")!)).toBeNull();
    expect(findPlanningNote(linked.asApp(), s.getProject("Short Stories/Story A.md")!)?.path).toBe(A_PLAN);
  });

  it("still finds a story's own note under its old title when no other story shares the folder", async () => {
    const renamed = new FakeApp({
      "Books/Ash/Ash.md": single("Ash and Ember"),
      "Books/Ash/Ash — Plan.md": "## Synopsis\n\nThe forge burns.\n",
    });
    const s = await loadStore(renamed);
    expect(findPlanningNote(renamed.asApp(), s.getProject("Books/Ash/Ash.md")!)?.path).toBe("Books/Ash/Ash — Plan.md");
  });

  it("drafts of the same story beside it don't stop that fallback", async () => {
    const drafts = new FakeApp({
      "Books/Ash/Ash.md": single("Ash and Ember"),
      "Books/Ash/Ash 2.md": single("Ash and Ember"),
      "Books/Ash/Ash — Plan.md": "## Synopsis\n\nThe forge burns.\n",
    });
    const s = await loadStore(drafts);
    expect(findPlanningNote(drafts.asApp(), s.getProject("Books/Ash/Ash.md")!)?.path).toBe("Books/Ash/Ash — Plan.md");
  });
});

// --- #29 overview-stale-textarea-revert ---------------------------------------------

describe("Overview boxes follow the planning note (#29, #36)", () => {
  const PLAN = "Book/Book — Plan.md";
  const note = (synopsis: string, act1 = "") =>
    `## Synopsis\n\n${synopsis}\n\n## Plot groundwork\n\n## Act I\n\n${act1}\n\n## Act II\n\n## Act III\n`;

  async function setup(synopsis: string, act1 = "") {
    const app = new FakeApp({
      "Book/Book.md": single("Book", `inkswell:\n  overview:\n    planningNote: ${PLAN}\n`),
      [PLAN]: note(synopsis, act1),
    });
    const store = await loadStore(app);
    const mounted = mountOverview(app, store, "Book/Book.md");
    await flushAsync();
    return { app, store, ...mounted };
  }

  it("a Synopsis edit synced in from another device survives the next Overview edit", async () => {
    const { app, section } = await setup("The keeper finds teh letter.");
    expect(section("Synopsis").value).toBe("The keeper finds teh letter.");

    // Device B's edit arrives (Sync), or the writer edits the note in a markdown tab.
    await app.vault.modify(app.file(PLAN), note("The keeper finds teh letter. She burns it unread."));
    await flushAsync();
    expect(section("Synopsis").value).toBe("The keeper finds teh letter. She burns it unread.");

    // The writer fixes the typo in what the Overview shows, then leaves the box.
    const ta = section("Synopsis");
    editAndBlur(ta, ta.value.replace("teh", "the"));
    await flushAsync();
    expect(readSection(app.vault.raw(PLAN) ?? "", "Synopsis")).toBe("The keeper finds the letter. She burns it unread.");
  });

  it("a change arriving while the writer types never replaces their text; leaving the box merges both", async () => {
    const { app, section } = await setup("The keeper finds teh letter.\n\nShe hides it.", "The storm.");
    const ta = section("Synopsis");
    ta.focus();
    ta.value = "The keeper finds the letter.\n\nShe hides it."; // typing, not saved yet

    await app.vault.modify(
      app.file(PLAN),
      note("The keeper finds teh letter.\n\nShe hides it under the stairs.", "The storm breaks.")
    );
    await flushAsync();
    expect(section("Synopsis").value).toBe("The keeper finds the letter.\n\nShe hides it."); // untouched
    expect(section("Act I").value).toBe("The storm breaks."); // other boxes catch up

    editAndBlur(ta, ta.value);
    await flushAsync();
    expect(readSection(app.vault.raw(PLAN) ?? "", "Synopsis")).toBe(
      "The keeper finds the letter.\n\nShe hides it under the stairs."
    );
    expect(section("Synopsis").value).toBe("The keeper finds the letter.\n\nShe hides it under the stairs.");
  });

  it("when both changed the same sentence, both versions are kept and the writer is told", async () => {
    const { app, section } = await setup("The keeper finds teh letter.");
    const ta = section("Synopsis");
    ta.focus();
    ta.value = "The keeper finds the letter.";
    await app.vault.modify(app.file(PLAN), note("The keeper finds a letter."));
    await flushAsync();

    const before = capturedNotices.length;
    editAndBlur(ta, ta.value);
    await flushAsync();
    expect(readSection(app.vault.raw(PLAN) ?? "", "Synopsis")).toBe(
      "The keeper finds a letter.\n\nThe keeper finds the letter."
    );
    expect(capturedNotices.length).toBe(before + 1);
  });

  it("text typed before a slow read of the note is added to the section, not written over it", async () => {
    const app = new FakeApp({
      "Book/Book.md": single("Book", `inkswell:\n  overview:\n    planningNote: ${PLAN}\n`),
      [PLAN]: note("The keeper finds a letter."),
    });
    const store = await loadStore(app);
    // The first read of the note (Overview's fill) hangs until released.
    const vault = app.vault as unknown as { read: (f: unknown) => Promise<string> };
    const realRead = vault.read.bind(app.vault);
    let release: () => void = () => {};
    let held = false;
    vault.read = async (f) => {
      if (!held) {
        held = true;
        await new Promise<void>((r) => (release = r));
      }
      return realRead(f);
    };
    const { section } = mountOverview(app, store, "Book/Book.md");
    await flushAsync();
    editAndBlur(section("Synopsis"), "A storm is coming.");
    await flushAsync();
    release();
    await flushAsync();
    const synopsis = readSection(app.vault.raw(PLAN) ?? "", "Synopsis");
    expect(synopsis).toContain("The keeper finds a letter.");
    expect(synopsis).toContain("A storm is coming.");
  });

  it("an edit that started from the note's current text still simply replaces the section", async () => {
    const { app, section } = await setup("Old synopsis.", "The storm.");
    editAndBlur(section("Synopsis"), "New synopsis.");
    await flushAsync();
    const after = app.vault.raw(PLAN) ?? "";
    expect(readSection(after, "Synopsis")).toBe("New synopsis.");
    expect(readSection(after, "Act I")).toBe("The storm.");
    expect(section("Synopsis").value).toBe("New synopsis.");
  });
});
