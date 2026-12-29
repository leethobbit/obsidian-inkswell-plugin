/**
 * Shared compile-config resolution. Both the Publish → Compile panel and the
 * "Compile the active project" command resolve a project's config through here,
 * so the two entry points can never diverge on steps, separator, output name, or
 * format. Pure (no Obsidian imports) — unit-testable.
 */

import { Project } from "../projects/types";
import { ChapterNumbering, readNumbering } from "./chapter-numbers";
import { BUILTIN_STEPS, clampLevel } from "./steps";
import {
  COMPILE_CONFIG_VERSION,
  CompileConfig,
  DEFAULT_COMPILE_CONFIG,
  OutputFormat,
} from "./types";

/**
 * Resolve a raw stored `inkswell.compile` value (untyped frontmatter) into a
 * usable config, or a fresh default seeded with `fallbackFormat` (the user's
 * `defaultCompileFormat` setting) when the project has never been configured.
 * Always returns a CLONE — never the caller's object — so mutating the result
 * (the compile panel does, and `updateCompile`'s mutator does) can corrupt
 * neither the ProjectStore's cached parse nor the stored frontmatter object.
 */
export function resolveCompileValue(
  saved: unknown,
  fallbackFormat: OutputFormat = "md"
): CompileConfig {
  if (
    saved &&
    typeof saved === "object" &&
    Array.isArray((saved as CompileConfig).sceneSteps)
  ) {
    return migrateCompileConfig(JSON.parse(JSON.stringify(saved)) as CompileConfig);
  }

  const config = JSON.parse(JSON.stringify(DEFAULT_COMPILE_CONFIG)) as CompileConfig;
  config.format = fallbackFormat;
  if (fallbackFormat === "pandoc") {
    config.pandoc = { to: "docx", extension: "docx", extraArgs: [] };
  }
  return config;
}

/**
 * Bring a saved config up to {@link COMPILE_CONFIG_VERSION}, IN PLACE. Each
 * version step runs at most once per stored config: the stamped `version` is
 * written back with the next panel edit, so a step a user then turns OFF stays
 * off — migration adds a new default only for configs that predate it.
 */
export function migrateCompileConfig(config: CompileConfig): CompileConfig {
  const from = typeof config.version === "number" ? config.version : 1;
  if (from < 2) {
    // v2: `flatten-links` becomes default-on. Slot it after the last of the
    // cleanup steps it belongs with, so the list keeps registry order.
    if (!config.sceneSteps.some((s) => s.id === "flatten-links")) {
      const cleanup = ["strip-frontmatter", "remove-comments", "remove-todos"];
      let at = 0;
      config.sceneSteps.forEach((s, i) => {
        if (cleanup.includes(s.id)) at = i + 1;
      });
      config.sceneSteps.splice(at, 0, { id: "flatten-links", options: {} });
    }
  }
  if (from < 3) {
    // v3: `html-align` becomes default-on. Slot it after the last of the
    // text-cleanup steps (a no-op outside Word/PDF, so it's safe everywhere).
    if (!config.sceneSteps.some((s) => s.id === "html-align")) {
      const before = ["strip-frontmatter", "remove-comments", "remove-todos", "flatten-links"];
      let at = 0;
      config.sceneSteps.forEach((s, i) => {
        if (before.includes(s.id)) at = i + 1;
      });
      config.sceneSteps.splice(at, 0, { id: "html-align", options: {} });
    }
  }
  config.version = COMPILE_CONFIG_VERSION;
  return config;
}

/** {@link resolveCompileValue} over a project's parsed data (panel/command entry). */
export function resolveCompileConfig(
  project: Project,
  fallbackFormat: OutputFormat = "md"
): CompileConfig {
  return resolveCompileValue(project.inkswell?.compile, fallbackFormat);
}

/**
 * The chapter numbering a project's compile applies, or null when it doesn't
 * group scenes into chapters or doesn't number them (#93). Write shows the same
 * numbers beside its chapters.
 */
export function compileNumbering(project: Project): ChapterNumbering | null {
  const step = resolveCompileConfig(project).sceneSteps.find((s) => s.id === "group-by-chapter");
  return step ? readNumbering(step.options ?? {}) : null;
}

/**
 * Scene steps that each emit a heading per scene/chapter. Enabling both stacks
 * two headings (e.g. "# One" then "# 01 - Scene title"), so they're mutually
 * exclusive — turning one on turns the others off.
 */
export const EXCLUSIVE_HEADING_STEPS = ["prepend-title", "group-by-chapter"];

/** The heading level a compile gives chapters, or undefined when no step adds headings. */
export function chapterHeadingLevel(config: CompileConfig): number | undefined {
  const step = config.sceneSteps.find((s) => EXCLUSIVE_HEADING_STEPS.includes(s.id));
  return step ? clampLevel(step.options?.level) : undefined;
}

/**
 * Toggle one step in a config's step list, IN PLACE (designed to run inside
 * `updateCompile`'s mutator, against the CURRENT stored config): applies the
 * heading-exclusivity rule, rebuilds the list in registry order (`orderedIds`),
 * preserves existing steps' options, and seeds defaults for newly-added
 * heading steps.
 */
export function applyStepToggle(
  config: CompileConfig,
  key: "sceneSteps" | "manuscriptSteps",
  orderedIds: readonly string[],
  stepId: string,
  enabled: boolean,
  defaults: { sceneHeadingLevel: number }
): void {
  const prevSteps = config[key];
  const included = new Set(prevSteps.map((s) => s.id));
  if (enabled) {
    included.add(stepId);
    if (EXCLUSIVE_HEADING_STEPS.includes(stepId)) {
      for (const other of EXCLUSIVE_HEADING_STEPS) {
        if (other !== stepId) included.delete(other);
      }
    }
  } else {
    included.delete(stepId);
  }
  config[key] = orderedIds
    .filter((id) => included.has(id))
    .map((id) => {
      const prev = prevSteps.find((c) => c.id === id);
      if (prev) return { id, options: prev.options ?? {} };
      if (id === "prepend-title") {
        return { id, options: { level: defaults.sceneHeadingLevel } };
      }
      if (id === "group-by-chapter") {
        return { id, options: { level: defaults.sceneHeadingLevel, sceneBreak: "* * *" } };
      }
      return { id, options: {} };
    });
}

/**
 * Turn one scene step on, IN PLACE, at its registry position: what the
 * pre-export check and the notice after a compile do for the writer. For a step
 * without options; one that adds headings goes through {@link applyStepToggle}.
 */
export function turnOnSceneStep(config: CompileConfig, stepId: string): void {
  if (config.sceneSteps.some((s) => s.id === stepId)) return;
  const order = BUILTIN_STEPS.map((s) => s.id);
  const at = config.sceneSteps.findIndex((s) => order.indexOf(s.id) > order.indexOf(stepId));
  config.sceneSteps.splice(at < 0 ? config.sceneSteps.length : at, 0, { id: stepId, options: {} });
}
