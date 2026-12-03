/**
 * Folding a backup-started session back into the real data.json (Discord
 * report 2026-12-03): the file wins, plus exactly what this session changed.
 */
import { describe, expect, it } from "vitest";
import {
  CORRUPT_GRACE_MS,
  PersistedState,
  cloneState,
  mergeRecoveredSession,
  recoveryMayWrite,
} from "../src/lib/recovery-merge";
import type { WritingLogData } from "../src/tracking/types";

function log(partial: Partial<WritingLogData> = {}): WritingLogData {
  return { daily: {}, baselines: {}, sprints: [], mood: {}, ...partial };
}

const sprint = (start: string) => ({ start, end: start, words: 100, minutes: 15 }) as never;
const idea = (id: string, text = id) => ({ id, text, created: "2026-11-01T00:00:00Z", pinned: false });

/** A backup from Nov 17 (loaded) and the session's state after some work (now). */
function session(): { loaded: PersistedState; now: PersistedState } {
  const loaded: PersistedState = {
    settings: { dailyWordGoal: 500, theme: "a" },
    writingLog: log({
      daily: { "2026-11-16": 300, "2026-11-17": 200 },
      dailyBy: { "2026-11-17": { scene: 200 } },
      baselines: { "a.md": 1000, "b.md": 50 },
      sprints: [sprint("2026-11-16")],
      mood: { "2026-11-17": 6 },
    }),
    ideas: [idea("i1"), idea("i2")],
    activeProject: "Book A.md",
  };
  const now = cloneState(loaded);
  now.writingLog.daily["2026-12-03"] = 250; // written this session
  now.writingLog.dailyBy = { ...now.writingLog.dailyBy, "2026-12-03": { scene: 250 } };
  now.writingLog.baselines["a.md"] = 1250;
  now.writingLog.sprints.push(sprint("2026-12-03"));
  now.writingLog.mood = { ...now.writingLog.mood, "2026-12-03": 8 };
  now.settings.dailyWordGoal = 750; // changed this session
  now.ideas = [idea("i1", "i1 edited"), idea("i3")]; // i2 deleted, i3 captured
  return { loaded, now };
}

/** The real file: history up to Dec 2 from the other device. */
function realFile() {
  return {
    settings: { dailyWordGoal: 500, theme: "b", challenge: { goal: 50000 } },
    writingLog: log({
      daily: { "2026-11-16": 300, "2026-11-17": 200, "2026-11-30": 900, "2026-12-03": 100 },
      dailyBy: { "2026-12-03": { scene: 100 } },
      baselines: { "a.md": 1100, "b.md": 75, "c.md": 10 },
      sprints: [sprint("2026-11-16"), sprint("2026-11-30")],
      mood: { "2026-11-17": 6, "2026-11-30": 7 },
    }),
    ideas: [idea("i1"), idea("i2"), idea("i9")],
    activeProject: "Book B.md",
  };
}

describe("recoveryMayWrite", () => {
  it("never saves over a missing or empty data.json (not synced here yet)", () => {
    expect(recoveryMayWrite("missing", 0, 0)).toBe(false);
    expect(recoveryMayWrite("missing", 0, 24 * 60 * 60 * 1000)).toBe(false);
  });

  it("replaces a damaged one only after the grace period", () => {
    expect(recoveryMayWrite("corrupt", 1000, 1000 + CORRUPT_GRACE_MS - 1)).toBe(false);
    expect(recoveryMayWrite("corrupt", 1000, 1000 + CORRUPT_GRACE_MS)).toBe(true);
  });
});

describe("mergeRecoveredSession", () => {
  it("keeps the file's history and adds only this session's words", () => {
    const { loaded, now } = session();
    const out = mergeRecoveredSession(realFile(), loaded, now);
    expect(out.writingLog.daily).toEqual({
      "2026-11-16": 300,
      "2026-11-17": 200,
      "2026-11-30": 900, // from the other device, survives
      "2026-12-03": 350, // 100 already in the file + 250 this session
    });
    expect(out.writingLog.dailyBy?.["2026-12-03"]).toEqual({ scene: 350 });
  });

  it("takes baselines this session observed, the file's for the rest", () => {
    const { loaded, now } = session();
    const out = mergeRecoveredSession(realFile(), loaded, now);
    expect(out.writingLog.baselines).toEqual({ "a.md": 1250, "b.md": 75, "c.md": 10 });
  });

  it("appends this session's sprints and moods to the file's", () => {
    const { loaded, now } = session();
    const out = mergeRecoveredSession(realFile(), loaded, now);
    expect(out.writingLog.sprints.map((s) => (s as unknown as { start: string }).start)).toEqual([
      "2026-11-16",
      "2026-11-30",
      "2026-12-03",
    ]);
    expect(out.writingLog.mood).toEqual({ "2026-11-17": 6, "2026-11-30": 7, "2026-12-03": 8 });
  });

  it("keeps settings changed this session, the file's for the rest", () => {
    const { loaded, now } = session();
    const out = mergeRecoveredSession(realFile(), loaded, now);
    expect(out.settings).toEqual({ dailyWordGoal: 750, theme: "b", challenge: { goal: 50000 } });
  });

  it("applies this session's idea edits, deletions and captures to the file's list", () => {
    const { loaded, now } = session();
    const out = mergeRecoveredSession(realFile(), loaded, now);
    expect(out.ideas.map((i) => `${i.id}:${i.text}`)).toEqual(["i1:i1 edited", "i9:i9", "i3:i3"]);
  });

  it("keeps the file's open project unless this session switched", () => {
    const { loaded, now } = session();
    expect(mergeRecoveredSession(realFile(), loaded, now).activeProject).toBe("Book B.md");
    now.activeProject = "Book C.md";
    expect(mergeRecoveredSession(realFile(), loaded, now).activeProject).toBe("Book C.md");
  });

  it("returns the file unchanged when the session changed nothing", () => {
    const { loaded } = session();
    const file = realFile();
    const out = mergeRecoveredSession(file, loaded, cloneState(loaded));
    expect(out).toEqual({
      settings: file.settings,
      writingLog: file.writingLog,
      ideas: file.ideas,
      activeProject: file.activeProject,
    });
  });

  it("copes with a file that has no log or ideas, and mutates no input", () => {
    const { loaded, now } = session();
    const before = JSON.stringify({ loaded, now });
    const out = mergeRecoveredSession({ settings: {} }, loaded, now);
    expect(out.writingLog.daily).toEqual({ "2026-12-03": 250 });
    expect(out.ideas.map((i) => i.id)).toEqual(["i1", "i3"]);
    expect(JSON.stringify({ loaded, now })).toBe(before);
  });
});
