/**
 * Posting state on scene notes (serial-works plan D3, D4): the pure rules in
 * src/serial/posted.ts. The fingerprint ignores frontmatter, line endings and
 * edge whitespace; ops apply to the CURRENT frontmatter and leave other keys
 * alone; `postedOpChanges` agrees with `applyPostedOp`; the menu state works
 * out units the D2 way (one file per chapter first).
 */
import { describe, expect, it } from "vitest";
import {
  PostedOp,
  applyPostedOp,
  editedSincePosting,
  postedFingerprint,
  postedOpChanges,
  readPosted,
  releaseMenuState,
} from "../src/serial/posted";
import { releaseUnits } from "../src/serial/units";

describe("readPosted", () => {
  it("reads a date and a hash", () => {
    expect(readPosted({ posted: "2026-12-16", postedHash: "21:abc" })).toEqual({
      posted: "2026-12-16",
      postedHash: "21:abc",
    });
  });

  it("takes an ISO date-time or a Date (a Properties 'Date & time', a YAML timestamp)", () => {
    expect(readPosted({ posted: "2026-12-16T09:30" }).posted).toBe("2026-12-16");
    expect(readPosted({ posted: new Date(Date.UTC(2026, 11, 16)) }).posted).toBe("2026-12-16");
  });

  it("anything that isn't a date is not posted", () => {
    for (const posted of [true, "yes", "", "2026-02-30", 20261216, null]) {
      expect(readPosted({ posted }).posted).toBeNull();
    }
    expect(readPosted(undefined)).toEqual({ posted: null, postedHash: null });
    expect(readPosted({ postedHash: 5 }).postedHash).toBeNull();
  });
});

describe("postedFingerprint", () => {
  const body = "The lamplighter came at dusk.\n\nShe waited.\n";

  it("ignores line endings and edge whitespace (a linter's final newline)", () => {
    const fp = postedFingerprint(body);
    expect(postedFingerprint(body.replace(/\n/g, "\r\n"))).toBe(fp);
    expect(postedFingerprint(`\n${body}\n\n`)).toBe(fp);
    expect(postedFingerprint(body.trimEnd())).toBe(fp);
  });

  it("changes with the words", () => {
    expect(postedFingerprint(body)).not.toBe(postedFingerprint(body.replace("dusk", "dawn")));
    expect(postedFingerprint(body)).not.toBe(postedFingerprint(body.replace("\n\n", "\n")));
  });

  it("editedSincePosting compares the body only", () => {
    const meta = { posted: "2026-12-16", postedHash: postedFingerprint(body) };
    expect(editedSincePosting(meta, body)).toBe(false);
    expect(editedSincePosting(meta, `${body}One more line.\n`)).toBe(true);
    // Not posted, or posted with no hash (set by hand): nothing to compare.
    expect(editedSincePosting({ posted: null, postedHash: meta.postedHash }, "x")).toBe(false);
    expect(editedSincePosting({ posted: "2026-12-16", postedHash: null }, "x")).toBe(false);
  });
});

describe("applyPostedOp", () => {
  const post: PostedOp = { kind: "post", date: "2026-12-16", hash: "10:new" };

  it("post sets the date and hash and leaves every other key alone", () => {
    const fm: Record<string, unknown> = { status: "final", updated: "2026-12-15T10:00" };
    expect(applyPostedOp(fm, post)).toBe(true);
    expect(fm).toEqual({
      status: "final",
      updated: "2026-12-15T10:00",
      posted: "2026-12-16",
      postedHash: "10:new",
    });
  });

  it("post keeps an existing date and hash (the record of what went up)", () => {
    const fm: Record<string, unknown> = { posted: "2026-11-02", postedHash: "10:old" };
    expect(applyPostedOp(fm, post)).toBe(false);
    expect(fm).toEqual({ posted: "2026-11-02", postedHash: "10:old" });
  });

  it("post fills a missing hash but keeps a hand-set date", () => {
    const fm: Record<string, unknown> = { posted: "2026-11-02" };
    expect(applyPostedOp(fm, post)).toBe(true);
    expect(fm).toEqual({ posted: "2026-11-02", postedHash: "10:new" });
  });

  it("post replaces a `posted` that isn't a date", () => {
    const fm: Record<string, unknown> = { posted: "yes" };
    applyPostedOp(fm, post);
    expect(fm["posted"]).toBe("2026-12-16");
  });

  it("unpost removes both keys, and only those", () => {
    const fm: Record<string, unknown> = { posted: "2026-11-02", postedHash: "10:old", status: "final" };
    expect(applyPostedOp(fm, { kind: "unpost" })).toBe(true);
    expect(fm).toEqual({ status: "final" });
    expect(applyPostedOp(fm, { kind: "unpost" })).toBe(false);
  });

  it("update refreshes the hash and keeps the date; does nothing when not posted", () => {
    const fm: Record<string, unknown> = { posted: "2026-11-02", postedHash: "10:old" };
    expect(applyPostedOp(fm, { kind: "update", hash: "12:edited" })).toBe(true);
    expect(fm).toEqual({ posted: "2026-11-02", postedHash: "12:edited" });
    const unposted: Record<string, unknown> = { status: "draft" };
    expect(applyPostedOp(unposted, { kind: "update", hash: "12:edited" })).toBe(false);
    expect(unposted).toEqual({ status: "draft" });
  });

  it("postedOpChanges says exactly when applyPostedOp would change something", () => {
    const states: Array<Record<string, unknown> | undefined> = [
      undefined,
      {},
      { status: "draft" },
      { posted: "2026-11-02" },
      { posted: "2026-11-02", postedHash: "10:old" },
      { posted: "2026-11-02", postedHash: "10:new" },
      { posted: "yes" },
      { postedHash: "10:old" },
    ];
    const ops: PostedOp[] = [post, { kind: "unpost" }, { kind: "update", hash: "10:new" }];
    for (const state of states) {
      for (const op of ops) {
        const copy = { ...(state ?? {}) };
        expect(postedOpChanges(state, op), `${op.kind} on ${JSON.stringify(state)}`).toBe(
          applyPostedOp(copy, op)
        );
      }
    }
  });
});

describe("releaseMenuState", () => {
  // One file per chapter (the user's layout): every scene is a unit.
  const flat = ["Ch 1", "Ch 2", "Ch 3", "Ch 4", "Ch 5"].map((title) => ({ title }));

  it("one file per chapter: the unit is the scene; the range runs from chapter 1", () => {
    const units = releaseUnits(flat, undefined);
    const posted = new Set([0, 1]);
    const state = releaseMenuState(units, (i) => (posted.has(i) ? "2026-12-01" : null), 3);
    expect(state?.unit.title).toBe("Ch 4");
    expect(state?.unitPosted).toBe(false);
    expect(state?.unitAnyPosted).toBe(false);
    expect(state?.throughUnposted).toEqual([2, 3]);
    expect(state?.throughUnits).toBe(2);
  });

  it("a posted scene: unit posted, nothing left up to here", () => {
    const units = releaseUnits(flat, undefined);
    const state = releaseMenuState(units, (i) => (i <= 2 ? "2026-12-01" : null), 1);
    expect(state?.unitPosted).toBe(true);
    expect(state?.throughUnposted).toEqual([]);
    expect(state?.throughUnits).toBe(0);
  });

  it("a gap before this chapter is part of the range", () => {
    const units = releaseUnits(flat, undefined);
    const state = releaseMenuState(units, (i) => (i === 0 || i === 2 ? "2026-12-01" : null), 3);
    expect(state?.throughUnposted).toEqual([1, 3]);
    expect(state?.throughUnits).toBe(2);
  });

  it("multi-scene chapters: the whole run is the unit; partly posted is reported", () => {
    const scenes = [
      { title: "a1", chapter: "One" },
      { title: "a2", chapter: "One" },
      { title: "b1", chapter: "Two" },
      { title: "b2", chapter: "Two" },
      { title: "b3", chapter: "Two" },
    ];
    const units = releaseUnits(scenes, undefined);
    const state = releaseMenuState(units, (i) => (i <= 2 ? "2026-12-01" : null), 2);
    expect(state?.unit.title).toBe("Two");
    expect(state?.unit.indices).toEqual([2, 3, 4]);
    expect(state?.unitPosted).toBe(false);
    expect(state?.unitAnyPosted).toBe(true);
    expect(state?.throughUnposted).toEqual([3, 4]);
    expect(state?.throughUnits).toBe(1);
  });

  it("an archived scene gets no posting actions, and isn't in anyone's range", () => {
    const scenes = [{ title: "Ch 1" }, { title: "Cut", inactive: true }, { title: "Ch 2" }];
    const units = releaseUnits(scenes, undefined);
    expect(releaseMenuState(units, () => null, 1)).toBeNull();
    expect(releaseMenuState(units, () => null, 2)?.throughUnposted).toEqual([0, 2]);
  });

  it("a scene not in the manuscript gets nothing", () => {
    expect(releaseMenuState(releaseUnits(flat, undefined), () => null, 9)).toBeNull();
  });
});
