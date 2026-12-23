import { afterEach, describe, expect, it } from "vitest";
import {
  SCENE_STATUSES,
  coerceStatus,
  readSceneMeta,
  statusBadge,
  statusLabel,
} from "../src/scenes/scene-meta";
import { LOCALES } from "../src/i18n/locales";
import { en } from "../src/i18n/locales/en";
import { setLocale } from "../src/i18n";
import { FakeApp } from "./fakes/fake-app";

describe("coerceStatus", () => {
  it("accepts known statuses", () => {
    for (const s of SCENE_STATUSES) expect(coerceStatus(s)).toBe(s);
  });
  it("rejects unknown / non-string values", () => {
    expect(coerceStatus("nope")).toBeUndefined();
    expect(coerceStatus(undefined)).toBeUndefined();
    expect(coerceStatus(42)).toBeUndefined();
    expect(coerceStatus(null)).toBeUndefined();
  });
});

describe("statusLabel", () => {
  it("title-cases", () => {
    expect(statusLabel("draft")).toBe("Draft");
    expect(statusLabel("final")).toBe("Final");
  });
});

describe("statusBadge (#94)", () => {
  afterEach(() => setLocale("en"));

  it("uses the UI language's own badge, not the stored English id", () => {
    expect(setLocale("es", { includeUnreviewed: true })).toBe("es");
    expect(statusBadge("draft")).toBe("B");
    setLocale("en");
    expect(statusBadge("draft")).toBe("D");
  });

  it("follows a status renamed in Customize (first character, upper-cased)", () => {
    const o = { labels: { draft: "  zero draft " } };
    expect(statusBadge("draft", o)).toBe("Z");
    expect(statusBadge("written", o)).toBe("W");
    expect(statusBadge("draft", { labels: { draft: "   " } })).toBe("D");
    expect(statusBadge("draft", { labels: { draft: "\u{1F4DD} notes" } })).toBe("\u{1F4DD}");
  });

  const badgeKeys = SCENE_STATUSES.map((s) => `scene.status.badge.${s}`);
  const catalogs: [string, Record<string, string | undefined>][] = [
    ["en", en as Record<string, string>],
    ...Object.entries(LOCALES).map(([c, cat]) => [c, cat as Record<string, string | undefined>] as [string, Record<string, string | undefined>]),
  ];
  for (const [code, catalog] of catalogs) {
    it(`${code}: six badges, each at most two characters, no two alike`, () => {
      const values = badgeKeys.map((k) => catalog[k] ?? (en as Record<string, string>)[k]);
      for (const v of values) {
        expect(Array.from(v).length).toBeGreaterThan(0);
        expect(Array.from(v).length).toBeLessThanOrEqual(2);
      }
      expect(new Set(values.map((v) => v.toLocaleUpperCase())).size).toBe(values.length);
    });
  }
});

describe("readSceneMeta plotlines coercion", () => {
  const read = (yaml: string) => {
    const app = new FakeApp({ "Scenes/S.md": `---\n${yaml}\n---\nBody.\n` });
    return readSceneMeta(app.asApp(), app.file("Scenes/S.md"));
  };

  it("reads a string array", () => {
    expect(read("plotlines:\n  - Main\n  - Romance").plotlines).toEqual([
      "Main",
      "Romance",
    ]);
  });

  it("coerces a single string to a one-element array (like characters)", () => {
    expect(read("plotlines: Main").plotlines).toEqual(["Main"]);
  });

  it("is undefined when absent", () => {
    expect(read("status: draft").plotlines).toBeUndefined();
  });
});

describe("readSceneMeta location (string or list — #44)", () => {
  const read = (yaml: string) => {
    const app = new FakeApp({ "Scenes/S.md": `---\n${yaml}\n---\nBody.\n` });
    return readSceneMeta(app.asApp(), app.file("Scenes/S.md"));
  };

  it("folds the pre-1.18 single string into a one-element list", () => {
    expect(read('location: "[[The Lattice]]"').location).toEqual(["[[The Lattice]]"]);
  });

  it("reads a list the way the chip editor keeps it: a number as its text, an unquoted [[link]] as the link (#55)", () => {
    expect(read('location:\n  - "[[Docks]]"\n  - "[[Tower]]"\n  - 3\n  - ~').location).toEqual([
      "[[Docks]]",
      "[[Tower]]",
      "3",
    ]);
    expect(read("location:\n  - [[Docks]]").location).toEqual(["[[Docks]]"]);
  });

  it("is undefined when absent or blank", () => {
    expect(read("status: draft").location).toBeUndefined();
    expect(read('location: ""').location).toBeUndefined();
  });
});

describe("readSceneMeta notes", () => {
  const read = (yaml: string) => {
    const app = new FakeApp({ "Scenes/S.md": `---\n${yaml}\n---\nBody.\n` });
    return readSceneMeta(app.asApp(), app.file("Scenes/S.md"));
  };

  it("reads a multiline string", () => {
    expect(read("notes: |-\n  Beat one\n  Beat two").notes).toBe("Beat one\nBeat two");
  });

  it("ignores non-text values so they're never stringified and written back", () => {
    expect(read("notes:\n  - a\n  - b").notes).toBeUndefined();
    expect(read("notes: 42").notes).toBeUndefined();
  });
});
