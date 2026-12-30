/**
 * Where to look for pandoc and the PDF engines (#111). PURE: the machine comes
 * in as a `ToolHost`.
 *
 * Obsidian started from the Dock, or before pandoc was installed, doesn't get
 * the folder list (PATH) a terminal has, so `pandoc` isn't found although it's
 * there. The usual install folders go on the end of the list. The whole list is
 * handed on to pandoc too: it looks up the PDF engine the same way.
 */

export interface ToolHost {
  /** Node's `process.platform`. */
  platform: string;
  /** The user's home folder. */
  home: string;
  env: Readonly<Record<string, string | undefined>>;
  isDir(path: string): boolean;
  /** Names in a folder; [] when it can't be read. */
  list(path: string): string[];
}

const MAC = [
  "/opt/homebrew/bin", // Homebrew, Apple silicon
  "/usr/local/bin", // Homebrew on Intel, pandoc's own installer
  "/opt/local/bin", // MacPorts
  "/Library/TeX/texbin", // MacTeX, BasicTeX
  "~/Library/TinyTeX/bin/universal-darwin",
  "/opt/anaconda3/bin",
  "/opt/miniconda3/bin",
];

const LINUX = [
  "/usr/local/bin",
  "/usr/bin",
  "/bin",
  "/snap/bin",
  "/home/linuxbrew/.linuxbrew/bin",
  "~/.TinyTeX/bin/x86_64-linux",
];

const UNIX = [
  "~/.local/bin",
  "~/bin",
  "~/.cabal/bin",
  "~/.cargo/bin",
  "~/.nix-profile/bin",
  "/run/current-system/sw/bin",
  "/nix/var/nix/profiles/default/bin",
  "~/anaconda3/bin",
  "~/miniconda3/bin",
  "~/miniforge3/bin",
];

const WINDOWS = [
  "%LOCALAPPDATA%\\Pandoc", // pandoc's installer, for one user
  "%ProgramFiles%\\Pandoc", // … and for all of them
  "%LOCALAPPDATA%\\Microsoft\\WinGet\\Links",
  "%USERPROFILE%\\scoop\\shims",
  "%ProgramData%\\chocolatey\\bin",
  "%LOCALAPPDATA%\\Programs\\MiKTeX\\miktex\\bin\\x64",
  "%ProgramFiles%\\MiKTeX\\miktex\\bin\\x64",
  "%APPDATA%\\TinyTeX\\bin\\windows",
  "%ProgramFiles%\\wkhtmltopdf\\bin",
  "%USERPROFILE%\\.cargo\\bin",
];

/** An environment variable, whatever its capitals (Windows doesn't mind them). */
function envValue(host: ToolHost, name: string): string | undefined {
  const exact = host.env[name];
  if (exact !== undefined || host.platform !== "win32") return exact;
  const key = Object.keys(host.env).find((k) => k.toLowerCase() === name.toLowerCase());
  return key === undefined ? undefined : host.env[key];
}

/** TeX Live installs one folder per year: the newest that has programs in it. */
function texLive(host: ToolHost): string | null {
  const win = host.platform === "win32";
  if (!win && host.platform !== "linux") return null; // on a Mac, texbin points at it
  const root = win ? "C:\\texlive" : "/usr/local/texlive";
  const bins = win ? ["\\bin\\windows", "\\bin\\win32"] : ["/bin/x86_64-linux", "/bin/aarch64-linux"];
  const years = host.list(root).filter((n) => /^\d{4}$/.test(n)).sort().reverse();
  for (const year of years) {
    for (const bin of bins) {
      const dir = `${root}${win ? "\\" : "/"}${year}${bin}`;
      if (host.isDir(dir)) return dir;
    }
  }
  return null;
}

/** The usual install folders that exist on this computer. */
export function usualFolders(host: ToolHost): string[] {
  const win = host.platform === "win32";
  const known = win ? WINDOWS : [...(host.platform === "darwin" ? MAC : LINUX), ...UNIX];
  const out: string[] = [];
  for (const raw of known) {
    let missing = false;
    const dir = win
      ? raw.replace(/%([^%]+)%/, (_m, name: string) => {
          const value = envValue(host, name);
          if (!value) missing = true;
          return value ?? "";
        })
      : raw.replace(/^~/, () => host.home);
    if (!missing && host.isDir(dir)) out.push(dir);
  }
  const tex = texLive(host);
  if (tex) out.push(tex);
  return out;
}

/** Obsidian's own PATH first, so the writer's choice wins, then the usual folders. */
export function searchPath(host: ToolHost): string {
  const win = host.platform === "win32";
  const sep = win ? ";" : ":";
  const same = (p: string) => (win ? p.toLowerCase() : p).replace(/[\\/]+$/, "");
  const path = (envValue(host, "PATH") ?? "").split(sep).filter(Boolean);
  const seen = new Set(path.map(same));
  return [...path, ...usualFolders(host).filter((d) => !seen.has(same(d)))].join(sep);
}

/** The environment to start pandoc with: this one, with {@link searchPath}. */
export function toolEnv(host: ToolHost): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(host.env)) {
    // Windows spells it "Path"; two spellings at once would leave it to chance.
    if (value !== undefined && !(host.platform === "win32" && key.toLowerCase() === "path")) out[key] = value;
  }
  out.PATH = searchPath(host);
  return out;
}
