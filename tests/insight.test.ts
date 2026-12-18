import { describe, expect, it } from "vitest";
import { tallyBy } from "../src/insight/breakdown";
import {
  ManuscriptAnalyzer,
  assembleManuscriptText,
  countSyllables,
  findEchoes,
  readability,
  wordFrequency,
} from "../src/insight/analysis";
import { compositionProfile } from "../src/insight/composition";
import { stripMarkdown, tokenizeWords } from "../src/lib/wordcount";

describe("tallyBy", () => {
  it("counts, honours order, and buckets blanks as None last", () => {
    const t = tallyBy(
      ["draft", "draft", undefined, "final", ""],
      ["idea", "draft", "final"]
    );
    expect(t).toEqual([
      { key: "draft", count: 2 },
      { key: "final", count: 1 },
      { key: "None", count: 2 },
    ]);
  });
  it("appends unknown keys sorted after ordered ones", () => {
    const t = tallyBy(["2", "1", "10"], []);
    expect(t.map((x) => x.key)).toEqual(["1", "2", "10"]); // numeric-aware sort
  });
});

describe("countSyllables", () => {
  it("estimates reasonably", () => {
    expect(countSyllables("cat")).toBe(1);
    expect(countSyllables("table")).toBe(1); // silent e: tabl-e → "a","e"→ e dropped → 1? heuristic
    expect(countSyllables("running")).toBe(2);
    expect(countSyllables("")).toBe(1);
  });
});

describe("readability", () => {
  it("returns word/sentence counts and finite scores", () => {
    const r = readability("The cat sat. The dog ran fast.");
    expect(r.words).toBe(7);
    expect(r.sentences).toBe(2);
    expect(Number.isFinite(r.grade)).toBe(true);
    expect(Number.isFinite(r.ease)).toBe(true);
  });
  it("handles empty text", () => {
    expect(readability("").words).toBe(0);
  });
  it("counts CJK graphemes and CJK sentence enders (reconciles with countWords)", () => {
    const r = readability("你好世界。再见了！");
    expect(r.words).toBe(7); // 你 好 世 界 + 再 见 了
    expect(r.sentences).toBe(2); // 。 and ！
  });
});

describe("wordFrequency", () => {
  it("ranks non-stopwords, excludes short/stopwords", () => {
    const f = wordFrequency("The dragon flew. The dragon roared at the knight.");
    expect(f[0]).toEqual({ word: "dragon", count: 2 });
    expect(f.some((x) => x.word === "the")).toBe(false);
  });
  it("keeps single CJK graphemes despite the Latin length gate", () => {
    const f = wordFrequency("龙飞。龙吼。");
    expect(f[0]).toEqual({ word: "龙", count: 2 });
    expect(f.some((x) => x.word === "at")).toBe(false); // gate still applies to Latin
  });
});

describe("assembleManuscriptText", () => {
  const scene = (title: string, fm: string, body: string) => ({
    title,
    text: `---\n${fm}\n---\n${body}`,
  });

  it("strips frontmatter from every scene, not just the first", () => {
    const { joined, scenes } = assembleManuscriptText([
      scene("One", "status: draft\nsynopsis: opening", "The harbor lay grey."),
      scene("Two", "status: draft\nsynopsis: middle", "She ran for the stairs."),
      scene("Three", "status: final\nact: Act I", "The door held."),
    ]);
    expect(joined).toBe("The harbor lay grey.\n\nShe ran for the stairs.\n\nThe door held.");
    expect(joined).not.toMatch(/status:|synopsis:|act:/);
    expect(scenes.map((s) => s.body)).toEqual([
      "The harbor lay grey.",
      "She ran for the stairs.",
      "The door held.",
    ]);
    expect(scenes.map((s) => s.title)).toEqual(["One", "Two", "Three"]);
  });

  it("leaves a body-leading --- divider alone (a non-mapping fence is prose)", () => {
    const { joined } = assembleManuscriptText([
      { title: "A", text: "---\n\nLater that night." },
    ]);
    expect(joined).toBe("---\n\nLater that night.");
  });

  it("a quoted YAML value no longer counts as dialogue or a most-used word", () => {
    const { joined } = assembleManuscriptText([
      scene("One", "status: draft", "The harbor lay grey under a thin cold light."),
      scene("Two", 'status: draft\nsynopsis: "She said no."', "The tide turned and the boats came home."),
    ]);
    expect(compositionProfile(joined).counts.dialogue).toBe(0);
    const words = wordFrequency(joined).map((f) => f.word);
    expect(words).not.toContain("synopsis");
    expect(words).not.toContain("status");
    expect(words).not.toContain("draft");
  });
});

describe("findEchoes", () => {
  it("finds repeated trigrams", () => {
    const text = "she looked at him. she looked at him again.";
    const e = findEchoes(text, 3, 2);
    const counts = Object.fromEntries(e.map((x) => [x.phrase, x.count]));
    expect(counts["she looked at"]).toBe(2);
    expect(counts["looked at him"]).toBe(2);
  });
});

// --- Revise → Analysis, one scene at a time (0b: the Analysis freeze) ----------

/** Deterministic pseudo-random words from a small vocabulary: many repeats and count ties. */
function generatedScenes(count: number, seed: number): { title: string; text: string }[] {
  let s = seed >>> 0;
  const rand = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let x = Math.imul(s ^ (s >>> 15), 1 | s);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  const vocab = "harbor lantern tide said thought quietly the a stone bridge she wondered rain window dark market".split(" ");
  const out: { title: string; text: string }[] = [];
  for (let n = 0; n < count; n++) {
    const paras: string[] = [];
    for (let p = 0; p < 4 + Math.floor(rand() * 6); p++) {
      const words = Array.from({ length: 5 + Math.floor(rand() * 25) }, () => vocab[Math.floor(rand() * vocab.length)]);
      let para = words.join(" ") + ".";
      if (rand() < 0.3) para = `"${para}" she said.`;
      paras.push(para);
    }
    out.push({ title: `Ch ${n + 1}`, text: `---\nstatus: draft\n---\n${paras.join("\n\n")}` });
  }
  return out;
}

/** The pre-0b result: every analyzer over the joined manuscript (the reference). */
function joinedReference(scenes: { title: string; text: string }[]) {
  const { joined, scenes: bodies } = assembleManuscriptText(scenes);
  return {
    empty: !joined.trim(),
    readability: readability(joined),
    frequent: wordFrequency(joined, 20),
    echoes: findEchoes(joined, 3, 2, 15),
    mix: compositionProfile(joined).ratios,
    flagged: bodies
      .map((b) => ({ title: b.title, flags: compositionProfile(b.body).flags }))
      .filter((b) => b.flags.length > 0),
  };
}

function analyzeByScene(scenes: { title: string; text: string }[]) {
  const a = new ManuscriptAnalyzer();
  for (const s of assembleManuscriptText(scenes).scenes) a.addScene(s.title, s.body);
  return a.result();
}

describe("ManuscriptAnalyzer", () => {
  it("equals the joined-manuscript analyzers on a mixed manuscript", () => {
    const scenes = [
      { title: "One", text: "---\nstatus: draft\n---\nThe harbor lay grey. She wondered if the tide would turn.\n\n\"Come back,\" he said.\n\n*I should never have come,* she thought." },
      { title: "Two", text: "Rain on the window. [[Mara|She]] crossed the [market](x) at dusk.\n\n%% cut this %%\n\nThe lantern swung. The lantern swung again." },
      { title: "Three", text: "你好世界。再见了！龙飞。龙吼。" },
      { title: "Empty", text: "---\nstatus: idea\n---\n" },
      { title: "Four", text: "The harbor lay grey. The harbor lay grey!\n\nNarration only here.\n\nAnd here.\n\nAnd more here.\n\nStill narration." },
    ];
    expect(analyzeByScene(scenes)).toEqual(joinedReference(scenes));
  });

  it("equals the joined-manuscript analyzers on a long generated manuscript (ties, top-N order)", () => {
    const scenes = generatedScenes(60, 42);
    const got = analyzeByScene(scenes);
    expect(got).toEqual(joinedReference(scenes));
    expect(got.echoes).toHaveLength(15);
    expect(got.frequent.length).toBeGreaterThan(5);
  });

  it("a repeated phrase that runs across a scene break still counts, as in the joined text", () => {
    const got = analyzeByScene([
      { title: "A", text: "red fox ran" },
      { title: "B", text: "far. red fox ran far." },
    ]);
    expect(got.echoes.find((e) => e.phrase === "fox ran far")?.count).toBe(2);
  });

  it("reports an empty manuscript when no scene has any text", () => {
    const got = analyzeByScene([{ title: "A", text: "---\nstatus: idea\n---\n" }, { title: "B", text: "  \n" }]);
    expect(got.empty).toBe(true);
    expect(got.readability.words).toBe(0);
    expect(analyzeByScene([{ title: "A", text: "%% only a comment %%" }]).empty).toBe(false);
  });
});

describe("top-N selection", () => {
  it("matches a full sort by count, then phrase, on many ties", () => {
    const text = generatedScenes(30, 7).map((s) => s.text.replace(/^---[\s\S]*?---\n/, "")).join("\n\n");
    const words = tokenizeWords(stripMarkdown(text).toLowerCase());
    const counts = new Map<string, number>();
    for (let i = 0; i + 3 <= words.length; i++) {
      const p = words.slice(i, i + 3).join(" ");
      counts.set(p, (counts.get(p) ?? 0) + 1);
    }
    const full = [...counts.entries()]
      .filter(([, c]) => c >= 2)
      .map(([phrase, count]) => ({ phrase, count }))
      .sort((a, b) => b.count - a.count || a.phrase.localeCompare(b.phrase));
    for (const n of [1, 15, 200]) expect(findEchoes(text, 3, 2, n)).toEqual(full.slice(0, n));
    expect(findEchoes(text, 3, 2, 0)).toEqual([]);
  });
});
