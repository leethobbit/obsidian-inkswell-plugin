/** Finding pandoc and the PDF engines when Obsidian's PATH doesn't list them (#111). */
import { describe, expect, it } from "vitest";
import { ToolHost, searchPath, toolEnv, usualFolders } from "../src/compile/tool-path";

const host = (over: Partial<ToolHost> & { dirs?: string[]; lists?: Record<string, string[]> }): ToolHost => ({
  platform: "darwin",
  home: "/Users/jane",
  env: { PATH: "/usr/bin:/bin" },
  isDir: (p) => (over.dirs ?? []).includes(p),
  list: (p) => over.lists?.[p] ?? [],
  ...over,
});

describe("searchPath", () => {
  it("a Mac app started from the Dock finds Homebrew and MacTeX, after its own PATH", () => {
    const mac = host({ dirs: ["/opt/homebrew/bin", "/Library/TeX/texbin", "/Users/jane/.local/bin"] });
    expect(searchPath(mac)).toBe("/usr/bin:/bin:/opt/homebrew/bin:/Library/TeX/texbin:/Users/jane/.local/bin");
  });

  it("adds nothing that's missing or already listed", () => {
    expect(searchPath(host({ dirs: ["/usr/local/bin"], env: { PATH: "/usr/local/bin/:/bin" } }))).toBe("/usr/local/bin/:/bin");
    expect(searchPath(host({ env: {} }))).toBe("");
  });

  it("finds pandoc's own Windows folder right after installing it, whatever the case of the variable", () => {
    const win = host({
      platform: "win32",
      env: { Path: "C:\\Windows", LOCALAPPDATA: "C:\\Users\\J$&\\AppData\\Local", PROGRAMFILES: "C:\\Program Files" },
      dirs: ["C:\\Users\\J$&\\AppData\\Local\\Pandoc", "C:\\Program Files\\Pandoc", "\\Pandoc", "\\scoop\\shims"],
    });
    expect(searchPath(win)).toBe("C:\\Windows;C:\\Users\\J$&\\AppData\\Local\\Pandoc;C:\\Program Files\\Pandoc");
  });

  it("takes the newest TeX Live that has programs in it", () => {
    const lists = { "/usr/local/texlive": ["2023", "2025", "2024", "texmf-local"] };
    const linux = host({ platform: "linux", lists, dirs: ["/usr/local/texlive/2023/bin/x86_64-linux", "/usr/local/texlive/2024/bin/x86_64-linux"] });
    expect(usualFolders(linux)).toEqual(["/usr/local/texlive/2024/bin/x86_64-linux"]);
  });
});

describe("toolEnv", () => {
  it("keeps the environment and leaves one PATH on Windows", () => {
    const env = toolEnv(host({ platform: "win32", env: { Path: "C:\\Windows", TEMP: "C:\\T", GONE: undefined } }));
    expect(env).toEqual({ TEMP: "C:\\T", PATH: "C:\\Windows" });
  });

  it("doesn't touch a variable that only looks like PATH elsewhere", () => {
    expect(toolEnv(host({ env: { PATH: "/bin", Path: "mine" } }))).toEqual({ PATH: "/bin", Path: "mine" });
  });
});
