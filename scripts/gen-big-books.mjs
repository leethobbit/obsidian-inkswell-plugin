/**
 * Generate scale-test books in the dev scratch vault.
 *
 * Default (`npm run dev-vault:big-books`), two ~200k-word novels for the
 * Write → Stream view and anything else that has to scale to a long novel:
 *
 *   Big Book (short scenes)  400 scenes × ~500 words
 *   Big Book (long scenes)    70 scenes × ~2,570 words, plus one 20k-word scene
 *
 * These scenes carry `chapter` (a run of 5), `pov`, `plotlines`, `characters`
 * and `status`, so the stream's filters have something to filter.
 *
 * `--serial` (`npm run dev-vault:big-serial`), two serialized works for the
 * serial-works scale gate (docs/plans/2026-12-serial-works.md, Phase 0):
 *
 *   Big Serial (English)  600 chapters × ~1,670 words ≈ 1M words
 *   Big Serial (CJK)    1,500 chapters × ~2,200 characters ≈ 3.3M counted words
 *
 * Both are ONE FILE PER CHAPTER: no `chapter` key, so every scene is its own
 * release unit. Statuses run the way a serial does: posted chapters `final`,
 * then a `written` buffer, a few `draft`, and short `outlined` stubs at the end.
 *
 * Prose is deterministic filler with paragraphs, dialogue, italics, bold and the
 * odd to-do marker. Only ever writes into `examples/dev-vault/` (git-ignored);
 * re-running replaces the set. `--remove` deletes it (with `--serial`, the
 * serials). After adding or removing, run Obsidian's "Reload app without
 * saving": its watcher misses bulk adds.
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const vault = join(root, "examples", "dev-vault");
if (!existsSync(vault)) {
  console.error("[big-books] examples/dev-vault not found — run `npm run dev-vault:reset` first.");
  process.exit(1);
}

const serial = process.argv.includes("--serial");
const FOLDER = serial ? "Big Serials" : "Big Books";

const NOVELS = [
  { title: "Big Book (short scenes)", scenes: 400, words: 500 },
  { title: "Big Book (long scenes)", scenes: 70, words: 2570, giant: 35 },
];
const SERIALS = [
  { title: "Big Serial (English)", scenes: 600, words: 1670, serial: true },
  { title: "Big Serial (CJK)", scenes: 1500, words: 2200, serial: true, cjk: true },
];
const BOOKS = serial ? SERIALS : NOVELS;

if (process.argv.includes("--remove")) {
  for (const b of BOOKS) rmSync(join(vault, FOLDER, b.title), { recursive: true, force: true });
  console.log(`[big-books] removed ${FOLDER}`);
  process.exit(0);
}

// Deterministic PRNG (mulberry32) so every run produces the same books.
function rng(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WORDS = (
  "the a she he they it was had said went came looked turned door window light dark " +
  "river city morning night rain wind stone road house room table letter voice hand " +
  "eyes face silence harbour market tower bridge lantern smoke glass iron salt ship " +
  "slowly quietly again never always almost before after because while through under " +
  "remembered wondered waited listened answered whispered carried followed opened closed"
).split(" ");
// Common Han characters, grouped as 1–3 character "words" by the generator.
const HAN = (
  "的一是不了人我在有他这中大来上国个到说们为子和你地出道也时年得就那要下以生会自着去之过家学对可她里后小么心多天而能好都然没日于起还发成事只作当想看文无开手十用主行方又如前所本见经头面公同三已老从动两长知民样现分将外但身些与高意进把法此实回二理美点月明其种声全工己话儿者向情部正名定女问力机给等几很业最间新什打便位因重被走电四第门相次东政海口使教西再平真听世气信北少关并内加化由却代军产入先山五太水万市眼体别处总才场师书比住员九笑性通目华报立马命张活难神数件安表原车白应路期叫死常提感金何更反合放做系计或司利受光王果亲界及今京务制解各任至清物台象记边共风战干接它许八特觉望直服毛林题建南度统色字请交爱让认算论百吃义科怎元社术结六功指思非流每青管夫连远资队跟带花快条院变联言权往展该领传近留红治决周保达办运武半候七必城父强步完革深区即求品士转量空甚众技轻程告江语英基派满式李息写呢识极令黄德收脸钱党倒未持取设始版双历越史商千片容研像找友孩站广改议形委早房音火际则首单据导影失拿网香似斯专石若兵弟谁校读志飞观争究包组造落视济喜离虽坏兴切"
).split("");
const POVS = ["Mira", "Tobias", "Anwen", "Corin"];
const PLOTLINES = ["The heist", "The letters", "Mira and Tobias", "The flood"];
const CHARACTERS = ["Mira", "Tobias", "Anwen", "Corin", "The Warden", "Old Bess"];
const STATUSES = ["idea", "outlined", "draft", "written", "revised", "final"];

function sentence(r) {
  const n = 6 + Math.floor(r() * 14);
  const w = [];
  for (let i = 0; i < n; i++) w.push(WORDS[Math.floor(r() * WORDS.length)]);
  if (r() < 0.12) w[2] = `*${w[2]}*`;
  if (r() < 0.05) w[4] = `**${w[4]}**`;
  const s = w.join(" ");
  return s[0].toUpperCase() + s.slice(1) + ".";
}

function prose(r, target) {
  const paras = [];
  let count = 0;
  while (count < target) {
    let p;
    if (r() < 0.25) {
      p = `"${sentence(r).slice(0, -1)}," ${POVS[Math.floor(r() * POVS.length)]} said.`;
    } else {
      const k = 2 + Math.floor(r() * 4);
      p = Array.from({ length: k }, () => sentence(r)).join(" ");
    }
    if (r() < 0.02) p += " [TODO: check this]";
    paras.push(p);
    count += p.split(/\s+/).length;
  }
  return paras.join("\n\n");
}

/** A CJK sentence: 8–30 Han characters with the odd comma, ending in 。 */
function cjkSentence(r) {
  const n = 8 + Math.floor(r() * 22);
  let s = "";
  for (let i = 0; i < n; i++) {
    s += HAN[Math.floor(r() * HAN.length)];
    if (i > 3 && i < n - 3 && r() < 0.08) s += "，";
  }
  return s + "。";
}

/** CJK prose to `target` counted characters (one Han grapheme = one word). */
function cjkProse(r, target) {
  const paras = [];
  let count = 0;
  while (count < target) {
    let p;
    if (r() < 0.3) {
      p = `「${cjkSentence(r).slice(0, -1)}」`;
    } else {
      const k = 1 + Math.floor(r() * 4);
      p = Array.from({ length: k }, () => cjkSentence(r)).join("");
    }
    if (r() < 0.01) p += " [TODO: 核对]";
    paras.push(p);
    count += [...p].filter((c) => HAN.includes(c)).length;
  }
  return paras.join("\n\n");
}

const pick = (r, list, max) => {
  const out = new Set();
  const n = 1 + Math.floor(r() * max);
  while (out.size < n) out.add(list[Math.floor(r() * list.length)]);
  return [...out];
};

/** Serial status by position: 85% posted-and-final, 6% written buffer, 3% draft, rest outlined. */
function serialStatus(i, n) {
  const f = i / n;
  if (f < 0.85) return "final";
  if (f < 0.91) return "written";
  if (f < 0.94) return "draft";
  return "outlined";
}

function sceneTitle(book, i) {
  const n = String(i + 1).padStart(book.scenes >= 1000 ? 4 : 3, "0");
  if (!book.serial) return `Scene ${n}`;
  return book.cjk ? `第${n}章` : `Chapter ${n}`;
}

let total = 0;
for (const book of BOOKS) {
  const r = rng(book.scenes);
  const dir = join(vault, FOLDER, book.title);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, "Scenes"), { recursive: true });
  const titles = [];
  let words = 0;
  for (let i = 0; i < book.scenes; i++) {
    const title = sceneTitle(book, i);
    titles.push(title);
    // Novels draw their status last (after characters), as they always have,
    // so their prose stays the same run to run; a serial's is positional.
    const serialStat = book.serial ? serialStatus(i, book.scenes) : null;
    // Serial chapters vary ±30% around the target; outlined stubs are a few lines.
    const target = book.giant === i
      ? 20000
      : book.serial
        ? serialStat === "outlined"
          ? Math.round(book.words * 0.04)
          : Math.round(book.words * (0.7 + r() * 0.6))
        : book.words;
    const body = book.cjk ? cjkProse(r, target) : prose(r, target);
    words += book.cjk ? [...body].filter((c) => HAN.includes(c)).length : body.split(/\s+/).length;
    const fm = [
      "---",
      ...(book.serial ? [] : [`chapter: Chapter ${Math.floor(i / 5) + 1}`]),
      `pov: ${POVS[Math.floor(r() * POVS.length)]}`,
      ...(book.serial ? [] : ["plotlines:", ...pick(r, PLOTLINES, 2).map((p) => `  - ${p}`)]),
      "characters:",
      ...pick(r, CHARACTERS, 3).map((c) => `  - "[[${c}]]"`),
      `status: ${serialStat ?? STATUSES[Math.floor(r() * STATUSES.length)]}`,
      "---",
      "",
    ].join("\n");
    writeFileSync(join(dir, "Scenes", `${title}.md`), fm + body + "\n");
  }
  const index = [
    "---",
    "longform:",
    "  format: scenes",
    `  title: ${book.title}`,
    "  workflow: Default Workflow",
    "  sceneFolder: Scenes",
    "  scenes:",
    ...titles.map((t) => `    - ${t}`),
    "  ignoredFiles: []",
    "---",
    "",
  ].join("\n");
  writeFileSync(join(dir, `${book.title}.md`), index);
  total += words;
  console.log(`[big-books] ${book.title}: ${book.scenes} scenes, ~${words.toLocaleString()} words`);
}
console.log(`[big-books] done (~${total.toLocaleString()} words) in examples/dev-vault/${FOLDER}/`);
