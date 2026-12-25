// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { App } from "obsidian";
import type { PreflightResult } from "../src/import/import-io";

const { preflight } = vi.hoisted(() => ({ preflight: vi.fn() }));
vi.mock("../src/import/import-io", async (load) => ({
  ...(await load<typeof import("../src/import/import-io")>()),
  preflightImport: preflight,
}));

import { ImportModal, type ImportModalOptions } from "../src/import/import-modal";
import { initialState, planFor } from "../src/import/import-state";
import { readMarkdown } from "../src/import/md-read";
import { detectRules } from "../src/import/split";

/** The parts of the preview the vault check drives (the fake `Setting` renders nothing). */
interface CheckView {
  step: string;
  source: unknown;
  plan: unknown;
  title: string;
  els: { footline: FakeLine; cta: { text: string; disabled: boolean; setText(t: string): void } };
  schedulePreflight(delay?: number): void;
}
class FakeLine {
  text = "";
  warn = false;
  setText(t: string): void {
    this.text = t;
  }
  addClass(): void {
    this.warn = true;
  }
  removeClass(): void {
    this.warn = false;
  }
}

function preview(): CheckView {
  const read = readMarkdown("# Salt\n\n## One\n\nThe tide went out.\n\n## Two\n\nIt came back.\n");
  const opts = {
    settings: { baseFolder: "Writing", listOverrides: {} },
    series: [],
    holdRefresh: () => () => {},
    onCreated: () => {},
  } as unknown as ImportModalOptions;
  const view = new ImportModal({} as App, opts) as unknown as CheckView;
  view.source = { name: "salt.md", read };
  view.plan = planFor(read, initialState(detectRules(read, "novel")));
  view.step = "preview";
  const cta = { text: "", disabled: false, setText: (t: string) => void (cta.text = t) };
  view.els = { footline: new FakeLine(), cta };
  return view;
}

const ok = (folder: string) => ({ ok: true, paths: { folder } }) as unknown as PreflightResult;

describe("import dialog: the vault check", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    preflight.mockReset();
  });

  it("a new check takes back the last answer at once, until its own answer is in", async () => {
    const view = preview();
    preflight.mockResolvedValueOnce(ok("Writing/Salt"));
    view.schedulePreflight(0);
    await vi.runAllTimersAsync();
    expect(view.els.footline.text).toBe("The book goes in Writing/Salt.");
    expect(view.els.cta.disabled).toBe(false);

    let answer: (r: PreflightResult) => void = () => {};
    preflight.mockReturnValueOnce(new Promise<PreflightResult>((r) => (answer = r)));
    view.schedulePreflight();
    // Waiting for the writer to stop typing…
    expect(view.els.footline.text).toBe("Checking the vault…");
    expect(view.els.cta.disabled).toBe(true);
    // …and while the check itself runs.
    await vi.runAllTimersAsync();
    expect(view.els.cta.disabled).toBe(true);

    answer(ok("Writing/Salt 2"));
    await vi.runAllTimersAsync();
    expect(view.els.footline.text).toBe("The book goes in Writing/Salt 2.");
    expect(view.els.cta.disabled).toBe(false);
  });
});
