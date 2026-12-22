import { describe, expect, it } from "vitest";
import {
  DESTINATIONS,
  PHONE_REDIRECTED,
  RAIL_GROUP_ORDER,
  destinationEnabled,
  enabledSubtabs,
  phoneBarDestinations,
  phoneMoreDestinations,
  phoneTabForMode,
  resolveSubtab,
} from "../src/views/nav-model";

describe("nav model", () => {
  it("keeps the phone bar slots in order: Write, Scenes(Home), Codex", () => {
    const bar = phoneBarDestinations();
    expect(bar.map((d) => d.id)).toEqual(["write", "home", "codex"]);
    expect(bar[1].phone?.label).toBe("Scenes");
  });

  it("splits the More sheet into usable rows then redirected ones", () => {
    const { usable, redirected } = phoneMoreDestinations();
    expect(usable.map((d) => d.id)).toEqual(["track", "revise", "help", "search"]);
    expect(redirected.map((d) => d.id)).toEqual(["plan", "publish", "customize"]);
    // Revise's sheet row jumps straight to the phone-usable Todos slice.
    expect(usable.find((d) => d.id === "revise")?.phone?.subtab).toBe("todos");
  });

  it("highlights the owning bar tab, falling back to More", () => {
    expect(phoneTabForMode("write")).toBe("write");
    expect(phoneTabForMode("home")).toBe("home");
    expect(phoneTabForMode("codex")).toBe("codex");
    expect(phoneTabForMode("track")).toBe("more");
    expect(phoneTabForMode("plan")).toBe("more");
  });

  it("derives the redirect set from destination flags", () => {
    expect([...PHONE_REDIRECTED].sort()).toEqual(["customize", "plan", "publish"]);
  });

  it("gates the whole Track destination on the tracking feature; everything else is core", () => {
    const track = DESTINATIONS.find((d) => d.id === "track");
    expect(track?.feature).toBe("tracking");
    expect(destinationEnabled(track!, [])).toBe(true);
    expect(destinationEnabled(track!, ["tracking"])).toBe(false);
    for (const d of DESTINATIONS) if (d.id !== "track") expect(d.feature).toBeUndefined();
  });

  it("gives Customize no sub-tabs (its catalog lives inside the panel)", () => {
    const customize = DESTINATIONS.find((d) => d.id === "customize");
    expect(customize).toBeDefined();
    expect(customize?.subtabs).toBeUndefined();
    expect(customize?.group).toBe("tools");
  });

  it("every destination has a unique id and an icon", () => {
    const ids = DESTINATIONS.map((d) => d.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const d of DESTINATIONS) expect(d.icon).toBeTruthy();
  });

  it("assigns every destination to a known rail group", () => {
    for (const d of DESTINATIONS) expect(RAIL_GROUP_ORDER).toContain(d.group);
  });

  it("keeps rail groups as contiguous runs in declared order (so the rail draws one divider per boundary)", () => {
    // The sequence of groups with consecutive duplicates collapsed must equal the
    // canonical order — i.e. each group appears exactly once, uninterrupted. This
    // guarantees exactly RAIL_GROUP_ORDER.length - 1 dividers.
    const runs: string[] = [];
    for (const d of DESTINATIONS) {
      if (runs[runs.length - 1] !== d.group) runs.push(d.group);
    }
    expect(runs).toEqual(RAIL_GROUP_ORDER);
  });

  it("gives a novel's Plan three sub-tabs: Overview, Beats, Structure", () => {
    const plan = DESTINATIONS.find((d) => d.id === "plan")!;
    expect(enabledSubtabs(plan, [], "novel").map((s) => s.id)).toEqual(["overview", "beats", "structure"]);
  });

  it("gives a serial's Plan Runway first, and Threads (an optional feature) after Overview", () => {
    const plan = DESTINATIONS.find((d) => d.id === "plan")!;
    expect(enabledSubtabs(plan, [], "serial").map((s) => s.id)).toEqual([
      "runway",
      "overview",
      "threads",
      "beats",
      "structure",
    ]);
    expect(resolveSubtab(plan, undefined, [], "serial")).toBe("runway");
    expect(resolveSubtab(plan, undefined, [], "novel")).toBe("overview");
    // A remembered serial-only tab falls back once the story is a novel.
    expect(resolveSubtab(plan, "runway", [], "novel")).toBe("overview");
    expect(enabledSubtabs(plan, ["threads"], "serial").map((s) => s.id)).not.toContain("threads");
  });

  it("tags optional sub-tabs with their feature id and leaves core ones untagged", () => {
    const featureOf = (mode: string, sub: string) =>
      DESTINATIONS.find((d) => d.id === mode)?.subtabs?.find((s) => s.id === sub)?.feature;
    // Optional tabs carry a feature id...
    expect(featureOf("plan", "beats")).toBe("beats");
    expect(featureOf("revise", "audit")).toBe("audit");
    expect(featureOf("revise", "analysis")).toBe("analysis");
    expect(featureOf("publish", "checklist")).toBe("checklist");
    expect(featureOf("publish", "launch")).toBe("launch");
    expect(featureOf("publish", "release")).toBe("release");
    // ...core tabs stay untagged (always shown).
    expect(featureOf("plan", "overview")).toBeUndefined();
    expect(featureOf("plan", "structure")).toBeUndefined();
    expect(featureOf("revise", "todos")).toBeUndefined();
    // The merged worklist (old Log folded in) keeps the phone-matching label.
    expect(
      DESTINATIONS.find((d) => d.id === "revise")?.subtabs?.find((s) => s.id === "todos")?.label
    ).toBe("Revision log");
    expect(
      DESTINATIONS.find((d) => d.id === "revise")?.subtabs?.some((s) => s.id === "log")
    ).toBe(false);
    expect(featureOf("publish", "compile")).toBeUndefined();
  });

  it("groups the rail: Home / pipeline / insight / tools", () => {
    const byGroup = (g: string) => DESTINATIONS.filter((d) => d.group === g).map((d) => d.id);
    expect(byGroup("hub")).toEqual(["home"]);
    expect(byGroup("pipeline")).toEqual(["plan", "write", "revise", "publish"]);
    expect(byGroup("insight")).toEqual(["codex", "track"]);
    expect(byGroup("tools")).toEqual(["search", "customize", "help"]);
  });
});
