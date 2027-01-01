# Inkswell frontmatter schema (the 1.0 compatibility contract)

**Schema version: 1.0** — frozen at plugin `1.0.0`. This document is the authoritative list of every YAML frontmatter key Inkswell reads or writes. The keys below are a **stability promise**: a `1.x` release will not rename or repurpose them, so vaults built on Inkswell 1.0 stay readable. Additive changes (new optional keys) are allowed in `1.x`; renames or removals wait for a `2.0`.

## Core invariants

1. **Inkswell writes only frontmatter**, always via `writeFrontmatter` (`src/lib/frontmatter.ts`: Obsidian's `processFrontMatter` splice, except that a leading `---` pair that isn't a YAML mapping is prose, so a scene opening with a `---` divider gets a new block in front) — it never edits a scene's prose body. The *one* exception is the Write panel's editor, which edits the body but preserves frontmatter.
2. **Two namespaces, never mixed.** Longform-compatible data lives under the top-level `longform` key (so existing Longform projects load drop-in). All Inkswell-only project data lives under a separate top-level `inkswell` key. **Inkswell never writes inside `longform`.**
3. **Cleared = deleted.** When a field is emptied, Inkswell deletes the key rather than leaving an empty value, and prunes empty sub-objects (e.g. removing the last series field drops `inkswell.series` entirely).
4. **Three note types** carry frontmatter: the **project index note**, each **scene note**, and each **codex entity note**. Every key below is scoped to exactly one.
5. **Stable IDs.** Checkpoint, beat, checklist-task, and tracker-row identifiers are stable string constants. Stored data keys off them, so human-facing *labels* can be reworded freely without migrating anyone's frontmatter — but the **IDs themselves are part of this contract**.

---

## A. Project index note — `longform` (Longform-compatible)

Mirrors Longform's `Draft` shape. Inkswell reads and writes these so projects round-trip with Longform. Source: `src/projects/draft-serialization.ts`, `src/projects/types.ts`.

| Key | Type | Notes |
|-----|------|-------|
| `longform.format` | `"scenes" \| "single"` | Multi-scene or single-document project |
| `longform.title` | string | Only written when the title is authored in frontmatter |
| `longform.draftTitle` | string \| null | Distinguishes drafts of the same project |
| `longform.workflow` | string \| null | Named compile workflow; null = default |
| `longform.sceneFolder` | string | Folder (relative to index) holding scene files (`scenes` format) |
| `longform.scenes` | nested string array | Ordered scene list; nested arrays encode indent/nesting |
| `longform.ignoredFiles` | string[] | Files in the scene folder to ignore |
| `longform.sceneTemplate` | string \| null | Vault path of a template note applied to new scenes (`.md` optional). Resolution: this path first, else the vault-wide `<baseFolder>/Templates/Scene.md`, else the default empty scaffold. The note's frontmatter+body are copied (`{{title}}` substituted); Inkswell-seeded fields (e.g. a beat's synopsis) win over the template, and `status: idea` applies only when neither sets a status. Set via frontmatter; no picker UI yet. |

**Multiple drafts (non-normative).** Drafts of one story are separate index notes
that share the same `longform.title` and are distinguished by `draftTitle`; the
store groups them by `title` at runtime (`src/projects/stories.ts`). No new key is
involved — `title` + `draftTitle` already encode it (this is Longform's model).
"New draft" scaffolds the copy under `<storyFolder>/Drafts/<name>/` with its own
index note and `Scenes/` folder, but grouping is by frontmatter `title`, never by
folder, so any layout (including imported Longform drafts) groups correctly.

---

## B. Scene note — top-level scene metadata

Flat top-level keys on each scene file. Field names match StoryLine where they overlap for cross-tool compatibility. Source: `src/scenes/scene-meta.ts`.

| Key | Type | Allowed values / notes |
|-----|------|------------------------|
| `status` | enum | `idea` · `outlined` · `draft` · `written` · `revised` · `final`. The STORED values are only ever these six. Display (label, visibility, order) may be overridden per vault via `settings.listOverrides["scene.status"]` (§E.1) — a hidden status is still read; the app never writes one. |
| `pov` | string | POV character (free text; datalist suggests codex characters) |
| `synopsis` | string | One-line scene summary |
| `subtitle` | string | Secondary scene title |
| `act` | string | Act label (free-form; drives Board/compile grouping) |
| `chapter` | string | Chapter label (free-form; drives compile group-by-chapter) |
| `color` | string | Hex tint, e.g. `#FF6B6B` |
| `inactive` | boolean | `true` = archived; excluded from compile + stats (every count and total), still listed dimmed |
| `characters` | string[] | Linked codex characters as wikilinks, e.g. `["[[Anna]]"]` |
| `location` | wikilink \| wikilink[] | Linked codex location(s). Since 1.18 a scene may link **several** (a YAML list of wikilinks); one location is always written as the plain string (byte-identical to pre-1.18 output). Readers fold a string into a one-element list; pre-1.18 readers treat a list as unset. |
| `plotlines` | string[] | Plotlines this scene advances — plain titles matching `inkswell.plotlines` entries (like `act`/`chapter` strings, NOT wikilinks) |
| `targetWords` | number | Per-scene word-count target |
| `notes` | string (multiline) | Free-form working notes shown in the Scene Inspector (since 1.19) — e.g. an outline to draft against. Only a string is read or written; a non-text `notes` value from another tool is left untouched and the field is shown disabled. |
| `posted` | `YYYY-MM-DD` | Serial stories (since 1.29): the day this scene went up publicly. A release unit (a chapter run, or a scene with no chapter) is posted when all its counted scenes are; its date is the latest of theirs. Read with `normalizeDate` (an ISO date-time keeps its date); any other value reads as not posted and is replaced on the next post. Written by the scene menus' **Mark as posted** (today), **Mark everything up to here as posted…** (a chosen date; already-posted scenes keep theirs) and removed by **Mark as not posted**. Source: `src/serial/posted.ts`. |
| `postedHash` | string | The body's fingerprint at the last post or **Mark as updated** (`<length>:<cyrb53 base 36>` of the body with frontmatter stripped, line endings as `\n`, edge whitespace trimmed; `postedFingerprint`). A different current body = "Edited since posting". Frontmatter never counts, so posting itself and plugins that stamp `updated` don't trip it. Absent with a `posted` date (set by hand) = nothing to compare; the next post fills it. New draft byte-copies `posted`/`postedHash` into the copy, where the fingerprint then flags edits. |
| *writer-defined* | per its kind | **Your own scene fields** (since 1.20, #52): any key listed in the vault-wide scene template note's `scene-fields` (Customize → Scene inspector fields → Your fields). Same format as a codex template's `codex-fields`: an ordered map of `key → type hint` or `{type, label}`, with kinds `text` · `textarea` · `number` · `date` (since 1.21, #59) · `list` · `links[:type][:labeled]` · `link[:type]` (no `image`). Values use the codex encoding (links as `"[[Name]]"` strings/lists). Shown only in the Scene Inspector; Board, Grid, compile and the story bible ignore them. Removing a definition never deletes stored values. Reserved (never a custom key): every key above, `postedEarly` (kept for a later version), the `rev*` audit keys, `scene-fields`, `codex-fields`, `codex*`, `aliases`, `tags`, `cssclasses`. `scene-fields` itself lives only on the template note and is stripped from new scenes. Source: `src/scenes/scene-fields.ts`. |

### Scene note — `rev*` revision-audit keys

Top-level keys written by the Revise → Audit toolkit. Source: `src/revisions/audit-meta.ts`.

| Key | Type | Notes |
|-----|------|-------|
| `revScene` | map of `checkpointId → true` | Per-scene checkpoint state (only ticked checks stored). The id is a shipped `SceneCheckId` (below) or a custom `sc-…` id from `settings.listOverrides["audit.scene"].added` (§E.1). Unknown/stale ids are preserved and ignored, never deleted. |
| `revSceneNote` | string | Freeform revision note for the scene |
| `revPurpose` | string | Lift-out test: "if removed, what breaks?" |
| `revVerdict` | enum | `keep` · `cut` · `merge` |
| `revOpening` | enum | `action` · `dialogue` · `thought` · `reflection` · `unknown` (manual override of the heuristic) |
| `revArc` | list of `{character, internal?, external?}` | Per-character arc snapshots; `character` is a wikilink (rename-safe) |

**Scene checkpoint IDs (14):** `startsRight` `described` `goalConflict` `shift` `purpose` `structure` `tension` `paced` `researched` `endsUncertain` `transitions` `narratorSwitch` `perspective` `consistent`

---

## C. Project index note — `inkswell` (Inkswell-only)

A single nested object under `inkswell`. All sub-keys optional. Source: `src/projects/types.ts`, `src/projects/index-writer.ts`.

### `inkswell.compile` — compile/export config
`sceneSteps` / `manuscriptSteps` (ordered `{id, options}` step lists; since 1.34 the scene step `line-paragraphs` (no options; off by default, never added by migration) makes every line its own paragraph in the output, source `src/compile/line-paragraphs.ts`; the `group-by-chapter` step's options: `level` (heading level) · `sceneBreak` (string) · since 1.31 `number` (`digits` · `words` · `roman`; absent = chapters aren't numbered) · `numberFormat` (string with `{n}` and `{title}`; absent = `Chapter {n}: {title}`) · `unnumbered` (string list of chapter names that take no number, matched at the start of the name; absent = `Prologue`, `Epilogue`, `Interlude`; `[]` = number every chapter). Source: `src/compile/chapter-numbers.ts`) · `separator` (string) · `targetBasename` (string, default `manuscript`) · `format` (`md` · `html` · `docx` · `epub` · `pandoc`; `docx` since 1.25, `epub` since 1.36) · `pandoc` (`{to, extension, extraArgs}`, when `format: pandoc`) · `docx` (since 1.25, built-in Word options, all optional, kept when the format changes): `font` (`times` default · `courier`) · `paper` (`letter` default · `a4`) · `byline` (string; default = the writer's `authorName` setting) · `surname` (string; default = the byline's last word) · `titlePage` / `endMarker` (only `false` is ever written; absent = on) · `epub` (since 1.36, built-in EPUB options, kept when the format changes): `language` (BCP 47 code; absent = the language Obsidian is in). The e-book's author is `docx.byline`, its cover `overview.cover`. The writer's legal name and contact block are device-synced *settings* (`authorName`, `authorContact` in data.json), not frontmatter. Source: `src/compile/docx/`, `src/compile/epub/`, `src/compile/types.ts` (`DocxConfig`, `EpubConfig`).

### `inkswell.goals` — targets & pace
`target` (number) · `deadline` (string `YYYY-MM-DD`) · `daysPerWeek` (number 1–7, default 7). **Story-level** — see the note under `overview`.

### `inkswell.overview` — novel-level planning (Plan → Overview)
Short, single-line planning fields: `logline` · `theme` · `genre` · `audience` (all strings) · `planningNote` (string, vault path) · `cover` (string, vault path to the cover image). Long-form planning prose does **not** live in frontmatter — it lives in the **planning note** (see below), and `planningNote` records that note's path once created. `cover` is shown on the Home focused-project hero card; an uploaded cover is copied into the project folder under a free name (`cover.<ext>`, else `cover 1.<ext>`…, never over an existing file), a picked image is referenced in place. `coverUploaded` (string, vault path; since 1.33.3) records the file Inkswell created by an upload: it is the ONLY cover file Inkswell may trash (on Remove, or when a later upload replaces it), and only while it equals `cover`. A cover without it (picked, or uploaded before 1.33.3) is only ever unlinked. **Rename project** remaps both.

**Story-level, not per-draft:** `overview`, `goals`, `publishing`, and `series` (and `archived`, `form` and `serial`, which are additionally written to every draft — see their entries) describe the *book*, so they're shared across all drafts of a story. They are read from and written to the story's **base draft** (the draft whose folder is an ancestor of its siblings — the copy origin; when several qualify, or none does, the first by path compared folder by folder without `.md`, so an index comes before any copy a sync tool names after it, like `Index 2` or `Index (Conflicted copy …)`), regardless of which draft is focused. A byte-copied new draft may carry an inherited stale copy in its own frontmatter; it's inert (never read). **Delete draft** on the base hands the base's current story-level keys to the draft that takes over (a key the base lacks is removed from it), sets its `overview.planningNote` to the book's planning note, and re-keys codex `codex-project`/`codex-pinned` values naming the deleted index to it (`planBaseHandover`, `src/projects/draft-plan.ts`); an index deleted outside Inkswell still leaves the next base's stale copy in charge. **Known drift (per-draft on purpose, for now):** `beats`, `plotlines`, `arcs`, `styleSheet`, `arcTracked`, and `revisions` are byte-copied into a new draft and edited independently per draft — a restructure pass legitimately wants its own beat sheet/columns, but be aware edits in one draft don't appear in its siblings.

**The planning note** is an ordinary vault note (default `"<Title> — Plan.md"`, sibling of the index) holding the synopsis and outline prose under stable app-managed H2 sections: `## Synopsis` · `## Plot groundwork` · `## Act I` · `## Act II` · `## Act III`. It carries **no** `longform` key (so the store never mistakes it for a project) and is prose-only — outside this frontmatter contract, but listed here because `overview.planningNote` points at it. Source: `src/plan/planning-note.ts`, `src/plan/overview-panel.ts`. `planningNote` is a plain path (not a link), so Obsidian never rewrites it on a manual move — readers resolve it via `findPlanningNote` (stored path → default sibling → lone `* — Plan.md` sibling) and heal the pointer; **Rename project** (`src/projects/rename-plan.ts`) remaps it, `cover`, and `longform.sceneTemplate` explicitly.

### `inkswell.draftCreated` — draft creation timestamp
ISO 8601 string, stamped when a draft is created via **New draft** (a draft's own file ctime is unreliable). Absent on drafts that predate this field or were imported — treat absence as "unknown", not "day zero". Used for the order and the draft-age column in the Track → Drafts comparison, where unknown counts as oldest (`draftsOldestFirst`, `src/projects/stories.ts`). 1.4.0 to 1.36.0 also stamped the original on a book's first split, moments AFTER its copy: on a draft New draft didn't make, a stamp up to 10 minutes later than another draft's is read as unknown, and is not rewritten (#115).

### `inkswell.imported` — made by the manuscript importer
`{from, source, started, at}`: `from` is `"docx"` or `"md"` (a .txt source counts as `"md"`); `source` is the imported file's name (a name only, never a path: a stored path goes stale, gotcha 14); `started` and `at` are when the run started and finished writing its notes, local time with the UTC offset, `YYYY-MM-DDTHH:mm±HH:mm` (readers also accept a trailing `Z` or no offset, read as local time). Written once, in the index note's single `create` (the index is the import's last file, so its presence marks a finished import); never updated. Read by **Remove this import** (`src/import/remove-import.ts`): offered only while this key is present and parses (`from`, `started` and `at`) and the story has one draft; it trashes the index, the scenes the index lists, `<book>/Images/` and `<book>/Import notes.md`, except that any of those whose mtime is outside `started` − 2 minutes … `at` + 2 minutes (edited since, or an older note the writer moved in) is kept unless ticked (creation times are not read: sync tools rewrite them). Read leniently (`parseImported`, `src/import/imported.ts`). On the imported index only: New draft drops it from the copy. Deleting the key turns Remove off for that book.

### `inkswell.nextUp` — Write's "Next up" breadcrumb
Optional string: the note-to-next-session shown at the top of Write. Per draft (byte-copied into a new draft). Absent/empty = no note. Before 1.19 it lived device-locally in data.json (`writingLog.nextUp`); that value is still shown as a fallback until the first save, which moves it here. Source: `src/views/write-panel.ts`, writer `updateNextUp`.

### `inkswell.series` — series membership
`name` (string; books sharing a name form one series) · `order` (number ≥ 0; may be fractional, e.g. `0` for a prequel or `1.5` for a novella — sorted numerically). A series is implicit — there is no series note. **Rename series** (`src/series/series-ops.ts`) rewrites `name` on every draft carrying the old name (sibling drafts byte-copy the tag) and every codex note's `codex-series`; **Reorder books** rewrites `order` as 1..n across the series; a book joining a series defaults to `floor(max(order)) + 1`.

### `inkswell.archived` — hidden from Home (since 1.22)
Optional boolean; only `true` is ever written, and unarchiving **deletes** the key (anything other than a strict `true` reads as live). Archive is *out of sight only*: the story leaves Home's shelves (a fully archived series moves to the collapsed Archived section; a partially archived one keeps its archived books in place, dimmed — or, with the display setting `hideArchivedInSeries` (data.json, not frontmatter), they leave the series shelf and series strip and sit under the series name in Archived) and the project picker, entries scoped only to archived books leave the Codex "All projects" list, and Track's "Project targets" skip it — while goals, writing history, compile, search, codex scope and "Appears in" all still see the book. Not the same as scene `inactive` ("archived" scenes), which **excludes** a scene from compile and stats. **Story-level, but written to EVERY draft** (the exception to the base-draft-only rule above): read off the base draft (`storyArchived`, `src/projects/stories.ts`), while every draft carries the flag so a new byte-copied draft is born with the right state and a stale sibling can't flip it if the base is deleted. Two unrelated projects sharing one `longform.title` are one story and archive together. Writer `writeArchived`; actions `src/projects/archive-actions.ts`.

### `inkswell.form` — the story's form (since 1.29)
Optional string: `"serial"` (a story posted chapter by chapter while it's written: web novels, fanfic in progress), or **absent for a novel**. Only `"serial"` is recognized; any other value (a typo, or a form a later version adds such as `"short"`) reads as a novel and is left alone until the writer switches form. A form is a **preset**: it only gates rendering and sets defaults, never data, so switching back and forth loses nothing (serial adds release tracking and hides nothing). Switching to novel **deletes** the key. **Story-level, written to EVERY draft and read off the base draft**, the `archived` rule (`storyForm`, `src/serial/form.ts`). Set in **New project** and from either project menu (**Change form to serial / novel**). Writer `writeForm`; actions `src/serial/story-actions.ts`.

### `inkswell.serial` — a serial's settings (since 1.29)
`status` (`ongoing` · `complete` · `hiatus`; maps to AO3's complete flag) · `schedule` (`{days: string[], perDay?: number}`: `days` are lowercase English `mon`…`sun` keys, stored in week order; `perDay` = chapters per release day, absent = 1) · `bufferFrom` (a scene status: the lowest status that counts a chapter as ready for the buffer; absent = `written`) · `plannedChapters` (positive integer, the planned total shown AO3-style as "12/30"; absent = "12/?"). Every field is optional and read leniently (`parseSerial`, `src/serial/settings.ts`): a value that doesn't parse is ignored, never rewritten. Kept when the form switches back to novel. Written field by field against the current block (`updateSerial`, a delta writer: unknown fields survive, an emptied block deletes the key). **Story-level, the `form` rule** (every draft, read off the base).

### `inkswell.beats` — beat sheet
`template` (a built-in id: `save-the-cat` · `three-act` · `heros-journey` · `seven-point` · `story-circle` · `romancing-the-beat` · `twenty-seven-chapter` · `ten-point` — **or** a user-defined custom-template slug, see below) · `assignments` (map of `beatId → {scenes?: string[], note?: string, done?: boolean}`).

The built-in `ten-point` beat ids (`point-1` … `point-10`) join the stable-ID contract (invariant 5). **Custom beat templates** (Settings → Beat sheet templates) are persisted in the plugin's local `data.json` as `settings.customBeatTemplates` (`{id, name, beats: [{id, name, blurb, position}]}`; normalized on load by `normalizeCustomBeatTemplates` in `src/outliner/custom-templates.ts`). A `template` value that matches **no** known template (deleted custom, or `data.json` didn't travel with the vault) is **never remapped or dropped** — the Beats panel renders a degraded sheet synthesized from the assignment keys, with every note editable, until the template is re-created or another is picked. Deleting a custom template touches no notes.

### `inkswell.acts` / `inkswell.chapters` — the Act › Chapter › Scene outline
`inkswell.acts`: ordered `[{id, title}]`. `inkswell.chapters`: ordered `[{id, title, actId?, targetWords?, firstScene?}]`, where `actId` links a chapter to its act (the explicit chapter→act relationship; absent = act-less) and `firstScene` (since 1.21) is the title of the scene that opens the chapter.

**A chapter is a run of consecutive scenes, not every scene with its title** (1.21, #58), so two chapters may share a name (chapters named after their POV character). A new chapter starts where a scene's `chapter` string changes, or at a scene some entry names as its `firstScene` (when that scene's `chapter` equals the entry's `title`) — that's what keeps two same-named chapters apart even side by side. Runs pair with entries by anchor first, then by title in array order (so projects saved before `firstScene` existed read exactly as before); unclaimed entries are planned (empty) chapters. An anchor whose scene was deleted or relabelled is ignored. Inkswell writes `firstScene` for every populated chapter and keeps it current on scene rename/removal. A run with no entry gets a derived id `c:<title>` (`c:<title>~2`… for later runs of the same title; an emptied `~n` chapter is dropped on the next outline save).

These arrays are the **authoritative structure** (edited in Plan → **Outline**). The scene `act`/`chapter` strings and the `longform.scenes` order are **derived output Inkswell writes** from the tree: a scene's `chapter` = its chapter's title, its `act` = that chapter's act title (blank when loose/unassigned), and the scene list follows the outline's reading order. **An edit moves only what it names** (since 1.33.4, #102): act-less chapters and chapterless scenes keep their place in the manuscript, wherever that is, and a rename, a target or a delete never reorders anything. (Before 1.33.4 every outline write put act-less chapters after the last act, and chapterless scenes after those.) `inkswell.chapters` is written in that same reading order, act-less chapters included, and that is what places a **planned** chapter: after the populated chapters listed before it, ahead of the ones listed after it. A chapter outside the acts needs no key for its position. This keeps chapters contiguous and Longform/StoryLine compatible (the scene strings still exist; the flat indented scene list is still valid). `id` is a stable string minted at creation so config/`actId` survive a rename. **Backward-compatible:** if the arrays are absent/partial, the outline is reconstructed from the scene strings (chapters adopted, a chapter's act inferred from its scenes' `act`), so pre-existing projects open with their current structure intact. Managed per **draft**, unlike story-level `overview`/`goals`.

### `inkswell.arcs` — a serial's arcs (since 1.33)
Ordered `[{id, title, firstScene?, summary?, targetChapters?}]` (Plan → **Runway** and **Overview** for a serial, and the scene menus' **Start a new arc here…**). An arc is a contiguous range of release units (§B `posted`): it starts at the unit holding the scene titled `firstScene` and runs until the next arc's start, so a chapter added at the end joins the last arc and no scene note is ever written. Arcs order by where they start, not by array order; two arcs naming one unit → the earlier entry keeps it. No `firstScene` = a **planned** arc (no chapters yet); a `firstScene` naming no scene shows as planned with a warning; an archived anchor starts the arc at the next counted unit, unless another arc starts there or in between (then every chapter of it is archived and it shows as planned). `summary` is one line; `targetChapters` a positive integer. No status is stored: planned / in progress / complete is derived from posting state. Read leniently (`parseArcs`, `src/serial/arcs.ts`: an entry without `id` or `title` is skipped but kept on write; unknown fields survive); written with `updateArcs` against the current list. `firstScene` follows a scene rename and passes to the next scene when its scene leaves the manuscript, like chapter anchors; when the next scene starts another arc, it is removed instead (the arc is planned again). A reorder leaves arcs where they are: every chapter that wasn't moved keeps its arc, so an arc whose first chapter was moved gets the next one as `firstScene`, or none if it has no other (`settleArcs`, `src/serial/reorder.ts`). **Per draft**, like `chapters` (byte-copied into a new draft, then independent). Not read for novels.

### `inkswell.plotlines` — the Plot Grid columns
Ordered `[{id, title, color?, status?, payoff?}]` (edited in Plan → **Grid**; for a serial, `status` and `payoff` in Plan → **Threads**, since 1.33: `status` `resolved` · `dropped`, absent or any other value = open; `payoff` one line on where the thread pays off; every edit keeps fields it doesn't change). Array order = column order. Like acts/chapters, membership is by **title**: a scene joins a plotline via its `plotlines` string array, and the grid's cells derive entirely from scene data. `id` is a stable string minted at creation so `color` survives a rename (renaming a plotline rewrites every member scene's tag). Scene tags with no matching entry render as orphan "ghost" columns — adoptable, never silently dropped.

### `inkswell.revisions` — invisible-revision decision log
Array of `{id, text, scene: string|null, status, created, type?, priority?}`.
- `status`: `pending` · `applied`
- `type`: `continuity` (default if absent) · `plot-hole` · `rewrite` · `character` · `research` · `new-scene` · `marker` — `research` and `new-scene` are **legacy as of 1.8**: still read, displayed, filtered, and preserved on edit, but no longer offered when logging a new decision (that work is directed to `[RESEARCH: ]` / `[SCENE: ]` prose markers). `marker` (1.27) is written only by a to-do marker's **Move to log** action: the marker is removed from the scene and logged here as `applied`, its text (brackets dropped) as `text`, its scene as `scene`. Never offered when logging by hand; an older Inkswell shows the raw id as the label.
- `priority`: `low` · `med` · `high` — **legacy as of 1.8**: still read, displayed as a badge, and preserved on edit, but no longer offered when logging a decision (a rank never changes behavior in a prose-order revision pass)

### `inkswell.revisionChecklist` — project Story/Chapter/Page checklists
`story` and `page`, each a map of `checkpointId → {done?: boolean, note?: string}`; `chapter` (since 1.25) maps a **chapter id** (the `inkswell.chapters` entry's `id`, or the `c:<title>` id derived for an unconfigured chapter) to the same per-checkpoint map. Ticking a check on an unconfigured chapter also stores its `{id, title, firstScene}` entry in `inkswell.chapters`, so the ticks stay with that chapter; a deleted chapter's state is preserved and ignored. Ids are the shipped ones below or custom ids from `settings.listOverrides` (`st-…` for story, `pr-…` for page items; custom page groups are `pg-…`, §E.1); unknown ids are preserved and ignored.
- **Chapter IDs (10):** `earnsPlace` `hook` `conflict` `advancesPlot` `developsCharacter` `storyQuestion` `setupPayoff` `tension` `paced` `endsPull` (custom: `ch-…`)
- **Story IDs (18):** `structure` `startsRight` `reveals` `heroGoals` `conflict` `stakes` `tension` `believable` `researched` `backstory` `heroComplex` `heroTransforms` `sideCharsPurpose` `sideCharsMemorable` `subplots` `worldFleshed` `worldImmersive` `consistent`
- **Page IDs (32),** grouped: *necessity* (`telling` `overDescribing` `preempting` `internalQuestions` `adverbs`) · *paragraphs* (`repetitiveStructure` `overChoreographed` `purpleProse` `overusedMetaphor` `passiveVoice`) · *dialogue* (`tagOverload` `repetitiveDialogue` `flashyTags` `dialogueAdverbs` `unrealisticDialogue` `unnecessaryDialogue` `disjointedDialogue`) · *words* (`overusedWords` `echoes` `redundantWords` `intensifiers` `mitigators` `filterWords` `weakWords` `nonSpecificWords` `cliches` `researchWords`) · *consistency* (`namesConsistent` `descriptionsConsistent` `actionsConsistent` `referencesConsistent` `formattingConsistent`)

### `inkswell.arcTracked` — tracked characters
`string[]` of character wikilinks (rename-safe) shown in the arc grid.

### `inkswell.styleSheet` — consistency style sheet
`entries`: array of `{id, canonical, variants: string[], kind, note?}`.
- `kind`: `spelling` · `name` · `term` · `number` · `format`

### `inkswell.publishing` — self-publishing manager
Persisted with a deep-merge so sibling `inkswell` keys are never clobbered. Sub-objects:
- **`checklist`** — `{phaseId: {taskId: {done?, date?, notes?}}}`. Shipped phases/tasks (source of truth: `src/publishing/checklist-def.ts`): `writing`(draft) · `editing`(selfEdit, critique, beta, preflight, hireEditor, incorporate) · `foundational`(genre, targetReader, authorName, business, budget) · `building`(metadata, formats, frontMatter, backMatter) · `cover`(…) · `formatting`(…) · `prepare`(…) · `publishing`(accounts, upload, proof, approve, submit) · `marketingFoundations`(…) · `marketing`(…). Custom phases (`pg-…`) and tasks (`pt-…`) from `settings.listOverrides.publishing` (§E.1) store state under the same shape; unknown ids are preserved and ignored.
- **`metadata`** — `title` `subtitle` `seriesTitle` `tagline` `blurb` `genre` `subgenres[]` `targetReader` `keywords[]` `categories{main?, sub?[]}` `kuExclusive` `formats{ebook?, paperback?, hardcover?}` where each format is `{enabled?, price?, isbn?}`.
- **`launch`** — `releaseDate` · `preorder` (bool) · `strategy` (`short` · `medium` · `long`) · `milestones` (`{label: {done?, date?}}`).
- **`budget`** — `items[]` of `{id, label, category: need|want, estimate?, actual?}`.
- **`cover`** — `plan?` · `comps[]` of `{id, title, note?, done?}`.
- **`marketing`** — `items[]` of `{id, strategy, date?, budget?, result?, done?}`.
- **`arcs`** — `readers[]` of `{id, name, contact?, sent?, reviewed?, note?}`.

---

## D. Codex entity note

Source: `src/codex/codex-store.ts`, `src/codex/profile-schema.ts`, `src/codex/codex-profile.ts`.

| Key | Type | Notes |
|-----|------|-------|
| `codex` | string | Category / discovery marker: a built-in id (`character` · `location` · `world` · `faction` · `item` · `event` · `concept`) or a user-defined custom-type slug (`/^[a-z][a-z0-9-]*$/`) |
| `aliases` | string[] | Obsidian-native; used by mention auto-detect |
| `parent` | wikilink | Parent entity. For a **location** (shipped label "Inside", since 1.23, #66) it names the place it sits inside: a world **or another location**, so places nest (World › Region › City). The hierarchy is derived from this one key, never stored twice; names match case-insensitively; a loop (A inside B inside A) is ignored and both show top-level. Existing world-only values read unchanged. Source: `src/codex/places.ts`. |
| `image` | string | Vault path to an image shown as the entry's portrait in the Codex panel (since 1.15). Written as a plain path; `[[img.png]]`, `![[img.png]]`, and `![alt](img.png)` are also accepted on read and resolve relative to the entry like any Obsidian link. Uploads land where Obsidian's "Default location for new attachments" points; removing only clears the key, never the file. |
| `codex-series` | string | Scope: visible only to books whose `inkswell.series.name` matches. Wins over `codex-project`. |
| `codex-project` | wikilink \| wikilink[] | Scope: visible to the whole STORY whose index note this links to — the link may name any draft of the story (new writes always name the base draft). A book is named by its index-note **basename** (`[[Novel]]`); since 1.18, when another story's index note shares that basename (Longform's `Index.md` habit), new writes use the index **path without `.md`** (`[[Books/B/Index]]`) so the books stay distinct. Readers accept both forms, case-insensitively; a legacy bare basename shared by several books keeps matching all of them (`bookMatches` / `projectKey`, `src/codex/codex-scope.ts`). Since 1.17 it may also be a **list** of such links: the entity is visible to every listed story (a character in books 2 and 3 of a series, but not the rest). One book is always written as the plain link (byte-identical to 1.16 output); two or more as a YAML list. Pre-1.17 readers treat a list as global. |
| `codex-pinned` | wikilink[] | Since 1.24 (#70): the books the entry is **pinned** in. Each link names a book exactly as `codex-project` does (basename or path form, any draft of the story, case-insensitive; new writes name the base draft via `projectKey`). In a pinned book the entry lists first in its Codex type group (by `codex-order`, then A–Z, within the pinned and the unpinned runs; in the Locations tree, first among its neighbours), in the Codex panel and the Codex companion alike (the companion since 1.34), and first among equal matches in Write's `[[` link completion. Per book, not per entry: a series character can be pinned in book 1 and not in book 3. Always written as a YAML list (one book too); the last unpin removes the key. Written only by the Codex row menu (**Pin in this book** / **Unpin from this book**) as a delta inside `writeFrontmatter` (`updateEntityPins`), so another book's pin is never dropped; **Rename project** remaps it with scope. Independent of scope: pinning never changes where an entry is visible. Source: `src/codex/codex-list.ts`. |
| `codex-order` | number | Since 1.34 (#101): the entry's place in the Codex lists. Any finite number, low first; a quoted number reads as a number; anything else (text, blank, a list) reads as unset and is left alone until the order is set in the app. Every Codex list uses one order: **pinned in this book → `codex-order`, low first → no number → A–Z within ties**, so entries sharing a number form a tier (1 = protagonist, 2 = supporting cast). In the Locations tree it orders neighbours and never lifts a place out of its container; “Places inside” chips use it without the pins. One number per entry, **not per book** (pins are the per-book tool). Look up in Codex stays A–Z, and `[[` completion uses pins only. Written as a bare YAML number by the Codex row menu (**Set order…**, `updateEntityOrder`); an empty box removes the key. Source: `orderEntries` in `src/codex/codex-list.ts`. |

**Scope** (`codex-series` / `codex-project`): at most one is set. Neither = **global** (shared across every project — the default and back-compatible state). An entity is visible from a book when it is global, its `codex-project` names **any draft of that book's story** (for any of its listed books) (the codex describes the story, not one draft), or its `codex-series` is that book's series. New entries inherit the active project's scope (its series if any, else the story's **base draft**); a legacy value naming a non-base draft keeps working and is normalized the next time the user re-picks the scope in the dropdown. Note the story rule's blast radius: two unrelated projects sharing one `longform.title` are one story everywhere (cover, goals, publishing) — the codex now follows the same rule. Resolution + visibility logic: `src/codex/codex-scope.ts`.

**Template-introduced keys.** When a codex template note (`<baseFolder>/Templates/<Label>.md`) is present, new entries are scaffolded from it, so a note may carry additional **user-authored** frontmatter — most commonly Obsidian-native `tags` — that Inkswell preserves but does not manage or read. On creation Inkswell force-sets `codex` and scope over whatever the template declared, and strips `codex-fields` (below); everything else is the user's. Source: `src/codex/codex-template.ts`, `createEntity` in `src/codex/codex-store.ts`.

Per-category profile fields are flat top-level keys, written by the profile editor. Every shipped set (and the generic one) starts `aliases`, `image`, then: **Character:** `role` `function` `memorableTrait` `age` `gender` `occupation` `traits` `motivation` `flaw` `appearance` `backstory` `arc` `relationships[]`. **Location:** `type` `parent` `region` `climate` `population` `atmosphere` `significance` `history`. **World:** `geography` `culture` `politics` `magicTech` `religion` `economy` `history`. **Faction:** `type` `leadership[]` `size` `territory[]` `goal` `allies[]` `enemies[]`. **Item:** `type` `owner` `significance`. **Event:** `date` `participants[]` `outcome`. **Concept:** `type` `rules` `limitations` `significance`. (Fields ending `[]` are wikilink arrays; the rest are strings.) A **labeled** link array — the built-in `relationships[]`, or any `links:…:labeled` template field (D.1) — may carry a per-link label in the wikilink **alias** slot: `[[Anna|sister]]`. The target is still the entity name (`linkTarget` strips the alias), so scope, mention detection, and "Appears in" are unaffected; an unlabeled `[[Anna]]` in the same array is fine. No separate key is written (since 1.15).

### D.1 Codex template note — `codex-fields` (since 1.15)

A key read from the type's **template note only** (`<baseFolder>/Templates/<Label>.md`), never from entity notes (`createEntity` deletes it from the scaffold). When present and non-empty it **replaces** the shipped field list for that type in the Codex panel: `aliases` always first, then the listed keys in order. Absent/empty/unparseable → the shipped list above (so templates generated before 1.15 change nothing).

| Shape | Example | Meaning |
|-------|---------|---------|
| list of keys | `codex-fields: [species, birthday, motivation]` | each key a field; type inferred |
| key → type map | `codex-fields: {species: text, history: textarea, allies: "links:faction", home: "link:location"}` | explicit types |
| list of one-key maps | `- species: text` | same as the map form |
| scalar | `codex-fields: species, birthday` | comma-separated keys |
| map with object values | `species: {type: text, label: "Species name"}` | explicit type **and** display label (since Customize) |

**Written by Customize → Codex types** as the map form (object values only where a field has its own label; `null` for "no hint"). The first in-app edit rewrites a hand-authored list/scalar spec into that form (same meaning). *Reset to shipped fields* deletes the key; entries' frontmatter is never touched.

Types: `text` (default) · `textarea` · `number` (a bare YAML number — the panel writes a JS number, and reads a quoted numeric string as a number too; a non-numeric value shows empty and is left untouched until the field is edited; since 1.17) · `date` (since 1.21: a `YYYY-MM-DD` string, Obsidian's date-property format, edited with a date picker; a stored ISO date-time reads as its date; a value that isn't a calendar date shows as plain text with a hint and is left untouched until edited. A device on an older Inkswell shows the field as text, and editing the field list in Customize there writes the hint back as `text`; values are unaffected) · `list` (string array — bare numbers in the list are read as their string form) · `image` (vault path, rendered as the portrait) · `links[:<type id>][:labeled]` (wikilink array, optionally restricted to one codex type — or, since 1.23, several comma-separated, e.g. `link:world,location`; type ids never contain commas; `:labeled` lets each link carry an alias-stored label, see above) · `link[:<type id>]` (single wikilink). A key naming a shipped field (any category's) reuses that field's label/type/picker unless a type is given; unknown keys are `text` with a label derived from the key (`birthDate` → "Birth date"). Reserved and skipped: `codex`, `codex-series`, `codex-project`, `codex-pinned`, `codex-order`, `codex-fields`, `aliases`. Values the panel writes follow the type: strings for `text`/`textarea`/`link`/`date`, numbers for `number`, string arrays for `list`/`links`. Frontmatter keys not in the resolved list are never touched. Source: `parseFieldSpec`/`profileFields` in `src/codex/profile-schema.ts`, `resolveProfileFields` in `src/codex/codex-profile.ts`.

**Custom codex types** (Customize → Codex types) are persisted in the plugin's local `data.json` as `settings.customCategories` (`{id, label, plural, icon}`; normalized on load by `normalizeCustomCategories` in `src/codex/types.ts`). Their entries — and any entity whose `codex:` value matches **no** known type — use the generic profile keys: `type` `description` `significance` `related[]` (plus the shared `aliases`), unless their template declares `codex-fields`. Discovery is category-agnostic: an unrecognized `codex:` value is **never dropped**; the Codex panel shows it under "Uncategorized". Deleting a custom type touches no notes.

**Renamed built-in types** (Customize → Codex types, since 1.15) are persisted in `data.json` as `settings.categoryOverrides` — `{ [builtinId]: {label?, plural?, icon?} }`, normalized on load by `normalizeCategoryOverrides`. Only the display changes: the `codex:` id in notes is untouched, and template resolution tries `<new label>.md` first, then the shipped `<Label>.md` (unless another type now carries that label). An override label may not equal another built-in's shipped label, so shipped names are always a safe fallback.

---

## E. Plugin-local data (not in any vault note)

For completeness: writing history & baselines, daily word counts, streaks, sprint records, ideas inbox, active project, daily mood, and the writing challenge (`settings.challenge`: `{name, start, end, target}`, dates YYYY-MM-DD inclusive, normalized on load by `normalizeChallenge` in `src/goals/challenge.ts`), the story bible dialog's last picks (`settings.storyBible`: `{sections, codexTypes}`, `codexTypes` null = all types), and the rail arrangement (`settings.railLayout`: `{upper, lower}` destination ids either side of the rail's divider; null = shipped order; normalized by `resolveRailLayout` in `src/views/nav-model.ts`), and Home's shelf order (`settings.seriesOrder`: series names, first shelf first, plus the reserved entry `"\u0000standalone"` (`STANDALONE_SHELF`) for the Standalone shelf since 1.23; unlisted series follow alphabetically, an unlisted Standalone last; matched case-insensitively and kept across a series rename; normalized by `normalizeSeriesOrder`, ordered by `orderShelves` in `src/series/series.ts`; since 1.21), and where a scene clicked in a sidebar companion opens (`settings.companionSceneTarget`: `"write"` | `"tab"`, default `"write"`; since 1.26), and the interface language (`settings.interfaceLanguage`: `"auto"` = follow Obsidian's language using reviewed translations only, else a locale code from `LOCALES` in `src/i18n/locales/index.ts`; normalized by `normalizeInterfaceLanguage`; since 1.26) live in the plugin's local `data.json`, **not** in vault frontmatter. They are intentionally outside this compatibility contract (machine-local, not synced as note content). The Codex companion's "Keep in sidebar" list is device-local `localStorage` (`inkswell-companion-keep:<index path>`), not data.json.

### E.1 List overrides — `settings.listOverrides` (Customize)

One optional entry per overridable list id, each a `ListOverride`: `{ hidden?: id[], hiddenGroups?: id[], labels?: {id: label}, order?: id[], added?: [{id, label, group?, …extras}], groups?: [{id, label}], extras?: {shippedId: {…changed extras}} }` (`extras` re-files a shipped prompt's phase/category or flips a shipped task's `optional`; only values differing from shipped are stored). Source: `src/lib/list-override.ts` (shape + `applyOverride`), `src/settings/overridable-lists.ts` (list ids, specs, `normalizeListOverrides` on load).

| List id | Shipped list | Custom item prefix | Adds? | Groups? |
|---------|--------------|--------------------|-------|---------|
| `audit.scene` | 14 scene checkpoints (`revScene`) | `sc` | yes | — |
| `audit.story` | 18 story checkpoints (`revisionChecklist.story`) | `st` | yes | — |
| `audit.chapter` | 10 chapter checkpoints (`revisionChecklist.chapter`, since 1.25) | `ch` | yes | — |
| `audit.page` | 32 prose checkpoints in 5 groups (`revisionChecklist.page`) | `pr` (groups `pg`) | yes | yes |
| `publishing` | the publishing checklist (`inkswell.publishing.checklist`) | `pt` (phases `pg`) | yes (`optional?` extra) | yes |
| `prompts` | writing prompts (ids = `p` + FNV-1a of `phase\|category\|text`) | `wp` | yes (`phase`, `category`) | — |
| `scene.status` | the six statuses | — | **no** | — |
| `scene.fields` | the Scene Inspector rows (`status` · `subtitle` · `synopsis` · `pov` · `characters` · `location` · `structure` · `plotlines` · `targetWords` · `color` · `custom` (the writer's own fields as one block) · `notes` · `inactive`) — display only, scene keys are untouched | — | **no** | — |
| `markers` | the five to-do markers (`todo` · `research` · `note` · `dialogue` · `scene`) — hide / reorder only, **no renames** (`labels` is dropped) | `mk` | yes (`keyword`) | — |

To-do markers are the one list whose contract lives in **prose**, not frontmatter: the keyword is what the writer typed (`[CHECK: …]`). So the five shipped keywords are recognized forever (a stored `extras.keyword` on a shipped id is ignored), their names can't be changed either (a button must say what it inserts — another word is a custom marker; the spec's `allowRename: false` drops stored `labels`), a custom marker's `keyword` (validated: a letter, then 1–19 letters/digits/`-`, stored uppercase, matched case-insensitively) never changes after creation, a keyword already claimed (shipped first) makes a later custom inactive, and a **hidden** marker is still matched, listed in To-dos, and stripped by `remove-todos` — hiding only removes it from the insert UI. Source: `src/lib/placeholders.ts` (`markerSet`).

Invariants: hiding never touches stored state and hidden items count toward nothing; renames keep the id; custom ids are minted (`newListItemId`), never derived from labels; stale ids in frontmatter are preserved and ignored; reset = delete the list's key. Frontmatter keys above accept custom ids additively — no existing key changes meaning.

---

## F. Writing-log note — `inkswell-log` (since 1.18, opt-in)

Written only when **Settings → Sync writing history across devices** is on: one note per device, machine-written, mirroring that device's `data.json` writing log so other devices can merge it (words are counted on the device where they're typed — see gotcha 5). Default location `<baseFolder>/Writing log/<Device> (<id6>).md`; discovery is vault-wide by the frontmatter key (never by folder), so the note may be moved or renamed.

| Key | Type | Notes |
|-----|------|-------|
| `inkswell-log` | string | The owning device's id (device-local, `localStorage`). Only that device writes the note. |
| `device` | string | Display name (default from the platform: "iPad", "Desktop", …). **User-editable** — the owner re-reads it on its next write. |
| `updated` | string | ISO timestamp of the last mirror. |

Body: one explanatory paragraph, then a fenced ```json block `{"daily": {…}, "dailyBy": {…}, "sprints": […]}` with the same shapes as `data.json`'s `writingLog` (SCHEMA §E), minus `baselines` (device-local by design) and `mood`/`nextUp` (not merged). Readers (`parseDeviceLog`, `src/tracking/device-log.ts`) tolerate bare/quoted scalars and drop malformed entries; the merge (`mergeLogs`) sums days and category buckets and pools sprints de-duplicated on `start + durationSec`. The tracker classifies these notes as `null` (never counted as words). A note whose device id no longer exists anywhere (site data cleared) keeps merging until the user deletes it.

## G. Story bible note (generated, since 1.20)

**Export story bible** writes `<index folder>/<Title> — Story bible.md`: plain markdown assembled from the overview, the planning note, the beat sheet, the outline, and the codex (`src/plan/story-bible.ts`, I/O in `story-bible-io.ts`). It carries **no frontmatter contract**. The first line is the marker comment `<!-- inkswell:story-bible -->`. A note with the marker is replaced on the next generation without asking. A note at that path without the marker is replaced only after confirmation, with its text saved to a backup first. No pointer to the note is stored, so after a project rename the next generation writes under the new title.

---

## H. Scene snapshot note (since 1.32)

A saved copy of a scene's body, written by **Take snapshot** (Write's editor menu, the Scene panel, the command palette) and read by the Scene panel's Snapshots section. One note per snapshot in `Snapshots/` beside the book's index note, named `<Scene> YYYY-MM-DD HHmm` (` 2`, ` 3`… on a clash). **Identity is the frontmatter**: a note anywhere under a `Snapshots/` folder without `snapshotOf` is ignored; folder and file name are cosmetic. Never a scene: Inkswell's scene list is the index note's, so snapshots never compile or count in Write. Source: `src/snapshots/` (format in `snapshot-format.ts`).

| Key | Type | Meaning |
|-----|------|---------|
| `snapshotOf` | wikilink string | The scene, `"[[Scene]]"` (a path when the name is ambiguous). Obsidian keeps it current on rename; Inkswell also repairs it after a rename that didn't update links. |
| `snapshotTaken` | string `YYYY-MM-DDTHH:mm` | Local time it was taken; the list sorts on it. |
| `snapshotLabel` | string, optional | The writer's label. A restore's automatic snapshot is labelled in the UI language at the time ("Before restoring: …"). |
| `snapshotWords` | number | The body's word count when taken. |

**Body:** the scene body verbatim inside one fenced block with the info string `inkswell-snapshot`, fenced with one more backtick than the longest backtick run in the prose (at least four). One `\n` always precedes the closing fence and isn't part of the body. The fence keeps Obsidian from indexing the prose's links and tags (no backlinks or tag-pane entries from snapshots); a code block processor renders it as prose. Restoring replaces only the scene's body, never its frontmatter.

## Backward-compatibility allowances

- **`revArc`** accepts both the current wikilinked-list form and a legacy plain-name-keyed object; always re-emitted as the wikilinked list.
- **`arcTracked`** accepts plain names or wikilinks; always re-emitted as wikilinks.
- **`revisions[].type`** absent in pre-1.0 entries reads as `continuity`.
- **Sprint records** treat `elapsedSec` as optional (older records stored only `durationSec`).
