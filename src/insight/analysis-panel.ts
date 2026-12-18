/**
 * Analysis panel (Revise → Analysis): readability, most-used words, and echo
 * (repeated-phrase) detection for the selected project's manuscript. Reads scene
 * bodies on demand and runs the pure `ManuscriptAnalyzer` (analysis.ts).
 *
 * A long book never freezes the window: scenes are analyzed one at a time and
 * the panel yields to the UI every ~25 ms, showing how far it got. The result
 * is kept per project and reused while no counted scene note changed (same
 * paths, mtimes and sizes), so coming back to the tab is instant.
 */

import { App, TFile } from "obsidian";
import { formatNumber, t } from "../i18n";
import { stripFrontmatter } from "../lib/frontmatter";
import { ActiveProject, resolveActive } from "../projects/active-project";
import { ProjectStore } from "../projects/project-store";
import { Project, countedScenes } from "../projects/types";
import { ManuscriptAnalysis, ManuscriptAnalyzer } from "./analysis";

/** Work this long on the main thread, then let the UI breathe. */
const SLICE_MS = 25;
/** Projects whose result is kept (the active one and a few recent). */
const CACHE_SIZE = 4;

interface AnalysisScene {
  title: string;
  file: TFile;
}

/** Let rendering and input run before the next slice. */
function yieldToUi(): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, 0));
}

export class AnalysisPanel {
  private app: App;
  private store: ProjectStore;
  private active: ActiveProject;
  /** Last result per project (index path), with the scene signature it was made from. */
  private cache = new Map<string, { signature: string; result: ManuscriptAnalysis }>();
  /** The run in progress, if any. */
  private running: { project: string; signature: string; id: number } | null = null;
  private runId = 0;
  /** Where the run in progress writes: the latest render's results element. */
  private out: HTMLElement | null = null;

  constructor(app: App, store: ProjectStore, active: ActiveProject) {
    this.app = app;
    this.store = store;
    this.active = active;
  }

  render(container: HTMLElement): void {
    container.empty();
    container.addClass("inkswell-analysis");

    const projects = this.store.getProjects().filter((p) => p.draft.format === "scenes");
    const project = resolveActive(projects, this.active.get());
    if (!project) {
      this.out = null;
      container.createDiv({ cls: "inkswell-stats__muted", text: t("insight.analysis.noProjects") });
      return;
    }

    const results = container.createDiv({ cls: "inkswell-analysis__results" });
    this.out = results;
    const scenes = this.scenesOf(project);
    const signature = scenes.map((s) => `${s.file.path}\u0000${s.file.stat.mtime}\u0000${s.file.stat.size}`).join("\n");

    const hit = this.cache.get(project.vaultPath);
    if (hit && hit.signature === signature) {
      this.running = null;
      renderAnalysis(results, hit.result);
      return;
    }
    results.createDiv({ cls: "inkswell-stats__muted inkswell-analysis__progress", text: t("insight.analysis.analyzing") });
    // A re-render while the same manuscript is being analyzed (a store refresh)
    // keeps the run going and just moves its output here.
    const r = this.running;
    if (r && r.project === project.vaultPath && r.signature === signature) return;
    void this.analyze(project.vaultPath, scenes, signature);
  }

  /** The manuscript as it compiles: archived scenes are left out (#83). */
  private scenesOf(project: Project): AnalysisScene[] {
    const out: AnalysisScene[] = [];
    for (const scene of countedScenes(project)) {
      if (!scene.path) continue;
      const file = this.app.vault.getAbstractFileByPath(scene.path);
      if (file instanceof TFile) out.push({ title: scene.title, file });
    }
    return out;
  }

  private async analyze(project: string, scenes: AnalysisScene[], signature: string): Promise<void> {
    const id = ++this.runId;
    this.running = { project, signature, id };
    const current = () => this.running?.id === id;
    const analyzer = new ManuscriptAnalyzer();
    let slice = performance.now();
    try {
      for (let i = 0; i < scenes.length; i++) {
        const text = await this.app.vault.cachedRead(scenes[i].file);
        if (!current()) return;
        // Per-scene frontmatter strip (see assembleManuscriptText).
        analyzer.addScene(scenes[i].title, stripFrontmatter(text));
        if (performance.now() - slice > SLICE_MS) {
          this.showProgress(i + 1, scenes.length);
          await yieldToUi();
          if (!current()) return;
          slice = performance.now();
        }
      }
      const result = analyzer.result();
      this.cache.delete(project);
      this.cache.set(project, { signature, result });
      while (this.cache.size > CACHE_SIZE) {
        const oldest = this.cache.keys().next().value;
        if (oldest === undefined) break;
        this.cache.delete(oldest);
      }
      const out = this.out;
      if (out?.isConnected) {
        out.empty();
        renderAnalysis(out, result);
      }
    } catch (e) {
      console.error("[Inkswell] Analysis failed", e);
    } finally {
      if (current()) this.running = null;
    }
  }

  private showProgress(done: number, total: number): void {
    const el = this.out?.querySelector<HTMLElement>(".inkswell-analysis__progress");
    el?.setText(t("insight.analysis.progress", { done: formatNumber(done), total: formatNumber(total) }));
  }
}

/** Draw a finished analysis into `results`. */
function renderAnalysis(results: HTMLElement, a: ManuscriptAnalysis): void {
  if (a.empty) {
    results.createDiv({ cls: "inkswell-stats__muted", text: t("insight.analysis.noText") });
    return;
  }

  const r = a.readability;
  const read = results.createDiv({ cls: "inkswell-stats__section" });
  read.createEl("h4", { text: t("insight.analysis.readability") });
  read.createDiv({
    cls: "inkswell-stats__row",
    text: t("insight.analysis.grade", { grade: r.grade, ease: r.ease }),
  });
  read.createDiv({
    cls: "inkswell-stats__muted",
    text: t("insight.analysis.counts", {
      words: formatNumber(r.words),
      sentences: formatNumber(r.sentences),
      perSentence: (r.words / r.sentences).toFixed(1),
    }),
  });

  const freqSec = results.createDiv({ cls: "inkswell-stats__section" });
  freqSec.createEl("h4", { text: t("insight.analysis.mostUsed") });
  const chips = freqSec.createDiv({ cls: "inkswell-analysis__chips" });
  for (const f of a.frequent) {
    chips.createSpan({ cls: "inkswell-chip", text: `${f.word} ${formatNumber(f.count)}` });
  }

  const echoSec = results.createDiv({ cls: "inkswell-stats__section" });
  echoSec.createEl("h4", { text: t("insight.analysis.echoes") });
  if (a.echoes.length === 0) {
    echoSec.createDiv({ cls: "inkswell-stats__muted", text: t("insight.analysis.noEchoes") });
  } else {
    for (const e of a.echoes) {
      echoSec.createDiv({
        cls: "inkswell-stats__row",
        text: t("insight.analysis.echo", { phrase: e.phrase, count: formatNumber(e.count) }),
      });
    }
  }

  // Composition — paragraph mix + per-scene balance flags. Honest about limits.
  const compSec = results.createDiv({ cls: "inkswell-stats__section" });
  compSec.createEl("h4", { text: t("insight.analysis.composition") });
  compSec.createDiv({
    cls: "inkswell-stats__muted",
    text: t("insight.analysis.compositionHint"),
  });
  const pct = (n: number) => `${Math.round(n * 100)}%`;
  compSec.createDiv({
    cls: "inkswell-stats__row",
    text: t("insight.analysis.mix", {
      dialogue: pct(a.mix.dialogue),
      interiority: pct(a.mix.interiority),
      narration: pct(a.mix.narration),
    }),
  });
  if (a.flagged.length === 0) {
    compSec.createDiv({ cls: "inkswell-stats__muted", text: t("insight.analysis.noFlags") });
  } else {
    for (const s of a.flagged) {
      compSec.createDiv({ cls: "inkswell-stats__row", text: t("insight.analysis.sceneFlags", { title: s.title, flags: s.flags.join(" ") }) });
    }
  }
}
