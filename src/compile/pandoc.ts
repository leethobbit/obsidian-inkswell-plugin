/**
 * Optional pandoc-backed export (PDF, and Word styled by a reference doc).
 *
 * Desktop-only and best-effort: everything here feature-detects the filesystem
 * adapter and the pandoc binary, and throws a clear, user-facing error when
 * either is missing. Nothing in this module runs on mobile.
 */

import { App, FileSystemAdapter } from "obsidian";
import { t } from "../i18n";
import { ToolHost, toolEnv } from "./tool-path";
import { PandocOutput } from "./types";

type ExecFile = (
  file: string,
  args: string[],
  options: Record<string, unknown>,
  cb: (err: Error | null, stdout: string | Buffer, stderr: string) => void
) => void;

function nodeRequire(id: string): unknown {
  // Guarded indirect require: present on desktop (Electron), absent on mobile.
  const req = (window as unknown as { require?: (id: string) => unknown }).require;
  if (typeof req !== "function") {
    throw new Error(t("compile.error.noNode"));
  }
  return req(id);
}

/** Resolve the vault's absolute base path, or throw if not on a real FS. */
function basePath(app: App): string {
  const adapter = app.vault.adapter;
  if (!(adapter instanceof FileSystemAdapter)) {
    throw new Error(t("compile.error.notLocal"));
  }
  return adapter.getBasePath();
}

/** This computer, for {@link toolEnv}: PATH plus the usual install folders (#111). */
function childEnv(): Record<string, string> {
  const proc = nodeRequire("process") as NodeJS.Process;
  const fs = nodeRequire("fs") as typeof import("fs");
  const os = nodeRequire("os") as typeof import("os");
  const host: ToolHost = {
    platform: proc.platform,
    home: os.homedir(),
    env: proc.env,
    isDir: (path) => {
      try {
        return fs.statSync(path).isDirectory();
      } catch {
        return false;
      }
    },
    list: (path) => {
      try {
        return fs.readdirSync(path);
      } catch {
        return [];
      }
    },
  };
  return toolEnv(host);
}

/** Probe for a working pandoc binary. Resolves false rather than throwing. */
export async function isPandocAvailable(): Promise<boolean> {
  return probeBinary("pandoc");
}

/** PDF engines pandoc can drive, in the order they're tried (pandoc's own default first). */
const PDF_ENGINES = [
  "pdflatex",
  "xelatex",
  "lualatex",
  "tectonic",
  "typst",
  "wkhtmltopdf",
  "weasyprint",
  "context",
];

/**
 * The first PDF engine that runs here, or null. `pandoc -t pdf` hands the work
 * to one of these, so pandoc alone is NOT enough for PDF export, and it only
 * ever tries pdflatex by itself: the compile names the one found.
 */
async function findPdfEngine(): Promise<string | null> {
  for (const engine of PDF_ENGINES) {
    if (await probeBinary(engine)) return engine;
  }
  return null;
}

/** True if `bin --version` runs without error. Never throws. */
async function probeBinary(bin: string): Promise<boolean> {
  try {
    const { execFile } = nodeRequire("child_process") as { execFile: ExecFile };
    return await new Promise<boolean>((resolve) => {
      execFile(bin, ["--version"], { env: childEnv() }, (err) => resolve(!err));
    });
  } catch {
    return false;
  }
}

/** What this machine can actually export via pandoc. */
export interface PandocSupport {
  /** Pandoc runs (from PATH or one of the usual install folders). */
  pandoc: boolean;
  /** The PDF engine to use, or null for none (only looked for when `pandoc` is true). */
  pdfEngine: string | null;
}

let cachedSupport: PandocSupport | undefined;
let probePromise: Promise<PandocSupport> | null = null;

/**
 * Synchronous read of the cached probe result, or `undefined` if never probed.
 * Sync UI (the compile panel renders synchronously) reads this; a first render
 * with `undefined` should kick {@link probePandocSupport} and re-render on resolve.
 */
export function pandocAvailableCached(): PandocSupport | undefined {
  return cachedSupport;
}

/** Forget the last probe, so the next one looks again (the writer just installed it). */
export function resetPandocProbe(): void {
  cachedSupport = undefined;
  probePromise = null;
}

/** Probe pandoc + PDF-engine availability once and cache it for the session. */
export function probePandocSupport(): Promise<PandocSupport> {
  if (!probePromise) {
    probePromise = (async () => {
      const pandoc = await isPandocAvailable();
      const pdfEngine = pandoc ? await findPdfEngine() : null;
      cachedSupport = { pandoc, pdfEngine };
      return cachedSupport;
    })();
  }
  return probePromise;
}

/** A user-facing message for a pandoc spawn/run failure. */
function pandocErrorMessage(err: Error, stderr: string): string {
  if ((err as Error & { code?: string }).code === "ENOENT") {
    return t("compile.error.pandocMissing");
  }
  return t("compile.error.pandocFailed", { error: stderr || err.message });
}

/** The arguments that name the PDF engine, unless the writer's own already do. */
async function pdfEngineArgs(pandoc: PandocOutput): Promise<string[]> {
  if (pandoc.to !== "pdf" || pandoc.extraArgs.some((a) => a.startsWith("--pdf-engine"))) return [];
  const { pdfEngine } = await probePandocSupport();
  return pdfEngine ? [`--pdf-engine=${pdfEngine}`] : [];
}

/**
 * Convert a manuscript string to the configured pandoc target.
 * `vaultRelativeBase` is the output basename (no extension) relative to the
 * vault root. Returns the absolute path of the produced file.
 */
export async function runPandoc(
  app: App,
  manuscript: string,
  vaultRelativeBase: string,
  pandoc: PandocOutput
): Promise<string> {
  const { execFile } = nodeRequire("child_process") as { execFile: ExecFile };
  const fs = nodeRequire("fs") as typeof import("fs");
  const path = nodeRequire("path") as typeof import("path");
  const os = nodeRequire("os") as typeof import("os");

  const root = basePath(app);
  const absBase = path.join(root, vaultRelativeBase);
  // Temp input lives OUTSIDE the vault (so Obsidian never indexes a stray note)
  // with a unique name (so two compiles running at once can't clobber each other).
  const inputPath = path.join(
    os.tmpdir(),
    `inkswell-pandoc-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.md`
  );
  const outputPath = `${absBase}.${pandoc.extension}`;

  const engine = await pdfEngineArgs(pandoc);
  fs.writeFileSync(inputPath, manuscript, "utf8");
  try {
    await new Promise<void>((resolve, reject) => {
      execFile(
        "pandoc",
        [inputPath, "-f", "markdown", "-t", pandoc.to, "-o", outputPath, ...engine, ...pandoc.extraArgs],
        // Run from the vault root so relative args (e.g. --reference-doc) resolve.
        { cwd: root, env: childEnv(), maxBuffer: 16 * 1024 * 1024 },
        (err, _stdout, stderr) => {
          if (err) {
            reject(new Error(pandocErrorMessage(err, stderr)));
          } else {
            resolve();
          }
        }
      );
    });
  } finally {
    try {
      fs.unlinkSync(inputPath);
    } catch {
      /* best-effort cleanup */
    }
  }
  return outputPath;
}

/**
 * Write pandoc's default reference.docx to `vaultRelativePath` (a starting point
 * the user then styles in Word). Returns the absolute path written. Never
 * replaces a file (the writer styles this one by hand): an existing path throws.
 */
export async function generateReferenceDoc(
  app: App,
  vaultRelativePath: string
): Promise<string> {
  const { execFile } = nodeRequire("child_process") as { execFile: ExecFile };
  const fs = nodeRequire("fs") as typeof import("fs");
  const path = nodeRequire("path") as typeof import("path");

  const outPath = path.join(basePath(app), vaultRelativePath);
  if (fs.existsSync(outPath)) throw new Error(t("compile.refdoc.exists", { path: vaultRelativePath }));
  const buf = await new Promise<Buffer>((resolve, reject) => {
    execFile(
      "pandoc",
      ["--print-default-data-file", "reference.docx"],
      { encoding: "buffer", env: childEnv(), maxBuffer: 16 * 1024 * 1024 },
      (err, stdout) => {
        if (err) reject(new Error(pandocErrorMessage(err, "")));
        else resolve(stdout as Buffer);
      }
    );
  });
  fs.writeFileSync(outPath, buf, { flag: "wx" });
  return outPath;
}
