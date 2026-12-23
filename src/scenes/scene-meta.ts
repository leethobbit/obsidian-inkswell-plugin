/**
 * Per-scene metadata, stored as flat top-level frontmatter on each scene file
 * (NOT on the project index, NOT in the body). Field names match StoryLine's
 * scene fields where they overlap (`status`, `pov`, `subtitle`, `synopsis`,
 * `act`, `chapter`, `color`, `inactive`) for cross-tool compatibility.
 *
 * Writes go through `fileManager.processFrontMatter`, which edits frontmatter
 * without touching the scene's prose.
 */

import type { App, TFile } from "obsidian";
import { MessageKey, t } from "../i18n";
import { ListOverride, applyOverride } from "../lib/list-override";
import { writeFrontmatter } from "../lib/frontmatter";

export type SceneStatus =
  | "idea"
  | "outlined"
  | "draft"
  | "written"
  | "revised"
  | "final";

export const SCENE_STATUSES: SceneStatus[] = [
  "idea",
  "outlined",
  "draft",
  "written",
  "revised",
  "final",
];

export interface SceneMeta {
  status?: SceneStatus;
  pov?: string;
  synopsis?: string;
  subtitle?: string;
  act?: string;
  chapter?: string;
  /** Hex color tint, e.g. "#FF6B6B". */
  color?: string;
  /** Archived / excluded from compile + stats. */
  inactive?: boolean;
  /** Linked codex characters, as wikilink strings (e.g. "[[Anna]]"). */
  characters?: string[];
  /**
   * Linked codex locations, as wikilink strings. Frontmatter: ONE location is
   * written as a plain string (the pre-1.18 form, byte-identical), several as a
   * YAML list — the same string-or-list rule as `codex-project` (SCHEMA §B).
   */
  location?: string[];
  /** Plotlines this scene advances — plain titles matching `inkswell.plotlines`
   *  entries (like `act`/`chapter` strings, NOT wikilinks). */
  plotlines?: string[];
  /** Per-scene word-count target. */
  targetWords?: number;
  /** Free-form working notes (an outline to draft against, reminders). Multiline string. */
  notes?: string;
}

/** Every scene frontmatter key Inkswell's metadata form owns. */
export const FIELD_KEYS: (keyof SceneMeta)[] = [
  "status",
  "pov",
  "synopsis",
  "subtitle",
  "act",
  "chapter",
  "color",
  "inactive",
  "characters",
  "location",
  "plotlines",
  "targetWords",
  "notes",
];

/** Coerce an arbitrary frontmatter value to a known status, or undefined. */
export function coerceStatus(value: unknown): SceneStatus | undefined {
  return SCENE_STATUSES.includes(value as SceneStatus)
    ? (value as SceneStatus)
    : undefined;
}

// --- Status display (shipped labels + the writer's Customize overrides) ------
// The six STORED values are frozen (SCHEMA.md §B, cross-tool). What a writer
// may change per vault is display: label, visibility, order — via
// `settings.listOverrides["scene.status"]`. Render from these resolvers, never
// from SCENE_STATUSES directly (AGENTS.md gotcha 17).

export interface StatusDef {
  id: SceneStatus;
  label: string;
  hidden: boolean;
}

/** Catalog key for each status's shipped (UI) label, resolved at render time. */
const STATUS_LABEL_KEYS: Record<SceneStatus, MessageKey> = {
  idea: "scene.status.idea",
  outlined: "scene.status.outlined",
  draft: "scene.status.draft",
  written: "scene.status.written",
  revised: "scene.status.revised",
  final: "scene.status.final",
};

/**
 * The statuses as stable comparison data: ENGLISH title-cased labels, the
 * baseline the Customize override normalizer compares stored renames against.
 * Safe at import time (no catalog lookup). Not for display — use
 * {@link statusLabel} / {@link sceneStatuses}.
 */
export const SCENE_STATUS_ITEMS: readonly { id: SceneStatus; label: string }[] = SCENE_STATUSES.map((s) => ({
  id: s,
  label: s.charAt(0).toUpperCase() + s.slice(1),
}));

/** The shipped label for a status in the UI language (never stored). */
function shippedStatusLabel(status: SceneStatus): string {
  return t(STATUS_LABEL_KEYS[status]);
}

/** All six statuses in effective order, hidden ones flagged. */
export function sceneStatuses(override?: ListOverride): StatusDef[] {
  const shipped = SCENE_STATUSES.map((s) => ({ id: s, label: shippedStatusLabel(s) }));
  return applyOverride(shipped, override)
    .filter((i) => SCENE_STATUSES.includes(i.id as SceneStatus))
    .map((i) => ({ id: i.id as SceneStatus, label: i.label, hidden: i.hidden }));
}

/** The statuses a writer is offered (pickers, board columns, filters). */
export function visibleStatuses(override?: ListOverride): StatusDef[] {
  return sceneStatuses(override).filter((s) => !s.hidden);
}

/** Label for a status (for badges/dropdowns) — renamed per the override when given. */
export function statusLabel(status: SceneStatus, override?: ListOverride): string {
  if (!override?.labels) return shippedStatusLabel(status);
  return override.labels[status]?.trim() || shippedStatusLabel(status);
}

/**
 * Catalog key for each status's short badge (Write's scene list). Each
 * language picks its own, unique within the language: a label's first letter
 * collides in several (es Esquematizada/Escrita, zh 已…, #94).
 */
const STATUS_BADGE_KEYS: Record<SceneStatus, MessageKey> = {
  idea: "scene.status.badge.idea",
  outlined: "scene.status.badge.outlined",
  draft: "scene.status.badge.draft",
  written: "scene.status.badge.written",
  revised: "scene.status.badge.revised",
  final: "scene.status.badge.final",
};

/**
 * The short badge for a status: the UI language's own abbreviation, or, once
 * the writer renamed the status in Customize, the first character of that name.
 * Always pair it with {@link statusLabel} as the badge's accessible name.
 */
export function statusBadge(status: SceneStatus, override?: ListOverride): string {
  const renamed = override?.labels?.[status]?.trim();
  if (renamed) {
    const first = Array.from(renamed)[0];
    if (first) return first.toLocaleUpperCase();
  }
  return t(STATUS_BADGE_KEYS[status]);
}

/** The status new scenes get by default: `idea` unless the writer hid it. */
export function defaultNewSceneStatus(override?: ListOverride): SceneStatus | undefined {
  return sceneStatuses(override).some((s) => s.id === "idea" && !s.hidden) ? "idea" : undefined;
}

/** Read a scene's metadata from the metadata cache (flat fields are reliable). */
export function readSceneMeta(app: App, file: TFile): SceneMeta {
  const fm = app.metadataCache.getFileCache(file)?.frontmatter ?? {};
  const str = (v: unknown) =>
    v === undefined || v === null ? undefined : String(v);
  return {
    status: coerceStatus(fm["status"]),
    pov: str(fm["pov"]),
    synopsis: str(fm["synopsis"]),
    subtitle: str(fm["subtitle"]),
    act: str(fm["act"]),
    chapter: str(fm["chapter"]),
    color: str(fm["color"]),
    inactive: fm["inactive"] === true,
    characters: Array.isArray(fm["characters"])
      ? fm["characters"].filter((x: unknown): x is string => typeof x === "string")
      : typeof fm["characters"] === "string"
        ? [fm["characters"]]
        : undefined,
    location: Array.isArray(fm["location"])
      ? fm["location"].filter((x: unknown): x is string => typeof x === "string")
      : typeof fm["location"] === "string" && fm["location"]
        ? [fm["location"]]
        : undefined,
    plotlines: Array.isArray(fm["plotlines"])
      ? fm["plotlines"].filter((x: unknown): x is string => typeof x === "string")
      : typeof fm["plotlines"] === "string"
        ? [fm["plotlines"]]
        : undefined,
    targetWords: typeof fm["targetWords"] === "number" ? fm["targetWords"] : undefined,
    // Strings only: a non-text `notes` from another tool must never be
    // stringified into the editor and written back over the original.
    notes: typeof fm["notes"] === "string" ? fm["notes"] : undefined,
  };
}

// --- Inspector field layout (shipped order + the writer's Customize overrides) --
// Which metadata rows the Scene Inspector / Edit-scene dialog show, in what
// order, under what label — `settings.listOverrides["scene.fields"]`. Display
// only: hiding a field never touches the values scenes already store.

export type InspectorFieldId =
  | "status"
  | "subtitle"
  | "synopsis"
  | "pov"
  | "characters"
  | "location"
  | "structure"
  | "plotlines"
  | "targetWords"
  | "color"
  | "custom"
  | "notes"
  | "inactive";

/** Shipped order of the inspector fields, each with its label's catalog key. */
const INSPECTOR_FIELD_KEYS: readonly { id: InspectorFieldId; labelKey: MessageKey }[] = [
  { id: "status", labelKey: "scene.field.status" },
  { id: "subtitle", labelKey: "scene.field.subtitle" },
  { id: "synopsis", labelKey: "scene.field.synopsis" },
  { id: "pov", labelKey: "scene.field.pov" },
  { id: "characters", labelKey: "scene.field.characters" },
  { id: "location", labelKey: "scene.field.location" },
  { id: "structure", labelKey: "scene.field.structure" },
  { id: "plotlines", labelKey: "scene.field.plotlines" },
  { id: "targetWords", labelKey: "scene.field.targetWords" },
  { id: "color", labelKey: "scene.field.color" },
  // The writer's own fields (#52) as one movable block; their order within it
  // comes from the scene template's `scene-fields`.
  { id: "custom", labelKey: "scene.field.custom" },
  { id: "notes", labelKey: "scene.field.notes" },
  { id: "inactive", labelKey: "scene.field.inactive" },
];

/**
 * The shipped fields with their labels in the UI language, resolved per call
 * (never at import time: the catalog is picked in `onload`). Display only;
 * the ids are what the writer's overrides key on.
 */
export function shippedInspectorFields(): { id: InspectorFieldId; label: string }[] {
  return INSPECTOR_FIELD_KEYS.map((f) => ({ id: f.id, label: t(f.labelKey) }));
}

/**
 * Shipped fields as stable comparison data: their ENGLISH labels, the baseline
 * the Customize override normalizer compares stored renames against (a rename
 * equal to the shipped label is dropped). Kept English so a stored override
 * means the same thing in every UI language. Not for display — render from
 * {@link inspectorFields} / {@link shippedInspectorFields}.
 */
export const INSPECTOR_FIELDS: readonly { id: InspectorFieldId; label: string }[] = [
  { id: "status", label: "Status" }, // i18n-ignore: comparison data, not display
  { id: "subtitle", label: "Subtitle" }, // i18n-ignore: comparison data, not display
  { id: "synopsis", label: "Synopsis" }, // i18n-ignore: comparison data, not display
  { id: "pov", label: "POV" }, // i18n-ignore: comparison data, not display
  { id: "characters", label: "Characters" }, // i18n-ignore: comparison data, not display
  { id: "location", label: "Location" }, // i18n-ignore: comparison data, not display
  { id: "structure", label: "Act / Chapter" }, // i18n-ignore: comparison data, not display
  { id: "plotlines", label: "Plotlines" }, // i18n-ignore: comparison data, not display
  { id: "targetWords", label: "Target words" }, // i18n-ignore: comparison data, not display
  { id: "color", label: "Color" }, // i18n-ignore: comparison data, not display
  { id: "custom", label: "Your fields" }, // i18n-ignore: comparison data, not display
  { id: "notes", label: "Notes" }, // i18n-ignore: comparison data, not display
  { id: "inactive", label: "Archived" }, // i18n-ignore: comparison data, not display
];

export interface InspectorFieldDef {
  id: InspectorFieldId;
  label: string;
  hidden: boolean;
}

/** Every inspector field in effective order, hidden ones flagged. */
export function inspectorFields(override?: ListOverride): InspectorFieldDef[] {
  const known = new Set<string>(INSPECTOR_FIELD_KEYS.map((f) => f.id));
  return applyOverride(shippedInspectorFields(), override)
    .filter((i) => known.has(i.id))
    .map((i) => ({ id: i.id as InspectorFieldId, label: i.label, hidden: i.hidden }));
}

/**
 * Merge a metadata patch into a scene file's frontmatter. Empty/false/undefined
 * values clear the key so cleared fields don't linger. `defaults` fill keys the
 * file doesn't already have (and the patch doesn't set) — so a scene template's
 * own frontmatter wins over a default like `status: idea`.
 */
/** List keys whose ONE-item form is written as a plain string (pre-1.18 readers, byte-identical). */
const SINGLE_AS_STRING: ReadonlySet<string> = new Set(["location"]);

/** The frontmatter value for a list-typed key: `location` keeps one item as a plain string. */
function listValue(key: string, list: string[]): unknown {
  return SINGLE_AS_STRING.has(key) && list.length === 1 ? list[0] : list;
}

/**
 * Transform one of a scene's link-list keys (`characters` / `location` /
 * `plotlines`) against its CURRENT stored value, inside `processFrontMatter`.
 * Chip add / remove ops therefore compose — a chip added elsewhere (Plot-grid
 * drag, another Inspector) since this form rendered is never dropped by the
 * next chip edit. An emptied list deletes the key; a legacy single-string value
 * is folded into a one-element list on read (and `location` writes a single
 * item back as that string).
 */
export async function updateSceneList(
  app: App,
  file: TFile,
  /** `characters` / `location` / `plotlines`, or a writer-defined list/links field (#52). */
  key: string,
  transform: (current: string[]) => string[]
): Promise<void> {
  await writeFrontmatter(app, file, (fm: Record<string, unknown>) => {
    const raw = fm[key];
    const current = Array.isArray(raw)
      ? raw.filter((x: unknown): x is string => typeof x === "string")
      : typeof raw === "string" && raw
        ? [raw]
        : [];
    const next = transform(current);
    if (next.length === 0) delete fm[key];
    else fm[key] = listValue(key, next);
  });
}

export async function writeSceneMeta(
  app: App,
  file: TFile,
  patch: Partial<SceneMeta>,
  defaults?: Partial<SceneMeta>,
  /** Keys to delete in the same write (template-only keys on a new scene). */
  remove: readonly string[] = []
): Promise<void> {
  await writeFrontmatter(app, file, (fm: Record<string, unknown>) => {
    for (const key of remove) delete fm[key];
    for (const key of FIELD_KEYS) {
      if (!(key in patch)) continue;
      const value = patch[key];
      const empty =
        value === undefined ||
        value === null ||
        value === "" ||
        value === false ||
        (Array.isArray(value) && value.length === 0);
      if (empty) delete fm[key];
      else fm[key] = Array.isArray(value) ? listValue(key, value) : value;
    }
    if (defaults) {
      for (const key of FIELD_KEYS) {
        if (!(key in defaults) || key in patch || fm[key] !== undefined) continue;
        const value = defaults[key];
        if (value !== undefined) fm[key] = value;
      }
    }
  });
}
