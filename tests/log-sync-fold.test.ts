import { describe, expect, it } from "vitest";
import { foldNoteIntoLog } from "../src/tracking/log-sync";
import { emptyLog } from "../src/tracking/types";

const sprint = (start: string) => ({ start, durationSec: 600, words: 100, goal: null });

describe("foldNoteIntoLog (#12)", () => {
  it("takes days the log lacks or counts lower, with their split, and sprints it doesn't have", () => {
    const log = emptyLog();
    log.daily = { "2026-12-15": 500, "2026-12-16": 900 };
    log.dailyBy = { "2026-12-15": { manuscript: 500 } };
    log.sprints = [sprint("2026-12-15T09:00:00.000Z")];
    const changed = foldNoteIntoLog(log, {
      id: "d",
      name: "D",
      daily: { "2026-12-15": 800, "2026-12-16": 400, "2026-12-17": 300 },
      dailyBy: { "2026-12-15": { manuscript: 700, codex: 100 } },
      sprints: [sprint("2026-12-14T09:00:00.000Z"), sprint("2026-12-15T09:00:00.000Z")],
    });
    expect(changed).toBe(true);
    expect(log.daily).toEqual({ "2026-12-15": 800, "2026-12-16": 900, "2026-12-17": 300 });
    expect(log.dailyBy).toEqual({ "2026-12-15": { manuscript: 700, codex: 100 } });
    expect(log.sprints.map((s) => s.start)).toEqual(["2026-12-14T09:00:00.000Z", "2026-12-15T09:00:00.000Z"]);
  });

  it("a note that is a subset of the log changes nothing", () => {
    const log = emptyLog();
    log.daily = { "2026-12-15": 500 };
    expect(foldNoteIntoLog(log, { id: "d", name: "D", daily: { "2026-12-15": 400 }, sprints: [] })).toBe(false);
    expect(log.daily).toEqual({ "2026-12-15": 500 });
  });

  it("a day taken from the note without a split drops the log's split for that day", () => {
    const log = emptyLog();
    log.daily = { "2026-12-15": 100 };
    log.dailyBy = { "2026-12-15": { manuscript: 100 } };
    foldNoteIntoLog(log, { id: "d", name: "D", daily: { "2026-12-15": 600 }, sprints: [] });
    expect(log.dailyBy).toEqual({});
  });
});
