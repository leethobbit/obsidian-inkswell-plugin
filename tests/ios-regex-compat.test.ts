import { readdirSync, readFileSync, statSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";

// Safari/JavaScriptCore before iOS 16.4 can't parse regex lookbehind. A regex
// LITERAL with one is a SyntaxError when main.js is parsed, so the plugin
// doesn't load at all on those devices (Obsidian's iOS floor is 15). This
// shipped once (1.14.0–1.33.2, `MD_LINK_RE` in compile/steps.ts). A
// `new RegExp("(?<…")` is just as fatal at the call site.
const LOOKBEHIND = /\(\?<[!=]/;

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sourceFiles(p));
    else if (p.endsWith(".ts")) out.push(p);
  }
  return out;
}

describe("iOS regex compatibility", () => {
  it("no source file uses a regex lookbehind", () => {
    const files = [...sourceFiles("src"), "main.ts"];
    const hits = files.flatMap((f) =>
      readFileSync(f, "utf8")
        .split("\n")
        .map((line, i) => ({ f, line: i + 1, text: line }))
        .filter((l) => LOOKBEHIND.test(l.text))
        .map((l) => `${l.f}:${l.line}`)
    );
    expect(hits).toEqual([]);
  });
});
