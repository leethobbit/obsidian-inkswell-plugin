/**
 * Plan → Runway (serial Plan pane): projected dates for every unposted
 * chapter and the folded posted tail.
 */
import { describe, expect, it } from "vitest";
import { arcRanges } from "../src/serial/arcs";
import { POSTED_TAIL, buildRunway, projectedDates } from "../src/serial/runway";
import type { SerialSettings } from "../src/serial/settings";
import { UnitRelease, releaseUnits, unitReleases } from "../src/serial/units";

/** `posted[i]` = date or null; `ready[i]` = status reached the buffer. */
function releasesOf(posted: (string | null)[], ready: boolean[]): UnitRelease[] {
  const scenes = posted.map((_, i) => ({ title: `Ch ${i + 1}` }));
  const units = releaseUnits(scenes, undefined);
  return unitReleases(
    units,
    (i) => ({ posted: posted[i], status: ready[i] ? "written" : "draft", words: 100 * (i + 1) }),
    "written"
  );
}

const MWF: SerialSettings = { schedule: { days: ["mon", "wed", "fri"] } };
// 2026-12-21 is a Monday.
const MONDAY = "2026-12-21";

describe("projectedDates", () => {
  it("every unposted unit from the next one takes the next slot in order, ready or not", () => {
    const r = releasesOf(["2026-12-18", null, null, null], [true, true, false, false]);
    const dates = projectedDates(r, MWF, MONDAY);
    expect([...dates.entries()]).toEqual([
      [2, "2026-12-21"],
      [3, "2026-12-23"],
      [4, "2026-12-25"],
    ]);
  });

  it("today's slot already filled moves the first date on; gaps before the last posted get none", () => {
    const r = releasesOf(["2026-12-18", null, MONDAY, null], [true, false, true, true]);
    const dates = projectedDates(r, MWF, MONDAY);
    expect(dates.has(2)).toBe(false); // a gap
    expect([...dates.entries()]).toEqual([[4, "2026-12-23"]]);
  });

  it("no dates on hiatus, when complete, or without a schedule", () => {
    const r = releasesOf([null, null], [true, true]);
    expect(projectedDates(r, { ...MWF, status: "hiatus" }, MONDAY).size).toBe(0);
    expect(projectedDates(r, { ...MWF, status: "complete" }, MONDAY).size).toBe(0);
    expect(projectedDates(r, {}, MONDAY).size).toBe(0);
  });
});

describe("buildRunway", () => {
  const posted = ["2026-12-01", "2026-12-03", "2026-12-05", "2026-12-08", "2026-12-10", null, null, null];
  const ready = [true, true, true, true, true, true, false, false];
  const r = releasesOf(posted, ready);
  const units = r.map((x) => x.unit);
  const titles = units.map((u) => u.title);

  it("folds posted rows above the tail, draws the posted line and the buffer end", () => {
    const runway = buildRunway(r, arcRanges(units, titles, []), MWF, MONDAY, false);
    const rows = runway.sections[0].rows;
    expect(runway.hidden).toBe(5 - POSTED_TAIL);
    expect(rows.map((x) => x.release.unit.number)).toEqual([3, 4, 5, 6, 7, 8]);
    expect(rows.find((x) => x.postedLineBefore)?.release.unit.number).toBe(6);
    expect(rows.find((x) => x.bufferEndAfter)?.release.unit.number).toBe(6);
    expect(rows[0].date).toEqual({ kind: "posted", date: "2026-12-05" });
    expect(rows[3].date).toEqual({ kind: "projected", date: "2026-12-21" });
  });

  it("showAll keeps every row; sections count chapters and words over the whole arc", () => {
    const arcs = [
      { id: "1", title: "One", firstScene: "Ch 1" },
      { id: "2", title: "Two", firstScene: "Ch 4" },
    ];
    const folded = buildRunway(r, arcRanges(units, titles, arcs), MWF, MONDAY, false);
    // Arc One (ch 1–3) is all posted: ch 1–2 folded, ch 3 is part of the tail.
    expect(folded.sections.map((s) => [s.group.arc?.title, s.rows.length, s.hidden, s.total, s.posted])).toEqual([
      ["One", 1, 2, 3, 3],
      ["Two", 5, 0, 5, 2],
    ]);
    expect(folded.sections[0].words).toBe(100 + 200 + 300);
    expect(folded.sections[0].state).toBe("complete");
    expect(folded.sections[1].state).toBe("current");
    const all = buildRunway(r, arcRanges(units, titles, arcs), MWF, MONDAY, true);
    expect(all.hidden).toBe(0);
    expect(all.sections[0].rows).toHaveLength(3);
  });

  it("nothing posted: no posted line, nothing folded", () => {
    const fresh = releasesOf([null, null], [false, false]);
    const runway = buildRunway(fresh, arcRanges(fresh.map((x) => x.unit), ["Ch 1", "Ch 2"], []), {}, MONDAY, false);
    expect(runway.hidden).toBe(0);
    expect(runway.sections[0].rows.some((x) => x.postedLineBefore)).toBe(false);
    expect(runway.sections[0].rows[0].date).toEqual({ kind: "none" });
  });
});
