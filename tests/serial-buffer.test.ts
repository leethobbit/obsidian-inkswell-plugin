/**
 * Serial schedule math (plan D6) and story settings (D5). Dates are local
 * `YYYY-MM-DD` keys, like the writing log; 2026-12-16 is a Wednesday.
 */
import { describe, expect, it } from "vitest";
import { ao3Count, bufferWeeks, nextRelease, releaseDates } from "../src/serial/buffer";
import { DEFAULT_BUFFER_FROM, bufferFromOf, parseSerial } from "../src/serial/settings";

const MWF = { days: ["mon", "wed", "fri"] as const };

describe("releaseDates", () => {
  it("today is a release day with nothing posted yet: today comes first", () => {
    expect(releaseDates({ days: [...MWF.days] }, "2026-12-16", 3, 0)).toEqual([
      "2026-12-16",
      "2026-12-18",
      "2026-12-21",
    ]);
  });

  it("today's release is done once perDay chapters carry today's date", () => {
    expect(nextRelease({ days: [...MWF.days] }, "2026-12-16", 1)).toBe("2026-12-18");
  });

  it("crosses week and year boundaries", () => {
    const dates = releaseDates({ days: [...MWF.days] }, "2026-12-16", 9, 0);
    expect(dates.at(-1)).toBe("2027-01-04");
    expect(dates).toContain("2027-01-01");
  });

  it("perDay > 1 repeats a day, and today keeps its unfilled slots", () => {
    expect(releaseDates({ days: ["sat"], perDay: 2 }, "2026-12-19", 4, 1)).toEqual([
      "2026-12-19",
      "2026-12-26",
      "2026-12-26",
      "2027-01-02",
    ]);
  });

  it("a non-release day starts from the next scheduled one", () => {
    expect(nextRelease({ days: ["mon"] }, "2026-12-16", 0)).toBe("2026-12-21");
  });

  it("no days scheduled: no dates, no next release", () => {
    expect(releaseDates({ days: [] }, "2026-12-16", 5, 0)).toEqual([]);
    expect(nextRelease({ days: [] }, "2026-12-16", 0)).toBeNull();
  });

  it("count 0 gives no dates", () => {
    expect(releaseDates({ days: [...MWF.days] }, "2026-12-16", 0, 0)).toEqual([]);
  });
});

describe("bufferWeeks", () => {
  it("the acceptance case: 9 chapters on Mon/Wed/Fri = 3 weeks", () => {
    expect(bufferWeeks(9, { days: [...MWF.days] })).toBe(3);
  });

  it("counts perDay, and returns a fraction the UI rounds", () => {
    expect(bufferWeeks(10, { days: [...MWF.days] })).toBeCloseTo(3.33, 2);
    expect(bufferWeeks(4, { days: ["sat"], perDay: 2 })).toBe(2);
  });

  it("no schedule: null", () => {
    expect(bufferWeeks(9, { days: [] })).toBeNull();
    expect(bufferWeeks(9, undefined)).toBeNull();
  });
});

describe("ao3Count", () => {
  it("unknown total shows ?", () => expect(ao3Count(12, undefined, "ongoing")).toBe("12/?"));
  it("planned total shows it", () => expect(ao3Count(12, 30, "ongoing")).toBe("12/30"));
  it("complete shows posted/posted, like AO3's complete flag", () => expect(ao3Count(12, 30, "complete")).toBe("12/12"));
  it("no status reads as ongoing", () => expect(ao3Count(3, undefined, undefined)).toBe("3/?"));
});

describe("parseSerial", () => {
  it("reads a full, valid block", () => {
    expect(
      parseSerial({
        status: "hiatus",
        schedule: { days: ["fri", "mon"], perDay: 2 },
        bufferFrom: "revised",
        plannedChapters: 30,
      })
    ).toEqual({
      status: "hiatus",
      schedule: { days: ["mon", "fri"], perDay: 2 },
      bufferFrom: "revised",
      plannedChapters: 30,
    });
  });

  it("drops what it can't read, never throws", () => {
    expect(parseSerial(undefined)).toEqual({});
    expect(parseSerial("serial")).toEqual({});
    expect(
      parseSerial({
        status: "paused",
        schedule: { days: ["MON", "wed", "xyz", "wed"], perDay: 0 },
        bufferFrom: "outline",
        plannedChapters: -3,
      })
    ).toEqual({ schedule: { days: ["mon", "wed"] } });
  });

  it("a schedule with no readable days is dropped", () => {
    expect(parseSerial({ schedule: { days: "mon" } })).toEqual({});
    expect(parseSerial({ schedule: { days: [] } })).toEqual({});
  });

  it("buffer counts from written by default (user decision 5)", () => {
    expect(DEFAULT_BUFFER_FROM).toBe("written");
    expect(bufferFromOf({})).toBe("written");
    expect(bufferFromOf({ bufferFrom: "final" })).toBe("final");
  });
});
