# Inkswell

**A local-first writer's suite for longform fiction in [Obsidian](https://obsidian.md).** Plan, draft, track, revise, and prepare to publish with Inkswell. My goal is to build the best end-to-end plugin toolkit for writers, especially those working on large series longform projects.

![A tour of Inkswell in Obsidian: Home, Plan (beat sheet and plot grid), Write, Revise, Publish, Codex, and Track](assets/hero.gif)

## Why Inkswell

- **You can handle nearly the entire writing process just with Inkswell.** Inkswell organizes the entire arc of a novel — **Plan · Write · Revise · Publish**, plus a cross-cutting **Codex** and **Track** dashboard — into a single host view. Inkswell can get you from your first story ideas to a finished manuscript, with unique and powerful tools at each stage.
- **Focus on UX with only the features you need.** I have noticed a trend in other writing tools to add every possible feature under the sun.  For some writers, this may be what they want, but my experience is that those tools often try to do too many things, and it makes it challenging to use them effectively.  Inkswell is built with user experience at the forefront - I have made a huge effort to deliver the most vital features for each stage of the writing journey, in order to get the most streamlined workflows possible without being overly opinionated. (I hope!) And when a surface isn't for you, **hide it** — Settings → Features (or right-click the tab) turns off optional tools like the board, plot grid, beats, or the publishing checklist, losslessly, so the app stays as lean as your workflow.
- **Local-first. No AI.** Inkswell makes **no network calls**, collects **no telemetry**, and does not generate any text. Your manuscript lives in your vault's frontmatter and the notes you write. Inkswell is built to make it easier for you to write, not do the writing for you.
- **Drop-in for Longform users.** I am a long time fan of the [Longform plugin](https://github.com/kevboh/longform), so I made Inkswell compatible with that format. Inkswell reads and writes the same `longform` frontmatter, so existing projects load with **zero migration**. Inkswell-only data lives under a separate `inkswell` key to avoid collisions.

## What's inside

Five pipeline phases — **Home · Plan · Write · Revise · Publish** — plus two cross-cutting tools, **Codex** and **Track**, that you reach for at any stage.

| Surface | What it's for |
|---------|---------------|
| **Home** | Your books as cover cards on shelves (one per series), a cover-art hero card (logline / theme / word-target progress), a nestable scene tree, multiple drafts per story, ideas inbox + quick capture, and a series dialog for multi-book worlds. |
| **Plan** | Overview fields, beat sheets (8 templates incl. Save the Cat!), and **Structure** — the outline tree, a Kanban board, and a plotline × chapter grid, behind one Tree / Board / Grid switcher. |
| **Write** | A distraction-light Live-Preview editor, writing prompts, fast-drafting inline markers, and timed sprints. |
| **Revise** | An Audit toolkit, a unified Revision log (draft markers left in prose + logged revision decisions), and manuscript Analysis. |
| **Publish** | A configurable compile/export pipeline plus a self-publishing checklist and launch planner. For serials, a release list: what's posted, your buffer, and the next release day. |
| **Codex** | A story bible — characters, locations, worlds, factions, items, events, and concepts — with scene linking and mention auto-detect. |
| **Track** | Word goals, streaks, a GitHub-style heatmap, lifetime records, a deadline pace calculator, and milestone zones. |

### Home — organize the whole world

All projects is a set of **shelves** — one per series, in book order, plus your standalone books — of cover cards showing the book number, scenes and words, progress toward the target, and when you last wrote. Start a book straight into a series from **New project**, or pick a series (or start one) from any book's menu; a shelf's menu renames the series, reorders its books, or adds another. **Import…** turns a manuscript you already have (Word, Google Docs or Markdown) into a book. Click a card to focus on that book: a **hero card** with cover art, logline, theme, and a progress bar, a strip of the series' other covers, and the nestable scene tree. An ideas inbox with quick capture sits below the shelves — click an idea to edit it, or promote it to a note in your `Ideas/` folder from its menu. A story can hold **multiple drafts** (a first draft, an editor pass…), switchable from the header, each a full independent copy of the manuscript and its planning.

![Home: a book's cover card with logline, theme, and target progress, its series strip, and the scene tree with one scene's details open](assets/home.png)

### Plan — structure before you draft

A three-step flow: *Overview* (novel-level fields and long-form prose), *Beats* (8 outline templates incl. Save the Cat!, with scene scaffolding), and *Structure* — the same scenes seen three ways behind a **Tree | Board | Grid** switcher: the authoritative Act › Chapter › Scene outline tree, a Kanban board (by status / act / chapter / POV), and a plotline × chapter plot grid.

![Plan: the Act › Chapter › Scene outline tree, with a word target and progress bar for each chapter](assets/plan.png)

### Write — draft fast, fix later

A distraction-light, Live-Preview manuscript editor with writing prompts and timed **sprints**. Five fast-drafting **inline markers** — for to-dos, research questions, dialogue gaps, missing scenes, and notes — highlight as you type (e.g. `[RESEARCH: what did 1920s lamplighters earn?]`), so you can mark a gap and keep moving forward. Add your own marker words (`[CHECK: …]`, `[TK: …]`) under Customize → To-do markers. Find them all later in Revise → Revision log.

Switch Write to **Stream** to read and edit the whole book as one continuous page, in order: click anywhere to edit that scene in place, jump between chapters, or narrow the page to one chapter, POV, plotline, character or status. Each scene still saves to its own note.

Keep your story beside you while you draft. Hold Ctrl/Cmd and point at a character's or place's name to **peek** at its Codex card, or open a **sidebar companion** from the rail (right-click → *Open in sidebar*): **Codex** (who and what is in this scene), **Plan** (this chapter's scenes, synopses and beats, plus your planning note), **Scenes** (the whole outline), **Track**, and **Revision log**. Companions follow the scene you're writing, in Write or in a regular tab.

![Write: dialogue, note, and research markers highlighted in the prose, with the Codex side panel listing who and what is in the scene](assets/write.png)

### Revise — from draft to book

- **Audit** — revision checklists for the whole book, each chapter, each scene, and the prose, a scene-purpose lift-out test, scene-opening variety, a character-arc grid, a side-character roster, and a style-sheet consistency scan.
- **Revision log** — everything left to fix in one scene-grouped worklist: every draft marker left in the prose (to-dos, research questions, …), plus your **invisible-revision decisions** — capture *"from now on, assume X"* rulings (e.g. "the inn is now called the Gilded Wren") as typed, prioritized entries and **keep drafting forward** instead of breaking flow to backfill earlier chapters.
- **Analysis** — readability, overused words, echoes, and composition mix.

![Revise: the Audit's story-level checklist, with a working note on the items in progress](assets/revise.png)

### Publish — manuscript to market

A configurable **compile/export** pipeline (Markdown, HTML, Word and EPUB built in — Word as a standard manuscript with title page and running header, EPUB with cover and table of contents; `.pdf` via pandoc when installed) with a step editor, chapter grouping, and a pre-export check. Plus a self-publishing **Checklist** (master checklist + book-metadata worksheet) and a **Launch** planner — pre-order timeline, budget, cover, marketing, and ARC trackers.

![Publish: the compile step editor, with format, scene and manuscript steps, scene separator, and output file name](assets/publish.png)

### Serials — write ahead, post on schedule

For web novels and fanfic you post while you write. Make a story a **serial** (in **New project**, or **Change form to serial** from its menu) and Publish opens on a **Release** list: the next release day, your **buffer** (the chapters written ahead, and how many weeks they last on your release days), and the chapter count as AO3 shows it (12/30, or 12/? while you don't know yet). One note per chapter works as it is; so do chapters made of several scenes.

**Copy for posting** (a button beside every chapter in the release list) puts a chapter on the clipboard as rich text for a site's editor, HTML for AO3's HTML editor, or plain text, with to-do markers, comments and the opening heading left out, and it lists any markers still in the chapter before you copy. Mark chapters as posted from any scene menu; a chapter you change after posting is flagged until you mark it updated. On a phone, Home and Track show the next release and your buffer. Inkswell never posts for you: it doesn't connect to any site.

![Release: the next release day with its Copy for posting button, a two-chapter buffer, 2 of 6 chapters posted, a chapter edited since posting, and the chapters still to post](assets/release.png)

### Codex — your story bible

Characters, locations, worlds, factions, items, events, and concepts, each with its own profile and an optional portrait image. Places nest, so a city can sit inside a region inside a world. Every entry automatically lists the scenes that mention it — by name or alias, for any category — so your canon stays consistent as the manuscript grows. Can be scoped for single writing projects, or shared across a series. Pin your main cast in each book so they list first (and come first when you type `[[` in Write), and search by name, alias, or a character's Role ("antagonist").

![Codex: the story bible grouped by category, with a location nested inside its world showing its aliases, series scope, and profile fields](assets/codex.png)

### Track — view stats, keep pace, achieve goals

Daily / weekly / monthly word goals, habit streaks, a GitHub-style heatmap, lifetime records, a writing-history chart, sprint stats, a **deadline pace calculator** (required daily words, ahead / on-track / behind), draft-milestone zones, and an optional daily mood. Goals only count writing in your projects — by default just manuscript scenes, with settings toggles to also count planning notes, codex notes, or other project notes. Notes elsewhere in the vault never count.

![Track: word and scene totals, a draft comparison, the writing-history chart and heatmap, deadline pace, goal rings, and sprint stats](assets/track.png)

## Privacy & dependencies

- **Local-first.** No network calls, no telemetry, no account. Everything is stored in your vault's frontmatter and the plugin's local `data.json`.
- **No AI.** By design — Inkswell is tooling around your writing. It cannot generate any text.
- **Optional pandoc.** Markdown, HTML, Word (`.docx`) and EPUB export are built in. Exporting to `.pdf` (or Word styled by your own reference doc) shells out to a [pandoc](https://pandoc.org/) binary on your machine, looked for on your PATH and in the usual install folders. It's feature-detected and disabled gracefully when pandoc isn't present.
- **Runs on mobile.** Inkswell installs on Obsidian mobile. On tablets and iPad the full suite is available with a responsive layout; on phones it focuses on drafting (a single-column editor with a slide-in scene list), while the planning/reference/publish surfaces point you to a larger screen. The only desktop-only piece is pandoc-based `.pdf` export, which disables itself gracefully elsewhere; built-in Word and EPUB export work everywhere.

## Where your data lives — backups & recovery

Everything Inkswell stores is plain text you can inspect, sync, and back up like any other note:

| Data | Where it lives |
|------|----------------|
| Scene prose | Ordinary notes in your project's scene folder |
| Plan data — beats, outline structure, goals, revision log, audit checklists, compile & publishing settings | Frontmatter of the **project index note** (the note named after your project) |
| Codex entries | Ordinary notes with a `codex` frontmatter key |
| Plugin settings, writing history, sprints, ideas inbox | The plugin's `data.json` (inside `.obsidian/plugins/inkswell/`) |
| Other devices' writing history (opt-in: *Sync writing history across devices*) | One small machine-written note per device under `<base folder>/Writing log/`, merged on Track |

Recovery options, should anything ever go wrong:

- **Obsidian's File Recovery** (Settings → File Recovery → *View*) keeps periodic snapshots of every note that changes — including plugin-written ones. The search is by **file name**: for plan data (beats, goals, revision log), search for your **project's name** and look at the index note's snapshots; for prose, search the scene's name.
- **The "Inkswell conflicts" folder**: whenever Inkswell must displace a version of your text (resolving an editor/disk conflict, leaving a scene before you've resolved one, or overwriting a file during compile at your request), the displaced version is saved there first — nothing is ever silently discarded.
- **Daily `data.json` backups**: on each load, Inkswell keeps a daily copy of its `data.json` in `.obsidian/plugins/inkswell/backups/` (the last 7 days). To bring back **settings only** (custom codex types, renamed types, Customize changes, the rail arrangement) without touching your writing history, run the command **Restore settings from a backup** and pick a day. To restore everything, including writing history: disable Inkswell, copy the backup over `data.json`, re-enable. If `data.json` can't be read when Obsidian starts, Inkswell loads the newest backup by itself, keeps the unreadable file as `data-unreadable-<date>.json`, and shows a notice.

## Install

**Requirements:** Obsidian 1.7.4+ (pandoc optional, for `.pdf`).

- **Community plugins:** Settings → *Community plugins* → *Browse* → search **Inkswell** → Install → Enable.
- **Manual:** download `main.js`, `manifest.json`, and `styles.css` from the latest [release](https://github.com/leethobbit/obsidian-inkswell-plugin/releases) into `<vault>/.obsidian/plugins/inkswell/`, then enable Inkswell in *Community plugins*.

Open Inkswell from the pen-tip ribbon icon or the *"Open Inkswell"* command.

## Bringing an existing project in

Inkswell works with the notes you already have. Setting up a project only creates one new note, the project's **index note**; your chapter notes aren't changed. If you sync your vault, set the project up on one device and let sync finish before you open it on another.

### From Longform

Nothing to do. Inkswell reads and writes Longform's format, so your projects show up on Home as soon as Inkswell is on.

### From a folder of chapter notes

If your book is already in Obsidian as one note per chapter or scene:

1. Click **New project** on Home (or run the *New project* command) and fill it in to match where your book already is:
   - **Title**: the exact name of the folder that holds your book, for example `My Book`.
   - **Base folder**: the folder that *contains* your book's folder, for example `Writing` for `Writing/My Book/`. Clear it if your book's folder is at the top level of your vault.
   - **Scene folder**: the subfolder your chapter notes are in, for example `Chapters`. Type `/` if they sit directly in the book's folder.

   Inkswell adds an index note named after the book (`My Book.md`) inside the book's folder. If one of your chapters already has exactly that name, rename it first.
2. On Home, click your book's card. A **Scene files out of sync** box lists every note in the scene folder as **Unindexed**. (If you come back to this after restarting Obsidian, the box takes about 10 seconds to appear.)
3. Click **Add as scene** on each one **in reading order**, because each is added to the end. Click **Ignore** for notes that aren't part of the manuscript, like outlines or scraps.
4. Fix the order whenever you like by dragging scenes on Home or in Plan → Structure → Tree (for a serial, on Plan → Runway too). If your notes already have a `chapter` property with a number ("Chapter 12" or "12"), **Sort scenes by chapter number…** in the book's ⋯ menu puts them in order in one step.

Good to know:

- Inkswell only picks up notes sitting directly in the scene folder. If your book is split into subfolders (`Part 1/`, `Part 2/`), move the notes into one folder first. To keep the parts, give each scene an **Act** in the Scene inspector.
- A scene's title is its file name, and renaming a scene in Inkswell renames the note.
- Words already in your notes don't count as words written today. Only what you write from now on counts toward your goals.

### From Scrivener, Word, or Google Docs

Inkswell turns a manuscript file into a new book, split into chapters and scenes. It reads Word (`.docx`), Markdown (`.md`) and plain text (`.txt`) files, on desktop and mobile.

1. Get your manuscript into one file:
   - **Word**: use the `.docx` as it is. If yours is an older `.doc`, save it as `.docx` first.
   - **Google Docs**: *File → Download → Microsoft Word (.docx)*.
   - **Scrivener**: compile to Word (`.docx`) or MultiMarkdown (*File → Compile*).
2. Click **Import…** on Home and choose the file.
3. Check the preview. It lists the chapters and scenes Inkswell found, and what won't become part of the text, such as a title page or a table of contents. If the chapters are wrong, pick another rule under **How to split**. To fix a single chapter or scene, use its ⋯ menu to rename, merge or skip it.
4. Click **Create book**.

Good to know:

- An import always makes a new book in a new folder. Your file is never changed, and nothing is written until you click **Create book**.
- Italics, bold, footnotes and images come along. Comments become `[NOTE: …]` markers (or leave them out), and tracked changes are imported as if you had accepted them. Whatever was skipped is kept in a note called **Import notes** in the book's folder.
- Didn't come out right? **Remove import…** in the book's ⋯ menu takes the book out again, so you can try other settings. Notes you've changed or added since the import stay unless you tick them.
- The imported words don't count as words written today.
- One Word file per chapter? Put them together in one document first, because each import makes its own book. If your chapters are Markdown files, follow the steps above for a folder of chapter notes.
- On an iPhone or iPad, Word files need iOS 16.4 or later. On an older version, import on a computer or use a Markdown file.

### A serial you're already posting

1. Bring the chapters in as above. When you import a file, set **Form** to *Serial*; for a book that's already in Inkswell, choose **Change form to serial** from its ⋯ menu on Home.
2. On the latest chapter you've posted, open its ⋯ menu and choose **Mark everything up to here as posted…**, then pick the date. Every chapter up to it is marked in one step; you can correct a chapter's `posted` date later in its properties. This writes a `posted` property to each of those notes, so sync and git see each one as changed.
3. In **Publish → Release**, set your release days and the story's status.

### Bringing in your worldbuilding notes

Keep your notes where they are. Right-click a note (long-press on mobile) and choose **Add to Codex as…**, or run **Add current note to Codex**, then pick its type. Inkswell adds a `codex` property to the note and tags it for the open book (or its series), and changes nothing else. You can also add the property yourself: `codex` set to `character`, `location`, `world`, `faction`, `item`, `event`, or `concept`. An entry without a scope shows up in every book. To change where an entry shows up, open it in the Codex panel and use **Scope → Change…**.

If you create an entry with the name of a note you already have, Inkswell asks whether to use that note instead of making a second one.

## Try it: the sample vault

[`examples/sample-vault/`](examples/) is a complete, openable vault containing a mid-draft novel — *The Lamplighter's Archive* — wired up to exercise every Inkswell surface: beats, scenes, Codex, a populated Track dashboard, the revision audit, a compile recipe, and the self-publishing planner. Run `npm run build:sample`, then *Open folder as vault* on `examples/sample-vault`. See [examples/README.md](examples/README.md) for details.

## Support Inkswell

Inkswell is free, and it will stay that way. If it helps your writing and you'd like to give something back, you can leave a tip on [Ko-fi](https://ko-fi.com/leethobbit) (no account needed) or sponsor it on [GitHub Sponsors](https://github.com/sponsors/leethobbit).

**What tips pay for first: a used Mac and iPad to test on.** I develop on Windows, so bugs that only happen on macOS or iOS depend on your reports. Sync issues are especially hard to test ahead of time, so getting my hands on some used Apple devices would help me stay ahead of possible problems.

## Development

```bash
npm install
npm run dev      # watch build into main.js
npm run build    # typecheck + production bundle
npm test         # unit tests (vitest)
```

Copy `main.js`, `manifest.json`, and `styles.css` into `<vault>/.obsidian/plugins/inkswell/` to test in a real vault. Architecture, conventions, and the compile/version workflows are documented in [AGENTS.md](AGENTS.md).

## AI disclosure

This plugin was developed with the assistance of **agentic AI coding tools and practices**. I have a mandate at work to learn AI tooling, and I wanted to channel that practice into something useful for a community I love - hopefully this counts as that. Direction, architecture, scope, and review are all handled by me; much of the implementation was AI-assisted under that direction. That said, there is absolutely NO AI-generation in the plugin itself.  I used agents to help build it, but the plugin itself has a strict "No AI" policy and no AI or word generation features will ever be added.

## License

MIT © Daniel King
