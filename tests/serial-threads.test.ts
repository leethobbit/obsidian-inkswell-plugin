/**
 * Plan → Threads (serial Plan pane): the open-loop ledger over plotlines.
 */
import { describe, expect, it } from "vitest";
import type { Plotline } from "../src/outliner/plotgrid";
import { needsPickup, sortThreads, threadLedger, threadStatus } from "../src/serial/threads";
import { releaseUnits } from "../src/serial/units";

const units = releaseUnits(
  Array.from({ length: 8 }, (_, i) => ({ title: `Ch ${i + 1}` })),
  undefined
);
// Chapters 1–5 posted, 6–8 not.
const posted = [true, true, true, true, true, false, false, false];

const tags: Record<number, string[]> = {
  0: ["Locket", "Rigging"],
  1: ["Rigging"],
  3: ["Rigging", "Stray tag"],
  6: ["Rigging"],
  7: ["Late"],
};
const tagsAt = (i: number) => tags[i];

const plotlines: Plotline[] = [
  { id: "l", title: "Locket" },
  { id: "r", title: "Rigging", status: "open", payoff: "Final match" },
  { id: "late", title: "Late" },
  { id: "done", title: "Done", status: "resolved" },
];

describe("threadLedger", () => {
  const rows = threadLedger(plotlines, units, tagsAt, posted);
  const byTitle = (t: string) => rows.find((r) => r.plotline.title === t)!;

  it("planted, last posted touch, posted chapters since, next planned touch", () => {
    expect(byTitle("Locket")).toMatchObject({ touches: [1], planted: 1, lastPosted: 1, postedSince: 4, nextPlanned: null });
    expect(byTitle("Rigging")).toMatchObject({ touches: [1, 2, 4, 7], planted: 1, lastPosted: 4, postedSince: 1, nextPlanned: 7 });
    expect(byTitle("Late")).toMatchObject({ planted: 8, lastPosted: null, postedSince: null, nextPlanned: 8 });
    expect(byTitle("Done")).toMatchObject({ touches: [], planted: null, status: "resolved" });
  });

  it("a tag with no plotline entry shows as an orphan row", () => {
    expect(byTitle("Stray tag")).toMatchObject({ orphan: true, planted: 4, status: "open" });
  });

  it("needsPickup: open, seen by readers, and nothing ahead picks it up", () => {
    expect(needsPickup(byTitle("Locket"))).toBe(true);
    expect(needsPickup(byTitle("Rigging"))).toBe(false);
    expect(needsPickup(byTitle("Late"))).toBe(false);
    expect(needsPickup(byTitle("Done"))).toBe(false);
  });

  it("sortThreads: open by staleness (unseen last), then closed in list order", () => {
    expect(sortThreads(rows).map((r) => r.plotline.title)).toEqual(["Locket", "Rigging", "Stray tag", "Late", "Done"]);
  });

  it("a multi-scene chapter counts once", () => {
    const u = releaseUnits(
      [
        { title: "a", chapter: "One" },
        { title: "b", chapter: "One" },
      ],
      undefined
    );
    const [row] = threadLedger([{ id: "x", title: "X" }], u, () => ["X"], [true]);
    expect(row.touches).toEqual([1]);
  });
});

describe("threadStatus", () => {
  it("unknown or absent values read as open", () => {
    expect(threadStatus({})).toBe("open");
    expect(threadStatus({ status: "paused" })).toBe("open");
    expect(threadStatus({ status: "dropped" })).toBe("dropped");
  });
});
