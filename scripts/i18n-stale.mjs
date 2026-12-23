#!/usr/bin/env node
/**
 * Stale translations: keys whose English text changed after a locale was last
 * translated, so the locale still says the old thing. (i18n-coverage.mjs finds
 * missing keys; this finds outdated ones.)
 *
 *   node scripts/i18n-stale.mjs                   every locale, since its last commit
 *   node scripts/i18n-stale.mjs de                only "de", with old/new English and the translation
 *   node scripts/i18n-stale.mjs --since=f62da43   measure every locale from that ref instead
 *   node scripts/i18n-stale.mjs --json            machine-readable
 *   node scripts/i18n-stale.mjs --check           exit 1 when anything is stale
 *
 * "Last translated" defaults to the last commit that touched
 * src/i18n/locales/<code>/. A key is stale when its English value changed
 * between that ref and the working tree while the locale's value did not.
 * A commit that touched the locale for other keys moves that ref past older
 * English changes, so after a partial update pass --since=<the last full pass>.
 */
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const args = process.argv.slice(2);
const want = args.find((a) => !a.startsWith("--"));
const since = args.find((a) => a.startsWith("--since="))?.slice(8);
const asJson = args.includes("--json");
const check = args.includes("--check");

const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
const git = (...a) => execFileSync("git", a, { cwd: root, encoding: "utf8" }).trim();
const extraPlural = /\.(zero|two|few|many)$/;

let sinceSha = "";
if (since) {
  try {
    sinceSha = git("rev-parse", "--verify", "--quiet", `${since}^{commit}`);
  } catch {
    console.error(`i18n-stale: no such commit: ${since}`);
    process.exit(2);
  }
}

/** Bundle the locale registry under `dir` and return its LOCALES. */
async function loadLocales(dir) {
  const result = await build({
    stdin: { contents: `export * from "./src/i18n/locales";`, resolveDir: dir, loader: "ts" },
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    logLevel: "silent",
  });
  const code = result.outputFiles[0].text;
  return (await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`)).LOCALES;
}

/** Write src/i18n/locales/**.ts as it was at `sha` under `dir`; returns how many files. */
function extract(sha, dir) {
  const paths = git("ls-tree", "-r", "--name-only", sha, "--", "src/i18n/locales")
    .split("\n")
    .filter((p) => p.endsWith(".ts"));
  if (!paths.length) return 0;
  // One `git cat-file --batch` call: each blob comes back as "<oid> blob <size>\n<bytes>\n".
  const out = execFileSync("git", ["cat-file", "--batch"], {
    cwd: root,
    input: paths.map((p) => `${sha}:${p}\n`).join(""),
    maxBuffer: 1 << 28,
  });
  let at = 0;
  for (const p of paths) {
    const eol = out.indexOf(10, at);
    const size = Number(out.toString("latin1", at, eol).split(" ")[2]);
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), out.subarray(eol + 1, eol + 1 + size));
    at = eol + 1 + size + 1;
  }
  return paths.length;
}

const tmp = mkdtempSync(join(tmpdir(), "inkswell-i18n-stale-"));
const snapshots = new Map(); // sha -> LOCALES at that commit ({} before i18n existed)
async function localesAt(sha) {
  if (!snapshots.has(sha)) {
    const dir = join(tmp, sha);
    snapshots.set(sha, extract(sha, dir) ? await loadLocales(dir) : {});
  }
  return snapshots.get(sha);
}

const report = {};
try {
  const now = await loadLocales(root);
  for (const [code, catalog] of Object.entries(now)) {
    if (code === "en" || (want && code !== want)) continue;
    const sha = sinceSha || git("log", "-1", "--format=%H", "--", `src/i18n/locales/${code}/`);
    const then = sha ? await localesAt(sha) : {}; // never committed: nothing to be stale against
    const stale = [];
    for (const [key, translation] of Object.entries(catalog)) {
      // A locale's extra plural form (`.few`, `.many`…) translates the English `.other`.
      const enKey = key in now.en ? key : key.replace(extraPlural, ".other");
      const english = now.en[enKey];
      const oldEnglish = then.en?.[enKey];
      if (english === undefined || english === oldEnglish) continue;
      if (then[code]?.[key] !== translation) continue; // (re)translated since the ref
      stale.push({ key, oldEnglish: oldEnglish ?? null, english, translation });
    }
    report[code] = { since: sha || null, stale };
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

if (asJson) {
  console.log(JSON.stringify(report, null, 2));
} else {
  const q = (s) => JSON.stringify(s);
  for (const [code, { since: sha, stale }] of Object.entries(report)) {
    console.log(`${code.padEnd(6)} ${stale.length} stale${sha ? ` since ${sha.slice(0, 7)}` : " (never committed)"}`);
    for (const s of stale) {
      console.log(`  ${s.key}`);
      if (!want) continue;
      console.log(`    en was  ${s.oldEnglish === null ? "(not in English then)" : q(s.oldEnglish)}`);
      console.log(`    en now  ${q(s.english)}`);
      console.log(`    ${code.padEnd(6)}  ${q(s.translation)}`);
    }
  }
}
if (check && Object.values(report).some((r) => r.stale.length)) process.exitCode = 1;
