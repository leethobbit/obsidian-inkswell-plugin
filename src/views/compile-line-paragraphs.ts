/**
 * The notice after a Word, PDF or EPUB compile that ran the writer's paragraphs
 * together (#104), with a button that turns the `line-paragraphs` step on for
 * the book and compiles again. Shared by Publish → Compile and the "Compile the
 * active project" command.
 */

import { Notice, TFile } from "obsidian";
import type InkswellPlugin from "../../main";
import { resolveCompileConfig, turnOnSceneStep } from "../compile/config";
import type { CompileResult } from "../compile/engine";
import { LINE_PARAGRAPHS_STEP } from "../compile/steps";
import type { CompileConfig } from "../compile/types";
import { t } from "../i18n";
import { tryFileOp } from "../lib/notify";
import { updateCompile } from "../projects/index-writer";
import type { Project } from "../projects/types";

/** Long enough to read it and reach the button. */
const NOTICE_MS = 20000;

export function offerLineParagraphs(
  plugin: InkswellPlugin,
  project: Project,
  result: CompileResult,
  compileAgain: (project: Project, config: CompileConfig) => Promise<void>
): void {
  const count = result.runTogether;
  if (!count) return;
  let notice: Notice | null = null;
  const body = createFragment((frag) => {
    frag.createDiv({ text: t("compile.runTogether.notice", { title: project.draft.title, count }) });
    const fix = frag.createEl("button", { cls: "inkswell-notice-action", text: t("compile.runTogether.fix") });
    fix.onclick = (ev) => {
      ev.preventDefault();
      notice?.hide();
      void turnOnAndCompile(plugin, project, compileAgain);
    };
  });
  notice = new Notice(body, NOTICE_MS);
}

async function turnOnAndCompile(
  plugin: InkswellPlugin,
  shown: Project,
  compileAgain: (project: Project, config: CompileConfig) => Promise<void>
): Promise<void> {
  // The book as it is now: it may have changed while the notice was up.
  const project = plugin.store.getProjects().find((p) => p.vaultPath === shown.vaultPath);
  const file = plugin.app.vault.getAbstractFileByPath(shown.vaultPath);
  if (!project || !(file instanceof TFile)) return;
  const fallback = plugin.settings.defaultCompileFormat;

  plugin.selfWrites.mark(file.path);
  const saved = await tryFileOp(async () => {
    await updateCompile(plugin.app, file, fallback, (cfg) => turnOnSceneStep(cfg, LINE_PARAGRAPHS_STEP));
    return true;
  }, t("compile.saveFailed"));
  if (!saved) return;

  // The store re-reads the index a moment later, so the same change goes on the config used right now.
  const config = resolveCompileConfig(project, fallback);
  turnOnSceneStep(config, LINE_PARAGRAPHS_STEP);
  await compileAgain(project, config);
}
