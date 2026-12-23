import { describe, expect, it } from "vitest";
import { rememberStored, settingsForSave, storedExtras } from "../src/lib/settings-passthrough";

describe("settingsForSave (#35)", () => {
  const raw = {
    authorName: "A",
    defaultCompileFormat: "rtf", // unknown to this build: read as "md"
    listOverrides: { markers: { hidden: ["m-x"] }, "audit.story": { hidden: ["st-future"] } },
  };
  const read = {
    authorName: "A",
    defaultCompileFormat: "md",
    listOverrides: { markers: { hidden: ["m-x"] }, "audit.story": {} },
  };

  it("writes an unchanged setting back as stored", () => {
    const stored = rememberStored(raw, read);
    const current = JSON.parse(JSON.stringify(read)) as typeof read;
    expect(settingsForSave(current, stored)).toEqual(raw);
  });

  it("writes a changed setting as it is now", () => {
    const stored = rememberStored(raw, read);
    const current = { ...JSON.parse(JSON.stringify(read)), defaultCompileFormat: "docx", authorName: "B" };
    expect(settingsForSave(current, stored)).toMatchObject({ defaultCompileFormat: "docx", authorName: "B" });
  });

  it("compares list overrides per list: editing one keeps the others as stored", () => {
    const stored = rememberStored(raw, read);
    const current = JSON.parse(JSON.stringify(read)) as typeof read;
    current.listOverrides.markers = { hidden: [] } as never;
    expect(settingsForSave(current, stored)["listOverrides"]).toEqual({
      markers: { hidden: [] },
      "audit.story": { hidden: ["st-future"] },
    });
  });

  it("a setting new in this session (not in the stored copy) is written as is", () => {
    const stored = rememberStored(raw, read);
    expect(settingsForSave({ ...read, brandNew: 1 }, stored)["brandNew"]).toBe(1);
  });

  it("with nothing stored, saves the current settings", () => {
    expect(settingsForSave({ a: 1 }, null)).toEqual({ a: 1 });
  });

  it("storedExtras keeps only keys persist() doesn't write itself", () => {
    expect(storedExtras({ settings: {}, writingLog: {}, ideas: [], activeProject: null, future: 1 })).toEqual({ future: 1 });
    expect(storedExtras(null)).toEqual({});
  });
});
