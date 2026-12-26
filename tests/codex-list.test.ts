import { describe, expect, it } from "vitest";
import {
  codexSearchMatch,
  isPinnedIn,
  lastPinnedIndex,
  orderEntries,
  withPin,
  withoutPin,
} from "../src/codex/codex-list";
import { ScopeContext } from "../src/codex/codex-scope";
import { CodexEntity } from "../src/codex/types";

function entity(name: string, extra: Partial<CodexEntity> = {}): CodexEntity {
  return { path: `Codex/${name}.md`, name, category: "character", aliases: [], ...extra };
}

/** A two-draft story's vantage: both drafts' basenames, then their path forms. */
const NOVEL: ScopeContext = {
  projectNames: ["Novel", "Novel — Second", "Books/Novel/Novel", "Books/Novel/Drafts/Second/Novel — Second"],
  seriesName: null,
};
const SEQUEL: ScopeContext = { projectNames: ["Sequel", "Books/Sequel/Sequel"], seriesName: null };

describe("isPinnedIn (#70)", () => {
  it("matches a pin naming any draft of the open book, in either form, ignoring case", () => {
    expect(isPinnedIn(entity("Mira", { pinned: ["Novel"] }), NOVEL)).toBe(true);
    expect(isPinnedIn(entity("Mira", { pinned: ["novel — second"] }), NOVEL)).toBe(true);
    expect(isPinnedIn(entity("Mira", { pinned: ["Books/Novel/Novel"] }), NOVEL)).toBe(true);
  });

  it("is per book: a pin in another book, no pins, or no book open is not pinned", () => {
    expect(isPinnedIn(entity("Mira", { pinned: ["Sequel"] }), NOVEL)).toBe(false);
    expect(isPinnedIn(entity("Mira"), NOVEL)).toBe(false);
    expect(isPinnedIn(entity("Mira", { pinned: ["Novel"] }), null)).toBe(false);
  });
});

describe("orderEntries (#70, #101)", () => {
  const list = [
    entity("Anna"),
    entity("Bram", { pinned: ["Novel"] }),
    entity("Cass"),
    entity("Dov", { pinned: ["Novel", "Sequel"] }),
  ];

  it("puts the open book's pins first, each side keeping its A–Z order", () => {
    expect(orderEntries(list, NOVEL).map((e) => e.name)).toEqual(["Bram", "Dov", "Anna", "Cass"]);
    expect(orderEntries(list, SEQUEL).map((e) => e.name)).toEqual(["Dov", "Anna", "Bram", "Cass"]);
  });

  it("ignores pins with no book open", () => {
    expect(orderEntries(list, null).map((e) => e.name)).toEqual(["Anna", "Bram", "Cass", "Dov"]);
  });

  const names = (entities: CodexEntity[], ctx: ScopeContext | null) => orderEntries(entities, ctx).map((e) => e.name);

  it("lists low numbers first, A–Z among equals, then entries without a number", () => {
    const cast = [
      entity("Zoe", { order: 1 }),
      entity("Yan", { order: 2 }),
      entity("Bea", { order: 2 }),
      entity("Moss"),
      entity("Ada"),
    ];
    expect(names(cast, null)).toEqual(["Zoe", "Bea", "Yan", "Ada", "Moss"]);
    expect(names([...cast].reverse(), NOVEL)).toEqual(["Zoe", "Bea", "Yan", "Ada", "Moss"]);
  });

  it("takes zero, negative and decimal numbers", () => {
    const cast = [
      entity("One", { order: 1 }),
      entity("OneAndAHalf", { order: 1.5 }),
      entity("Two", { order: 2 }),
      entity("Zero", { order: 0 }),
      entity("Below", { order: -1 }),
      entity("None"),
    ];
    expect(names(cast, null)).toEqual(["Below", "Zero", "One", "OneAndAHalf", "Two", "None"]);
  });

  it("a pin beats any number, and pinned entries go by number among themselves", () => {
    const cast = [
      entity("Lead", { order: 1 }),
      entity("PinB", { pinned: ["Novel"] }),
      entity("PinA", { pinned: ["Novel"] }),
      entity("PinNine", { pinned: ["Novel"], order: 9 }),
      entity("PinTwo", { pinned: ["Novel"], order: 2 }),
    ];
    expect(names(cast, NOVEL)).toEqual(["PinTwo", "PinNine", "PinA", "PinB", "Lead"]);
    expect(names(cast, SEQUEL)).toEqual(["Lead", "PinTwo", "PinNine", "PinA", "PinB"]);
  });

  it("returns a new list and leaves the given one as it was", () => {
    const given = [entity("B"), entity("A")];
    expect(names(given, null)).toEqual(["A", "B"]);
    expect(given.map((e) => e.name)).toEqual(["B", "A"]);
  });
});

describe("lastPinnedIndex (the rule under the pins)", () => {
  const pin = (name: string) => entity(name, { pinned: ["Novel"] });

  it("is the last pinned entry with unpinned ones below it", () => {
    expect(lastPinnedIndex([pin("A"), pin("B"), entity("C")], NOVEL)).toBe(1);
  });

  it("is -1 with nothing pinned, nothing below the pins, no book, or no entries", () => {
    expect(lastPinnedIndex([entity("A"), entity("B")], NOVEL)).toBe(-1);
    expect(lastPinnedIndex([pin("A"), pin("B")], NOVEL)).toBe(-1);
    expect(lastPinnedIndex([pin("A"), entity("B")], null)).toBe(-1);
    expect(lastPinnedIndex([], NOVEL)).toBe(-1);
  });
});

describe("withPin / withoutPin (delta on the stored list)", () => {
  it("adds the book once, keeping other books' pins", () => {
    expect(withPin([], NOVEL, "Novel")).toEqual(["Novel"]);
    expect(withPin(["Sequel"], NOVEL, "Novel")).toEqual(["Sequel", "Novel"]);
  });

  it("doesn't add a second key when another draft of the story is already named", () => {
    expect(withPin(["Novel — Second"], NOVEL, "Novel")).toEqual(["Novel — Second"]);
  });

  it("removes every value naming the story, and only those", () => {
    expect(withoutPin(["Novel", "Sequel", "books/novel/drafts/second/novel — second"], NOVEL)).toEqual(["Sequel"]);
    expect(withoutPin(["Sequel"], NOVEL)).toEqual(["Sequel"]);
  });
});

describe("codexSearchMatch", () => {
  const mira = entity("Mira Vale", { aliases: ["The Lamplighter"], classifiers: ["Antagonist"] });

  it("matches the name or an alias first", () => {
    expect(codexSearchMatch(mira, "vale")).toBe("name");
    expect(codexSearchMatch(mira, "lamp")).toBe("name");
  });

  it("then the Role / Type value, reporting which one matched", () => {
    expect(codexSearchMatch(mira, "antag")).toEqual({ classifier: "Antagonist" });
  });

  it("is null when nothing matches, and everything matches an empty query", () => {
    expect(codexSearchMatch(mira, "mentor")).toBeNull();
    expect(codexSearchMatch(entity("Bram"), "antag")).toBeNull();
    expect(codexSearchMatch(mira, "")).toBe("name");
  });
});
