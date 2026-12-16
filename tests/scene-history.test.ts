/**
 * BaselineHistory (#88): a disk body is "superseded" only when it is an earlier
 * baseline AND this session wrote a later one. That is what lets an older copy
 * of the writer's own text be overwritten safely, while another device undoing
 * its own change still reloads.
 */
import { describe, expect, it } from "vitest";
import { fingerprint } from "../src/lib/fingerprint";
import { BaselineHistory } from "../src/views/scene-history";

describe("fingerprint", () => {
  it("ignores line endings, like sameText", () => {
    expect(fingerprint("One.\r\nTwo.\r\n")).toBe(fingerprint("One.\nTwo.\n"));
  });

  it("differs for different text, including same-length text", () => {
    expect(fingerprint("The lamplighter came.")).not.toBe(fingerprint("The lamplighter went."));
    expect(fingerprint("abc")).not.toBe(fingerprint("abd"));
    expect(fingerprint("")).not.toBe(fingerprint(" "));
  });
});

describe("BaselineHistory", () => {
  it("an earlier version the session wrote past is superseded", () => {
    const h = new BaselineHistory();
    h.record("B0", false); // loaded
    h.record("B1", true); // saved
    h.record("B2", true); // saved
    expect(h.isSuperseded("B1")).toBe(true);
    expect(h.isSuperseded("B0")).toBe(true); // the loaded text, written past
  });

  it("the current baseline and never-seen text are not", () => {
    const h = new BaselineHistory();
    h.record("B0", false);
    h.record("B1", true);
    expect(h.isSuperseded("B1")).toBe(false);
    expect(h.isSuperseded("Someone else's words")).toBe(false);
  });

  it("a version only ANOTHER device moved on from is not (its own undo must reload)", () => {
    const h = new BaselineHistory();
    h.record("B0", false); // loaded
    h.record("B1", false); // reloaded: the other device's edit
    expect(h.isSuperseded("B0")).toBe(false);
  });

  it("our version followed by another device's is not superseded either", () => {
    const h = new BaselineHistory();
    h.record("B0", false);
    h.record("B1", true); // ours
    h.record("B2", false); // theirs, built on ours
    expect(h.isSuperseded("B1")).toBe(false); // they undid their edit
    expect(h.isSuperseded("B0")).toBe(true); // older than our own write
  });

  it("uses the LATEST occurrence of a repeated version", () => {
    const h = new BaselineHistory();
    h.record("A", false);
    h.record("B", true);
    h.record("A", false); // the other device put A back; we reloaded it
    h.record("C", false); // and moved on to C
    // A's last occurrence has only another device's version after it.
    expect(h.isSuperseded("A")).toBe(false);
  });

  it("a repeat of the current baseline adds nothing, but a write of it marks it ours", () => {
    const h = new BaselineHistory();
    h.record("B0", false);
    h.record("B1", false); // reloaded
    h.record("B1", true); // then written back by this session
    expect(h.isSuperseded("B0")).toBe(true);
  });

  it("line-ending-only differences are the same version", () => {
    const h = new BaselineHistory();
    h.record("One.\r\nTwo.\r\n", false);
    h.record("One.\r\nTwo.\r\nThree.\r\n", true);
    expect(h.isSuperseded("One.\nTwo.\n")).toBe(true);
  });

  it("forgets the oldest entries past its limit", () => {
    const h = new BaselineHistory(3);
    h.record("V0", false);
    h.record("V1", true);
    h.record("V2", true);
    h.record("V3", true); // V0 drops out
    expect(h.isSuperseded("V0")).toBe(false);
    expect(h.isSuperseded("V1")).toBe(true);
  });
});
