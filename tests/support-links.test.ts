import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { SUPPORT_URLS } from "../src/help/support";

// Obsidian's plugin list shows manifest.json's fundingUrl; Settings and the Help
// tab link to SUPPORT_URLS. Both must name the same pages, Ko-fi first (no
// account needed to tip there).
describe("support links", () => {
  it("manifest fundingUrl matches the in-app links, Ko-fi first", () => {
    expect(Object.entries(manifest.fundingUrl)).toEqual([
      ["Ko-fi", SUPPORT_URLS.koFi],
      ["GitHub Sponsors", SUPPORT_URLS.sponsors],
    ]);
  });

  it("every link is https", () => {
    for (const url of Object.values(SUPPORT_URLS)) expect(url).toMatch(/^https:\/\//);
  });
});
