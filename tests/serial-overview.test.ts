/**
 * The serial overview (plan D6) that feeds Publish → Release, the Track card
 * and the Home line. 2026-12-16 is a Wednesday.
 */
import { describe, expect, it } from "vitest";
import { serialOverview } from "../src/serial/overview";
import type { UnitRelease } from "../src/serial/units";

const MWF = { days: ["mon", "wed", "fri"] as ("mon" | "wed" | "fri")[] };

/** `posted` dates first, then `ready` unposted units, then not-ready ones. */
function releases(posted: string[], ready: number, notReady = 0, words = 1000): UnitRelease[] {
  const out: UnitRelease[] = [];
  const unit = (n: number) => ({ id: `s:${n}`, kind: "scene" as const, title: `Ch ${n}`, number: n, indices: [n - 1] });
  posted.forEach((date) => out.push({ unit: unit(out.length + 1), posted: date, partlyPosted: false, ready: true, words, target: 0 }));
  for (let i = 0; i < ready; i++) out.push({ unit: unit(out.length + 1), posted: null, partlyPosted: false, ready: true, words, target: 0 });
  for (let i = 0; i < notReady; i++)
    out.push({ unit: unit(out.length + 1), posted: null, partlyPosted: false, ready: false, words, target: 0 });
  return out;
}

const thirty = Array.from({ length: 30 }, () => "2026-12-14");

describe("serialOverview", () => {
  it("the acceptance case: 30 posted + 9 written on Mon/Wed/Fri = buffer 9, 3 weeks, next today", () => {
    const o = serialOverview(releases(thirty, 9, 2), { schedule: MWF }, "2026-12-16");
    expect(o.summary.posted).toBe(30);
    expect(o.summary.buffer).toBe(9);
    expect(o.summary.next).toBe(31);
    expect(o.weeks).toBe(3);
    expect(o.status).toBe("ongoing");
    expect(o.nextDate).toBe("2026-12-16");
    expect(o.nextReady).toBe(true);
    // Each buffer chapter gets its slot; the buffer runs out on the 9th.
    expect([...o.scheduled.entries()]).toEqual([
      [31, "2026-12-16"],
      [32, "2026-12-18"],
      [33, "2026-12-21"],
      [34, "2026-12-23"],
      [35, "2026-12-25"],
      [36, "2026-12-28"],
      [37, "2026-12-30"],
      [38, "2027-01-01"],
      [39, "2027-01-04"],
    ]);
    expect(o.bufferUntil).toBe("2027-01-04");
    expect(o.ao3).toBe("30/?");
  });

  it("today's release counts as done once a chapter carries today's date", () => {
    const o = serialOverview(releases([...thirty.slice(1), "2026-12-16"], 2), { schedule: MWF }, "2026-12-16");
    expect(o.postedToday).toBe(1);
    expect(o.nextDate).toBe("2026-12-18");
    expect(o.scheduled.get(31)).toBe("2026-12-18");
    expect(o.scheduled.get(32)).toBe("2026-12-21");
  });

  it("the next slot still shows when the next chapter isn't ready", () => {
    const o = serialOverview(releases(thirty, 0, 3), { schedule: MWF }, "2026-12-17");
    expect(o.nextDate).toBe("2026-12-18");
    expect(o.nextReady).toBe(false);
    expect(o.scheduled.size).toBe(0);
    expect(o.bufferUntil).toBeNull();
    expect(o.weeks).toBe(0);
  });

  it("no schedule: no dates and no weeks, the counts still work", () => {
    const o = serialOverview(releases(thirty, 4), {}, "2026-12-16");
    expect(o.schedule).toBeUndefined();
    expect(o.nextDate).toBeNull();
    expect(o.weeks).toBeNull();
    expect(o.scheduled.size).toBe(0);
    expect(o.summary.buffer).toBe(4);
  });

  it("on hiatus: no next date, but the buffer still converts to weeks", () => {
    const o = serialOverview(releases(thirty, 6), { status: "hiatus", schedule: MWF }, "2026-12-16");
    expect(o.status).toBe("hiatus");
    expect(o.nextDate).toBeNull();
    expect(o.scheduled.size).toBe(0);
    expect(o.weeks).toBe(2);
  });

  it("complete: no next date, and AO3's count closes", () => {
    const o = serialOverview(releases(thirty, 0), { status: "complete", schedule: MWF, plannedChapters: 40 }, "2026-12-16");
    expect(o.nextDate).toBeNull();
    expect(o.ao3).toBe("30/30");
  });

  it("planned chapters show AO3-style", () => {
    expect(serialOverview(releases(thirty, 0), { plannedChapters: 45 }, "2026-12-16").ao3).toBe("30/45");
  });

  it("an empty serial: nothing posted, nothing next", () => {
    const o = serialOverview([], { schedule: MWF }, "2026-12-16");
    expect(o.summary.total).toBe(0);
    expect(o.summary.next).toBeNull();
    expect(o.nextDate).toBe("2026-12-16");
    expect(o.nextReady).toBe(false);
    expect(o.ao3).toBe("0/?");
  });
});
