import { describe, expect, it } from "vitest";
import {
  ProfileField,
  applyListEdit,
  coerceValue,
  isArrayField,
  isEmptyValue,
  linkCategories,
  listItemTexts,
  nestedWikilink,
  profileFields,
} from "../src/codex/profile-schema";
import { BuiltinCodexCategory, CODEX_CATEGORIES } from "../src/codex/types";

const field = (over: Partial<ProfileField>): ProfileField => ({
  key: "x",
  label: "X",
  type: "text",
  ...over,
});

describe("profile schema", () => {
  it("defines fields for every codex category, aliases first", () => {
    for (const cat of CODEX_CATEGORIES) {
      const fields = profileFields(cat.id);
      expect(fields.length).toBeGreaterThan(1);
      expect(fields[0].key).toBe("aliases");
    }
  });

  it("covers the roadmap-picked fields per category", () => {
    const expected: Record<BuiltinCodexCategory, string[]> = {
      character: ["image", "role", "traits", "motivation", "flaw", "backstory", "arc", "relationships"],
      location: ["image", "type", "parent", "region", "climate", "atmosphere", "significance", "history"],
      world: ["image", "geography", "culture", "politics", "magicTech", "religion", "economy", "history"],
      faction: ["image", "type", "leadership", "size", "territory", "goal", "allies", "enemies"],
      item: ["image", "type", "owner", "significance"],
      event: ["image", "date", "participants", "outcome"],
      concept: ["image", "type", "rules", "limitations", "significance"],
    };
    for (const cat of Object.keys(expected) as CodexCategory[]) {
      const keys = profileFields(cat).map((f) => f.key);
      for (const k of expected[cat]) expect(keys).toContain(k);
    }
  });

  it("only uses link fields that target real categories (each of several, #66)", () => {
    for (const cat of CODEX_CATEGORIES) {
      for (const f of profileFields(cat.id)) {
        if (f.type !== "links") continue;
        for (const target of linkCategories(f)) {
          expect(CODEX_CATEGORIES.some((c) => c.id === target)).toBe(true);
        }
      }
    }
  });

  it("gives non-builtin categories the generic field set (customs and orphans alike)", () => {
    for (const cat of ["creature", "no-longer-exists"]) {
      expect(profileFields(cat).map((f) => f.key)).toEqual([
        "aliases",
        "image",
        "type",
        "description",
        "significance",
        "related",
      ]);
    }
  });

  it("exposes exactly one scalar image field, right after aliases, on every shipped set", () => {
    for (const cat of [...CODEX_CATEGORIES.map((c) => c.id), "creature"]) {
      const fields = profileFields(cat);
      const images = fields.filter((f) => f.type === "image");
      expect(images).toHaveLength(1);
      expect(fields[1]).toMatchObject({ key: "image", label: "Image", type: "image" });
      expect(isArrayField(images[0])).toBe(false);
      expect(coerceValue(images[0], "Attachments/a.png")).toBe("Attachments/a.png");
      expect(coerceValue(images[0], undefined)).toBe("");
    }
  });

  it("makes Relationships a labeled multi-link field (labels ride in the wikilink alias)", () => {
    const rel = profileFields("character").find((f) => f.key === "relationships");
    expect(rel).toMatchObject({ type: "links", linkCategory: "character", labeled: true });
    expect(rel?.single).toBeUndefined();
    // Nothing else is labeled by default.
    for (const cat of CODEX_CATEGORIES) {
      for (const f of profileFields(cat.id)) {
        if (f.key !== "relationships") expect(f.labeled).toBeUndefined();
      }
    }
  });

  it("leaves the generic Related links unrestricted (any category)", () => {
    const related = profileFields("creature").find((f) => f.key === "related");
    expect(related?.type).toBe("links");
    expect(related?.linkCategory).toBeUndefined();
  });
});

describe("isArrayField", () => {
  it("treats list and multi-links as arrays, single-links and text as scalars", () => {
    expect(isArrayField(field({ type: "list" }))).toBe(true);
    expect(isArrayField(field({ type: "links" }))).toBe(true);
    expect(isArrayField(field({ type: "links", single: true }))).toBe(false);
    expect(isArrayField(field({ type: "text" }))).toBe(false);
    expect(isArrayField(field({ type: "textarea" }))).toBe(false);
    expect(isArrayField(field({ type: "number" }))).toBe(false);
  });
});

describe("coerceValue", () => {
  it("coerces scalar fields to a string", () => {
    expect(coerceValue(field({ type: "text" }), 42)).toBe("42");
    expect(coerceValue(field({ type: "text" }), undefined)).toBe("");
    expect(coerceValue(field({ type: "links", single: true }), "[[Anna]]")).toBe("[[Anna]]");
  });

  it("coerces array fields to a string array, keeping bare numbers as strings (#40) and dropping the rest", () => {
    expect(coerceValue(field({ type: "list" }), ["a", "b"])).toEqual(["a", "b"]);
    expect(coerceValue(field({ type: "list" }), [1, "b", null, true, {}, NaN])).toEqual(["1", "b"]);
    expect(coerceValue(field({ type: "list" }), 42)).toEqual(["42"]);
    expect(coerceValue(field({ type: "list" }), [7.5, "", "x"])).toEqual(["7.5", "", "x"]);
    expect(coerceValue(field({ type: "links" }), "[[Anna]]")).toEqual(["[[Anna]]"]);
    expect(coerceValue(field({ type: "list" }), undefined)).toEqual([]);
    expect(coerceValue(field({ type: "list" }), "  ")).toEqual([]);
  });

  it("shows a hand-typed unquoted [[link]] (a nested YAML list) as that link (#7)", () => {
    expect(coerceValue(field({ type: "links" }), [[["Boris"]], "[[Cara]]"])).toEqual(["[[Boris]]", "[[Cara]]"]);
    expect(coerceValue(field({ type: "links" }), [["Boris|brother"]])).toEqual(["[[Boris|brother]]"]); // `key: [[Boris|brother]]`
    expect(coerceValue(field({ type: "links", single: true }), [["Boris"]])).toBe("[[Boris]]");
  });
});

describe("list edits against the stored value (#6 #7 #8)", () => {
  it("nestedWikilink recognises only the [[x]] shape", () => {
    expect(nestedWikilink([["Anna"]])).toBe("[[Anna]]");
    expect(nestedWikilink(["Anna"])).toBeNull();
    expect(nestedWikilink([["Anna", "Bob"]])).toBeNull();
    expect(nestedWikilink([[1]])).toBeNull();
    expect(nestedWikilink("[[Anna]]")).toBeNull();
  });

  it("listItemTexts reads a scalar as one item and nothing as none", () => {
    expect(listItemTexts("Annie")).toEqual(["Annie"]);
    expect(listItemTexts(1984)).toEqual(["1984"]);
    expect(listItemTexts(null)).toEqual([]);
    expect(listItemTexts(undefined)).toEqual([]);
    expect(listItemTexts("")).toEqual([]);
  });

  it("keeps a scalar value and appends", () => {
    expect(applyListEdit("Annie", (cur) => [...cur, "Ann"])).toEqual(["Annie", "Ann"]);
  });

  it("writes untouched numbers back as numbers and keeps items it can't show, after the rest", () => {
    const raw = [1984, null, "Nan", { a: 1 }, true];
    expect(applyListEdit(raw, (cur) => [...cur, "Ann"])).toEqual([1984, "Nan", "Ann", null, { a: 1 }, true]);
    expect(applyListEdit(raw, (cur) => cur.filter((c) => c !== "1984"))).toEqual(["Nan", null, { a: 1 }, true]);
  });

  it("writes an unquoted [[link]] back as the quoted link it meant", () => {
    expect(applyListEdit([[["Boris"]]], (cur) => [...cur, "[[Cara]]"])).toEqual(["[[Boris]]", "[[Cara]]"]);
    expect(applyListEdit([[["Boris"]]], (cur) => cur.filter((c) => c !== "[[Boris]]"))).toEqual([]);
  });

  it("an emptied list with nothing hidden is empty (the caller deletes the key)", () => {
    expect(applyListEdit(["a"], () => [])).toEqual([]);
    expect(applyListEdit(undefined, (cur) => cur)).toEqual([]);
  });
});

describe("coerceValue for number fields (#40)", () => {
  const num = field({ type: "number" });

  it("reads a YAML number, or a numeric string, as a number", () => {
    expect(coerceValue(num, 42)).toBe(42);
    expect(coerceValue(num, 0)).toBe(0);
    expect(coerceValue(num, -3.25)).toBe(-3.25);
    expect(coerceValue(num, "42")).toBe(42);
    expect(coerceValue(num, " 7.5 ")).toBe(7.5);
    expect(coerceValue(num, "1e3")).toBe(1000);
  });

  it("reads anything non-numeric as empty (shown blank, stored value untouched)", () => {
    for (const raw of ["abc", "mid-thirties", "1,000", "", "  ", null, undefined, true, {}, [], NaN, Infinity]) {
      expect(coerceValue(num, raw), `raw=${String(raw)}`).toBe("");
    }
  });
});

describe("isEmptyValue", () => {
  it("a number is never empty (0 is a value); only NaN/Infinity clear the key", () => {
    expect(isEmptyValue(0)).toBe(false);
    expect(isEmptyValue(42)).toBe(false);
    expect(isEmptyValue(-1.5)).toBe(false);
    expect(isEmptyValue(NaN)).toBe(true);
    expect(isEmptyValue(Infinity)).toBe(true);
  });

  it("flags blank strings and empty arrays for clearing", () => {
    expect(isEmptyValue(undefined)).toBe(true);
    expect(isEmptyValue("")).toBe(true);
    expect(isEmptyValue("   ")).toBe(true);
    expect(isEmptyValue([])).toBe(true);
    expect(isEmptyValue("x")).toBe(false);
    expect(isEmptyValue(["x"])).toBe(false);
  });
});
