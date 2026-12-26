/**
 * Pure scene-composition diagnostic (no Obsidian imports — unit-testable).
 *
 * HONESTY: description vs. action cannot be separated without NLP, so this v1
 * classifies each PARAGRAPH into only three defensible buckets:
 *   - dialogue    — contains a quoted span (high confidence)
 *   - interiority — interior-thought cue words or leading italics (medium)
 *   - narration   — everything else (description AND action merged; NOT split)
 *
 * It then reports the mix and where it clusters (by quartile of the scene) so you
 * can spot front-loaded narration or back-loaded interiority. The UI must state
 * the limits; do not present "narration" as pure description.
 */

import { countLines, isLinePerParagraph, separateLines } from "../compile/line-paragraphs";
import { t } from "../i18n";
import { stripMarkdown } from "../lib/wordcount";

export type ParaClass = "dialogue" | "interiority" | "narration";

const INTERIORITY_RE =
  /\b(wondered|thought|thinking|felt|feeling|remembered|knew|realized|realised|wished|imagined|hoped|feared|doubted|suspected|understood|recalled|considered|mused|ached)\b/i;

/** Classify a single paragraph. Dialogue wins, then interiority, else narration. */
export function classifyParagraph(p: string): ParaClass {
  const para = p.trim();
  if (!para) return "narration";
  if (/["“”«][^"“”«»]+["”»]/.test(para) || /^["“«]/.test(para)) return "dialogue";
  if (INTERIORITY_RE.test(para) || /^[*_]\S/.test(para)) return "interiority";
  return "narration";
}

export interface CompositionProfile {
  paragraphs: number;
  counts: Record<ParaClass, number>;
  /** Share of each class (0..1), 0 when there are no paragraphs. */
  ratios: Record<ParaClass, number>;
  /** Four contiguous buckets (start→end), each a per-class count. */
  byQuartile: Record<ParaClass, number>[];
  /** Human-readable balance warnings (may be empty). */
  flags: string[];
}

function emptyCounts(): Record<ParaClass, number> {
  return { dialogue: 0, interiority: 0, narration: 0 };
}

/** Split a sequence into 4 contiguous, nearly-equal buckets. */
function quartiles<T>(items: T[]): T[][] {
  const n = items.length;
  const out: T[][] = [];
  for (let q = 0; q < 4; q++) {
    out.push(items.slice(Math.floor((q * n) / 4), Math.floor(((q + 1) * n) / 4)));
  }
  return out;
}

export function compositionProfile(text: string): CompositionProfile {
  return compositionProfileOfProse(stripMarkdown(text));
}

/**
 * A scene's paragraphs. A blank line separates them, or a single line break
 * when that's how the scene is typed (one Enter, as in Word: #104). Without
 * that, such a scene was ONE paragraph, and one line of speech in it made the
 * whole scene dialogue. The same rule as the compile's, so a verse in ordinary
 * prose and text wrapped at a fixed width still count as one paragraph.
 */
function paragraphsOf(prose: string): string[] {
  let text = prose.replace(/\r\n?/g, "\n");
  // The cheap test first: most scenes have no single line breaks at all.
  if (/[^\n]\n[^\n]/.test(text) && isLinePerParagraph(countLines(text))) text = separateLines(text);
  return text
    .split(/\n{2,}/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** {@link compositionProfile} for prose whose markdown is already stripped (saves a second strip). */
export function compositionProfileOfProse(prose: string): CompositionProfile {
  const classes = paragraphsOf(prose).map(classifyParagraph);

  const counts = emptyCounts();
  for (const c of classes) counts[c] += 1;
  const total = classes.length;
  const ratios = emptyCounts();
  if (total > 0) {
    (Object.keys(counts) as ParaClass[]).forEach((k) => (ratios[k] = counts[k] / total));
  }

  const byQuartile = quartiles(classes).map((bucket) => {
    const c = emptyCounts();
    for (const cls of bucket) c[cls] += 1;
    return c;
  });

  const flags: string[] = [];
  if (total >= 4) {
    const q0 = byQuartile[0];
    const q0n = q0.dialogue + q0.interiority + q0.narration;
    if (q0n > 0 && q0.narration / q0n >= 0.8) {
      flags.push(t("insight.composition.opensNarration"));
    }
    const q3 = byQuartile[3];
    const q3n = q3.dialogue + q3.interiority + q3.narration;
    if (q3n > 0 && q3.interiority / q3n >= 0.5) {
      flags.push(t("insight.composition.endsInteriority"));
    }
    if (total >= 6 && counts.dialogue === 0) {
      flags.push(t("insight.composition.noDialogue"));
    }
  }

  return { paragraphs: total, counts, ratios, byQuartile, flags };
}
