/**
 * Analysis panel (Revise → Analysis): readability, most-used words, and echo
 * (repeated-phrase) detection for the selected project's manuscript. Reads scene
 * bodies on demand and runs the pure analyzers in analysis.ts.
 */

import { App, TFile } from "obsidian";
import { formatNumber, t } from "../i18n";
import { ActiveProject, resolveActive } from "../projects/active-project";
import { ProjectStore } from "../projects/project-store";
import { Project, countedScenes } from "../projects/types";
import { assembleManuscriptText, findEchoes, readability, wordFrequency } from "./analysis";
import { compositionProfile } from "./composition";

export class AnalysisPanel {
  private app: App;
  private store: ProjectStore;
  private active: ActiveProject;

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
      container.createDiv({ cls: "inkswell-stats__muted", text: t("insight.analysis.noProjects") });
      return;
    }

    const results = container.createDiv({ cls: "inkswell-analysis__results" });
    results.createDiv({ cls: "inkswell-stats__muted", text: t("insight.analysis.analyzing") });
    void this.analyze(results, project);
  }

  private async analyze(results: HTMLElement, project: Project): Promise<void> {
    const scenes: { title: string; text: string }[] = [];
    // The manuscript as it compiles: archived scenes are left out (#83).
    for (const scene of countedScenes(project)) {
      if (!scene.path) continue;
      const file = this.app.vault.getAbstractFileByPath(scene.path);
      if (file instanceof TFile) {
        scenes.push({ title: scene.title, text: await this.app.vault.cachedRead(file) });
      }
    }
    // Per-scene frontmatter strip, then join (see assembleManuscriptText).
    const { joined: text, scenes: bodies } = assembleManuscriptText(scenes);
    results.empty();

    if (!text.trim()) {
      results.createDiv({ cls: "inkswell-stats__muted", text: t("insight.analysis.noText") });
      return;
    }

    const r = readability(text);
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
    for (const f of wordFrequency(text, 20)) {
      chips.createSpan({ cls: "inkswell-chip", text: `${f.word} ${formatNumber(f.count)}` });
    }

    const echoSec = results.createDiv({ cls: "inkswell-stats__section" });
    echoSec.createEl("h4", { text: t("insight.analysis.echoes") });
    const echoes = findEchoes(text, 3, 2, 15);
    if (echoes.length === 0) {
      echoSec.createDiv({ cls: "inkswell-stats__muted", text: t("insight.analysis.noEchoes") });
    } else {
      for (const e of echoes) {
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
    const overall = compositionProfile(text);
    const pct = (r: number) => `${Math.round(r * 100)}%`;
    compSec.createDiv({
      cls: "inkswell-stats__row",
      text: t("insight.analysis.mix", {
        dialogue: pct(overall.ratios.dialogue),
        interiority: pct(overall.ratios.interiority),
        narration: pct(overall.ratios.narration),
      }),
    });
    const flagged = bodies
      .map((s) => ({ title: s.title, flags: compositionProfile(s.body).flags }))
      .filter((s) => s.flags.length > 0);
    if (flagged.length === 0) {
      compSec.createDiv({ cls: "inkswell-stats__muted", text: t("insight.analysis.noFlags") });
    } else {
      for (const s of flagged) {
        compSec.createDiv({ cls: "inkswell-stats__row", text: t("insight.analysis.sceneFlags", { title: s.title, flags: s.flags.join(" ") }) });
      }
    }
  }
}
