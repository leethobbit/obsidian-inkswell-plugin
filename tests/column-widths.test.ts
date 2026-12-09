/**
 * #84 — Home's scene details and the Codex entry pane can be dragged wider.
 * The widths are device-local; these cover the pure clamping and parsing.
 */
import { describe, expect, it } from "vitest";
import {
  COLUMN_LIMITS,
  CONTENT_WIDTH_MIN,
  clampWidth,
  parseColumnWidths,
  withColumnWidth,
} from "../src/views/column-widths";
import { clampSideWidth, SIDE_WIDTH_MAX, SIDE_WIDTH_MIN } from "../src/views/write-layout";

const HOME = COLUMN_LIMITS["home-side"];

describe("clampWidth", () => {
  it("keeps a width inside the column's limits", () => {
    expect(clampWidth(100, HOME)).toBe(HOME.min);
    expect(clampWidth(5000, HOME)).toBe(HOME.max);
    expect(clampWidth(333.6, HOME)).toBe(334);
  });

  it("leaves the content its minimum of the shared room", () => {
    expect(clampWidth(600, HOME, 800)).toBe(800 - CONTENT_WIDTH_MIN);
  });

  it("lets the column's minimum win when the room is too small for both", () => {
    expect(clampWidth(600, HOME, 400)).toBe(HOME.min);
  });

  it("ignores a room that isn't a number", () => {
    expect(clampWidth(500, HOME, Number.NaN)).toBe(500);
  });
});

describe("Write's side panel uses the same clamp", () => {
  it("keeps its own limits and editor minimum", () => {
    expect(clampSideWidth(10)).toBe(SIDE_WIDTH_MIN);
    expect(clampSideWidth(9999)).toBe(SIDE_WIDTH_MAX);
    expect(clampSideWidth(500, 700)).toBe(380); // the editor keeps 320
  });
});

describe("parseColumnWidths", () => {
  it("reads stored widths, clamped", () => {
    expect(parseColumnWidths('{"home-side":400,"codex-detail":9999}')).toEqual({
      "home-side": 400,
      "codex-detail": COLUMN_LIMITS["codex-detail"].max,
    });
  });

  it("tolerates junk, other shapes and unknown columns", () => {
    expect(parseColumnWidths(null)).toEqual({});
    expect(parseColumnWidths("not json")).toEqual({});
    expect(parseColumnWidths("[1,2]")).toEqual({});
    expect(parseColumnWidths('{"home-side":"wide","other":300}')).toEqual({});
  });
});

describe("withColumnWidth", () => {
  it("sets one column and keeps the others", () => {
    const next = withColumnWidth({ "codex-detail": 400 }, "home-side", 350);
    expect(next).toEqual({ "codex-detail": 400, "home-side": 350 });
  });

  it("forgets a column reset to its default, without touching the input", () => {
    const widths = { "home-side": 350 };
    expect(withColumnWidth(widths, "home-side", null)).toEqual({});
    expect(widths).toEqual({ "home-side": 350 });
  });
});
