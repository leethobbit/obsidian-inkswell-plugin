/**
 * English UI strings — Help panel, help topics, welcome (src/help). See ./index.ts for the rules.
 *
 * Help topics are one key per paragraph, list item, or sub-heading, under
 * `help.<topic>.*` (topic = the tip it feeds, see HINTS in help-content.ts).
 * Bracketed to-do markers like [TODO: ] are syntax the editor parses: keep them
 * as-is in translations.
 */
export const help = {
  // --- Topic: write ---
  "help.write.title": "How drafting & to-do markers work",
  "help.write.columns": "Write is a focused editor: pick a scene on the left, draft in the centre, and keep what you need in the column on the right. That column has four tabs — Scene (details of the scene you're on), Codex (who and what is in it), Plan (this chapter's scenes, beats and your planning note) and Revision log (this project's outstanding to-do markers and logged revision decisions, current scene first — click a marker to jump to it). Edits save a couple of seconds after you stop typing, and again when you click away or switch scenes.",
  "help.write.room": "Make room for the page: the buttons at either end of the toolbar hide the scene list and the right column, and you can drag the line beside the column to resize it. Focus (the arrows button) hides everything but the editor and the toolbar; press it again to bring it all back. Fold the “Next up” note away with the arrow at its end. Right-click in the text for formatting, Codex look-up, splitting a scene and logging a revision decision.",
  "help.write.stream": "Switch Scene to Stream (top of Write, not on phones) to see the whole book as one page, in order. Click anywhere to edit that scene right there; the arrow keys carry on into the next scene. Jump between chapters from the menu at the top or the chapter names on the left, and narrow the page to one chapter, POV, plotline, character or status. Each scene still saves to its own note.",
  "help.write.markers": "Don't stop to research or perfect a hard bit. Drop a bracketed marker and keep moving — they're highlighted in the editor and swept up later in Revise → Revision log. The keyword is case-insensitive and the “: text” is optional. Once you've dealt with one, its ✓ in the revision log (Move to log) takes it out of the scene and keeps it in the log, ticked as done, so you have a record of what you resolved.",
  "help.write.markerPicker": "Run “Insert a to-do marker…” for a picker that drops one at the cursor.",
  "help.write.peek": "Check a detail without leaving the page: hold Ctrl (Cmd on a Mac) and point at a character's or place's name in the text to see its Codex card. Hover or tap a name in the Scene column for the same card, or run “Look up in Codex” (also in the right-click menu). Esc closes it and your cursor stays where it was.",
  "help.write.companions": "Keep things beside you while you write: right-click Codex, Plan, Revise, Track or Home on the left rail and choose “Open in sidebar”, or run “Open a companion in the sidebar…”. Companions follow the scene you're writing: Codex lists who and what is in it, Plan shows this chapter's scenes, synopses and beats plus your planning note, Scenes is the whole outline, and Revision log lists what's left in the book, this scene first. Drag them anywhere; Obsidian remembers. Clicking a scene there opens it in Write and Ctrl/Cmd-click opens it in a regular tab; the pointer button at the top swaps the two. In Scenes, drag a scene or chapter to move it, or use Move up and Move down in its right-click or ⋯ menu.",
  "help.write.spellcheck": "Misspelled words get a red underline. On a computer, Shift+right-click one to pick the right spelling or add the word to your dictionary, which helps with made-up names. To draft without the underlines, run “Toggle spellcheck (Write editor)”.",
  "help.write.customMarkers": "Want your own word, like [CHECK: ] or [TK: ]? Add it under Customize → To-do markers, where you can also hide the built-in ones.",

  // --- Topic: track/sync ---
  "help.sync.title": "Writing on more than one device?",
  "help.sync.body": "Words are counted on the device where you type them, so this dashboard only knows about this device. To make streaks and totals include every device, turn on Settings → Inkswell → “Sync writing history across devices”. Inkswell then keeps a small log note per device under your base folder's “Writing log” folder and merges them here — your vault's own sync (Obsidian Sync, iCloud, …) carries the notes.",

  // --- Topic: plan/beats ---
  "help.beats.title": "How the beat sheet works",
  "help.beats.intro": "A structural outline for the active project, built from a beat template you pick from the dropdown at the top. Eight are included:",
  "help.beats.template.saveTheCat": "Save the Cat (15 beats)",
  "help.beats.template.threeAct": "Three-Act (7)",
  "help.beats.template.herosJourney": "Hero's Journey (12)",
  "help.beats.template.sevenPoint": "Seven-Point (7)",
  "help.beats.template.storyCircle": "Story Circle (8)",
  "help.beats.template.romancingTheBeat": "Romancing the Beat (14)",
  "help.beats.template.twentySevenChapter": "27-Chapter (27)",
  "help.beats.template.tenPoint": "Ten-Point Outline (10) — list the ten things that must happen in your story",
  "help.beats.custom": "You can also add your own structures under Customize → Beat templates — they appear in the dropdown next to the built-ins.",
  "help.beats.perBeat": "Each beat carries its purpose, a planning note, the scenes you link to it, and a done toggle; the bar across the top tracks how many are complete. Switch templates anytime — your notes and links are kept, so nothing is lost if you switch back. A beat that appears in more than one template, like the midpoint, shares its note and links between them.",
  "help.beats.tip.inline": "Type directly into a beat's planning note — it's inline, not a separate file.",
  "help.beats.tip.link": "Link a beat to the scene that delivers it so Plan and Write stay in sync.",
  "help.beats.tip.scaffold": "Scaffold structure creates a placeholder scene named after each beat (skipping any that already exist) and links every beat that has no scene yet. In an empty outline it also sets up the acts and chapters.",

  // --- Topic: plan/board ---
  "help.board.title": "How the board works",
  "help.board.groupBy": "A Kanban view of your scenes. Use the Group by selector to organise columns by Status, Act, Chapter, or POV.",
  "help.board.drag": "Drag a card to another column to change that scene's value (e.g. move it from Draft to Revised). Click a card to edit the scene's details (Open in Write is there too), or Ctrl/Cmd-click it to open the note in a new tab; right-click (or the ⋯ button) for rename, edit, and delete. Card colour comes from the scene's colour field.",

  // --- Topic: plan/grid ---
  "help.grid.title": "How the plot grid works",
  "help.grid.matrix": "A plotline × chapter matrix for tracking subplots and arcs. Columns are your plotlines; rows are your chapters; each cell shows the scenes that advance that plotline there. Cells are your real scenes — the grid derives from scene frontmatter, so it always matches the manuscript, and an empty stretch in a column is a pacing signal, not a bookkeeping gap.",
  "help.grid.cells": "Click a cell's + to tag an existing scene or create a stub scene (status Idea) right there — that's how you plan a beat you haven't written yet. Expand a chapter row to toggle every scene's membership without dragging. Drag a chip to another cell to move it between plotlines or chapters; a scene can belong to several plotlines at once.",
  "help.grid.tip.plotlines": "Manage plotlines from the column headers: rename (updates every tagged scene), recolor, reorder, focus, or delete.",
  "help.grid.tip.compact": "Big book? Compact mode shows cells as colored dots (automatic on large grids), and act rows collapse to per-column counts.",
  "help.grid.tip.untracked": "Tags that match no plotline appear as “untracked” columns — adopt them into your list or clear them from all scenes.",

  // --- Topic: plan/outline ---
  "help.outline.title": "How the outline works",
  "help.outline.tree": "The Tree view of Structure: organise your book as acts holding chapters holding scenes. Drag a scene into a chapter (or a chapter into an act), and drop above or below a row to reorder. This tree is the source of truth — arranging it also sets the manuscript's reading order, so each chapter's scenes stay together. Right-click a scene (or tap ⋯) to rename it, edit its details or synopsis, or move it to another chapter. The Board and Grid views (top of the tab) show the same scenes a different way.",
  "help.outline.order": "Structure comes last in Plan on purpose. The usual flow is to sketch your Beats first, spin scenes off those beats, and draft them in Write — structure can wait. Once you have real scenes, come back here to group them into acts and chapters.",
  "help.outline.tip.nesting": "Nesting is optional — a scene can sit outside any chapter and a chapter outside any act (the “Chapters with no act” / “Unassigned scenes” buckets).",
  "help.outline.tip.targets": "Give a chapter a word target to track its progress; the same targets show on Track.",
  "help.outline.tip.open": "Click a scene to open it in Write; use the ⋯ menu (or right-click) to rename, move, or delete.",

  // --- Topic: codex ---
  "help.codex.title": "How the codex works",
  "help.codex.intro": "Your story bible: characters, worlds, locations, factions, items, events, and concepts (plus any types you add), each with a structured profile that auto-saves to the note's frontmatter.",
  "help.codex.existing": "Already keep notes on your characters or places? Leave them where they are: right-click a note (long-press on mobile) and choose “Add to Codex as…”, or run “Add current note to Codex”. Inkswell adds the codex property and the open book's scope (or its series'), and leaves the rest of the note as it is. Creating an entry with a name you already have a note for asks whether to use that note instead of making a second one.",
  "help.codex.scopeIntro": "Every entry has a scope that controls where it shows up:",
  "help.codex.scope.global": "Global — available in every project. New entries start scoped to the open book, or to its series; with no book open they're global.",
  "help.codex.scope.project": "Project — set codex-project on the note; only that book sees it. Under Scope, click Change…, choose Books and tick the books to share an entry between some books of a series without making it series-wide.",
  "help.codex.scope.series": "Series — set codex-series; shared across the books in a series.",
  "help.codex.pins": "Pin your main cast: right-click an entry (or tap ⋯) and choose Pin in this book. Pinned entries list first in their group, with a pin mark, and come first when you type [[ in Write. Pins belong to the open book, so a series character can be pinned in one book and not the next. The search box also matches a character's Role and a place's or item's Type: type “antag” to find your antagonists.",
  "help.codex.order": "Put entries in your own order: right-click an entry (or tap ⋯), choose Set order… and give it a number. Lower numbers list first, below pinned entries, and entries with the same number list A–Z. For example, give your protagonist 1, the major supporting cast 2 and minor characters 3. Entries without a number come last. An entry has one number for every book; to put it first in one book only, pin it there. The Codex beside your page in Write and the Codex companion use the same order.",
  "help.codex.appearsIn": "Each entry's “Appears in” list updates itself: it shows every scene whose text mentions the entry by name or alias, plus any scene that links it in its metadata (Characters, Location, POV), for every category — so a new entry finds its scenes with no tagging step. Filled chips are linked scenes (the writer put the entry there); outlined chips are text-only mentions (someone talks about them). The per-book line counts both, plus POV scenes.",
  "help.codex.rename": "Rename an entry and every link to it follows. A scene's POV is plain text, not a link (some scenes have an omniscient narrator), so Inkswell asks whether to update the scenes that still have the old name. Names inside your prose stay as you wrote them; use Search to replace those.",
  "help.codex.places": "Places nest: set a location's Inside to a world or to another location. The Locations list shows places inside places as a tree (Region › City), and an entry's page shows the whole path (World › Region › City). On a world or a location, “New place inside…” creates one already in place, sharing its scope.",
  "help.codex.links": "Links lead somewhere: click a name in a link field (Relationships, Allies…) to open that entry, or the arrow beside a single pick such as Owner. Ctrl/Cmd-click opens the note in a new tab instead. “Linked files” lists what the entry's note links to outside the Codex (a mood-board canvas, a PDF, a research note), plus any canvas that holds the entry's card. Add a link such as [[Moodboard.canvas]] to the note's text or to a property; a link to a canvas or PDF needs its extension.",
  "help.codex.portraits": "An image you upload as an entry's portrait is saved where Obsidian puts new attachments (Settings → Files and links → Default location for new attachments). Choose “In subfolder under current folder” to keep each entry's images in a folder beside it.",

  // --- Topic: revise/audit ---
  "help.audit.title": "How the revision audit works",
  "help.audit.intro": "Tiered checklists that take a draft from messy to finished, macro to micro:",
  "help.audit.tier.story": "Story — 18 manuscript-wide checkpoints (saved on the project).",
  "help.audit.tier.chapters": "Chapters — 10 checks per chapter: does it earn its place, hook, move the story, end with a pull? (Saved on the project; shown once your book has chapters.)",
  "help.audit.tier.scene": "Scene — a 14-point pass per scene (saved on each scene's frontmatter).",
  "help.audit.tier.prose": "Prose — 32 line-level checks, grouped.",
  "help.audit.customize": "Rename, reorder, hide, or add checks in Customize → Revision checklists.",
  "help.audit.opening": "The per-scene pass classifies each opening (Action / Dialogue / Thought / Reflection) automatically — override it if the guess is wrong. Click a scene to expand and edit its checklist inline, or jump to it in Write.",

  // --- Topic: revise/todos ---
  "help.todos.title": "How the revision log works",
  "help.todos.intro": "Everything left to revise, in one scene-grouped list: the bracketed markers you dropped while drafting, and the revision decisions you logged along the way. Use the chips to filter by marker kind or decision type.",
  "help.todos.jump": "Click a marker to jump straight to that spot in Write — it flashes so you can resolve it fast; edit the prose to remove it and the list updates on the next scan.",
  "help.todos.decisions": "Decisions are the story-level rulings (“from now on, the brother is dead”): log one with “Log a decision”, give it a type, and anchor it to a scene or the whole project. Tick it applied once you've made the change; click its text to edit it. Prefer a [RESEARCH: ] or [SCENE: ] marker for research questions and missing scenes — it marks the exact spot in the prose.",

  // --- Topic: search ---
  "help.search.title": "How search works",
  "help.search.scope": "Full-text search across your scenes' prose and their synopses. Pick a scope — this draft, the whole story, the series, or the whole vault — and narrow with the metadata filters (status, POV, chapter, plotline, character).",
  "help.search.results": "Results group by scene. Click a hit to jump straight to it in Write, where it flashes so you can find it fast. A synopsis hit opens the scene without a flash (the synopsis isn't part of the editable body). Set only a filter, with no query, to list every scene that matches — a quick structured finder.",
  "help.search.matching": "Matching is literal (not a wildcard or regex), with optional Match case and Whole word toggles; archived scenes are included only when you tick “Include archived”.",

  // --- Topic: publish/compile ---
  "help.compile.title": "How compile works",
  "help.compile.formats": "Assemble the active project's scenes into one manuscript file. Pick a format (Markdown, HTML, Word, EPUB, or PDF via pandoc), set the output name, and compile.",
  "help.compile.chapters": "Sending an editor or a reader only part of the book? Click “Compile some chapters…”, tick the chapters and check the word total. They go into a file of their own, with the same settings and the same chapter numbers as in the whole book. A partial Word file has no “END” line.",
  "help.compile.docx": "Word (.docx) is built in and works on every device. It writes a standard manuscript: double-spaced, indented, chapters on a new page, a title page with your name and the word count, and a running header. Add your name and contact details under Settings → Inkswell → Manuscript; set a byline (your pen name) and the header surname per book under the format.",
  "help.compile.epub": "EPUB (.epub) is the format e-readers and reading apps open. It's built in and works on every device. Every chapter starts on a new page and is listed in the table of contents, so turn on “Group scenes into chapters” if your scenes have no headings. The book's cover, title and byline go in front. Tables, footnotes and code blocks come out as plain paragraphs.",
  "help.compile.pandoc": "PDF, and Word styled by your own reference doc, need pandoc, a free program from pandoc.org. PDF also needs a PDF engine, such as MiKTeX, TeX Live or Typst. Inkswell looks in the usual install folders; after installing, click “Check again” under the format. No pandoc? Compile to Word and save that as PDF.",
  "help.compile.lines": "Press Enter only once between paragraphs? Word, PDF and EPUB join lines that have no blank line between them, so each scene would come out as one long paragraph. Turn on “Treat every line as its own paragraph” under Scene steps, and every line becomes a paragraph in the compiled file; your scenes stay as they are. Inkswell offers this after a compile that lost paragraph breaks. To keep two lines together, end the first one with a backslash (\\).",
  "help.compile.steps": "The pipeline runs in steps you can toggle: scene steps (strip frontmatter, comments and to-do markers — your own included — flatten links, add a heading per scene or per chapter) and a manuscript step that tidies blank lines. Your choices are remembered per project.",

  // --- Topic: publish/release ---
  "help.release.title": "How the release list works",
  "help.release.list": "The release list follows a serial chapter by chapter, in manuscript order. A chapter is one note, or the scenes that share a chapter. The cards at the top show the next release day, your buffer, and the chapter count as AO3 shows it: 12/30, or 12/? until you set Planned chapters.",
  "help.release.mark": "Mark chapters from their ⋯ menu, in the release list or wherever a scene has one (Home, Write, Plan): “Mark as posted” dates the chapter today and “Mark as not posted” removes the date. Already posting this serial? Choose “Mark everything up to here as posted…” on the latest chapter you've posted and pick the date: every chapter up to it is marked in one step.",
  "help.release.buffer": "Your buffer is the chapters you've written ahead: the ones in a row after the last posted chapter whose scenes have all reached the status in “Buffer counts chapters from” (Written, unless you change it). Set your release days under Schedule and status to see the day each one goes up and how many weeks the buffer lasts.",
  "help.release.edited": "Changed a chapter after posting it? It moves to “Edited since posting”. Paste the new text on the site, then choose “Mark as updated” from its menu: the flag goes and the posted date stays. Only the text counts, so changing a chapter's properties doesn't flag it.",

  // --- Topic: customize ---
  "help.customize.title": "How Customize works",
  "help.customize.intro": "Customize changes the SHAPE of Inkswell — which codex types exist and what fields each shows, what a new entry or scene starts with, beat structures, scene statuses, writing prompts, the revision and publishing checklists, and which optional features are shown. Preferences (goals, editor behaviour, folders) stay in Settings.",
  "help.customize.tip.sections": "Pick a section on the left; edit on the right. Changes save as you go.",
  "help.customize.tip.templates": "Codex fields and starter content are stored in ordinary template notes under your base folder's Templates folder — editing here edits those notes, and you can still open them directly.",
  "help.customize.tip.lossless": "Built-in items are never deleted: hiding is lossless, renames keep the stored ID, and the lists and field sets have a reset back to Inkswell's defaults.",
  "help.customize.tip.ownItems": "Your own items (a custom type, a checklist item, a prompt) live in the plugin's data.json and travel with your vault's configuration folder.",

  // --- Help index section: home ---
  "help.section.home.phase": "Home",
  "help.section.home.summary": "Your books on shelves, one book's scene tree, and an inbox for story ideas.",
  "help.home.hub": "Your hub. All projects shows your books as cards on shelves — one shelf per series, in book order, plus one for standalone books — each with its cover (or a generated stand-in), book number, scenes and words, progress toward the target, and when you last edited it. Click a card to focus on that book; its ⋯ menu (hover on desktop, always on touch) renames it, sets its series, changes the cover, or archives it.",
  "help.home.import": "Already have a manuscript? Click Import… and pick a Word (.docx), Markdown or text file (from Google Docs, download it as Word first). A preview shows the chapters and scenes Inkswell found. Change how it splits, or rename, merge or skip parts, then create the book. It's always a new book in a new folder, and your file isn't changed. If it didn't come out right, “Remove import…” in the book's ⋯ menu takes it out again; notes you've changed or added since stay unless you tick them.",
  "help.home.archive": "Archiving a finished or shelved book only puts it out of sight: it leaves the shelves and the project list and waits in the Archived section at the bottom of Home. Its words still count toward your goals, and it compiles and keeps its codex as before. Unarchive it from its ⋯ menu. In a series, an archived book stays on the shelf, dimmed — or turn on “Hide archived books from their series” in Settings to take it off the series shelf entirely.",
  "help.home.archiveScene":
    "Archiving a scene (the Archived box in its details) is different: it leaves the manuscript. The scene keeps its place, dimmed, in every list, and you can still open and edit it, but it's left out of compile, word counts, targets, Track's breakdowns and the Plan counts. Words you type in it still count toward your daily goal.",
  "help.home.focused": "A focused book shows the hero card (cover, logline, theme, target), a strip of the other covers in its series (click one to switch), and its scene tree; drag scene rows to reorder, or use the ⋯ menu to move, rename, or delete. The Inspector on the right edits the selected scene's metadata.",
  "help.home.ideas": "Capture story ideas in the inbox below the shelves without leaving the page — press Enter to save. “Quick capture an idea” saves to the same inbox from anywhere. It belongs to no single book, so with a book open, go to All projects to see it. Click an idea to edit it in place; its ⋯ / right-click menu copies it, saves it as a note under your base folder's Ideas folder (and clears it from the inbox), pins it to the top, or deletes it. Click the Ideas header to collapse the section.",
  "help.home.seriesHeading": "Series",
  "help.home.seriesAdd": "A series is a set of books sharing a name — no extra note, just a property on each book's index note. Add a book to one from its ⋯ / right-click menu (Series…) or the series line under the title on its hero card: pick an existing series or start a new one, and set the book number (it defaults to the next free slot). New project has the same fields, so a book can be created straight into a series.",
  "help.home.seriesManage": "The series header's ⋯ / right-click menu manages the whole set: New book in this series, Add existing project, Rename series (every book and every series-scoped codex entry follow), and Reorder books (drag, then Save renumbers 1, 2, 3…).",

  // --- Help index section: plan ---
  "help.section.plan.phase": "Plan",
  "help.section.plan.summary": "Overview fields, the beat sheet, and Structure (outline tree, board, and plot grid).",
  "help.plan.overview": "Overview holds novel-level fields (logline, theme, genre) and long-form prose (synopsis, three-act sketch). Beats is the beat sheet. Structure combines the outline tree, the Kanban board, and the plot grid behind one Tree | Board | Grid switcher — three views of the same scenes. All are detailed below.",
  "help.plan.sortByChapter": "Migrating a numbered manuscript whose scenes landed out of order? Structure → Tree has a “Sort by chapter” button (also on a book's ⋯ menu on Home and as the “Sort scenes by chapter number” command): it reorders the manuscript once by the number in each scene's chapter label — digits or spelled out — and leaves unnumbered scenes in their current order at the end. It's a one-time action, not a mode; drag order stays yours afterwards.",

  // --- Help index section: write ---
  "help.section.write.phase": "Write",
  "help.section.write.summary": "The focused manuscript editor and to-do markers.",

  // --- Help index section: codex ---
  "help.section.codex.phase": "Codex",
  "help.section.codex.summary": "Your story bible, scoped global / project / series.",

  // --- Help index section: search ---
  "help.section.search.phase": "Search",
  "help.section.search.summary": "Full-text search across scenes, scoped and filterable.",

  // --- Help index section: track ---
  "help.section.track.phase": "Track",
  "help.section.track.summary": "Word counts, streaks, pace, sprints, and structure.",
  "help.track.dashboard": "A dashboard of your writing: daily/weekly/monthly counts, streaks, a 26-week heatmap, sprint history, and a scene-structure breakdown. The status bar at the bottom mirrors today's progress and any running sprint — click it to open Track.",
  "help.track.goals": "Only project writing counts toward goals — manuscript scenes by default. Settings → What counts toward goals can also include planning notes, codex notes, or other project notes; the rest of your vault never counts.",
  "help.track.sprint": "Start a timed sprint with Start sprint on Write's toolbar (or the “Start a writing sprint” command) to write against a clock and a word goal.",
  "help.track.challenge": "A writing challenge (“Set up writing challenge”, or the link in the Goals card) is a date range and a word target — say 50,000 words in November. It counts every goal-counted word you write in that range, in any project, and shows where you should be by today, how far ahead or behind you are, and what you need to write today. Click the total to copy it for an event's website. Writing on more than one device? Turn on history sync so the count includes all of them.",

  // --- Help index section: revise ---
  "help.section.revise.phase": "Revise",
  "help.section.revise.summary": "Audit checklists, the revision log, and prose analysis.",
  "help.revise.analysisHeading": "Analysis",
  "help.revise.analysis": "Readability grades, your most-used words, and repeated-phrase (echo) detection across the whole manuscript — run on demand for a style pass.",

  // --- Help index section: publish ---
  "help.section.publish.phase": "Publish",
  "help.section.publish.summary": "Compile, the self-publishing checklist, and launch planning.",
  "help.publish.checklistHeading": "Checklist & launch",
  "help.publish.checklist": "Checklist tracks ~50 self-publishing tasks plus a per-format metadata worksheet (ISBN, blurb, keywords). Launch plans a pre-order timeline with auto-computed milestone dates and trackers for budget, cover, marketing, and ARC readers.",

  // --- Help index section: serials ---
  "help.section.serial.phase": "Serials",
  "help.section.serial.summary": "Post a story chapter by chapter: the release list, your buffer, and copying chapters for posting.",
  "help.serial.form": "A serial is a story you post chapter by chapter while you write it: a web novel, or a fanfic in progress. Choose Serial under Form in New project, or “Change form to serial” in the project's ⋯ menu (on Home, or at the top of Inkswell). Publish then opens on Release. The form only changes what Inkswell shows: switch back to novel and nothing is lost.",
  "help.runway.title": "How the runway works",
  "help.runway.list": "The runway is your serial seen from the posted line: the last few chapters you've posted, then every chapter still to come, each with the day it goes up if you keep posting in order on your schedule. The line under the buffer shows where your written-ahead chapters run out.",
  "help.runway.plan": "Type a chapter's synopsis straight into its row, and use the + beside its threads to say which threads it picks up. “Plan next chapter” adds a placeholder chapter at the end, with the Idea status, so you can sketch several chapters ahead before writing them.",
  "help.runway.reorder": "Drag a chapter by its top line to change the order, or use Move up and Move down in its ⋯ menu; the dates follow. Chapters readers have already seen stay where they are, and nothing goes ahead of them. A chapter joins the arc you drop it in, and an arc whose first chapter you move starts at its next one. If it has none left, it goes back to Planned.",
  "help.runway.arcs": "Arcs group your chapters. Choose “Start a new arc here…” in a chapter's ⋯ menu: the arc runs from that chapter until the next arc starts, and new chapters join the last arc on their own. “Plan an arc” adds one you haven't reached yet; start it from a chapter's menu when you get there. Arcs never change your chapter notes.",
  "help.runway.overview": "For a serial, Plan's Overview swaps the three-act sketch for Endgame and Arc ideas, and lists your arcs. Your Act I–III notes stay in the planning note; switch the story back to a novel and they show again.",
  "help.threads.title": "How threads work",
  "help.threads.list": "Threads are your plotlines, the same ones the Grid in Structure shows, listed by how many posted chapters have gone by since readers last saw each one. A thread marked “Nothing ahead” is open, readers have seen it, and no chapter still to come picks it up.",
  "help.threads.status": "Mark a thread Resolved once it pays off, or Dropped if you've let it go, and note where you mean to pay it off. Tag chapters with a thread from the runway, the Inspector, or the Grid.",
  "help.serial.copyHeading": "Copying a chapter to post",
  "help.serial.copy": "The copy button beside each chapter in the release list (the Next release card has one for the chapter that goes up next), or “Copy for posting…” in any chapter's menu, puts the chapter on the clipboard, ready to paste: as rich text for a site's editor, as HTML for AO3's HTML editor or Royal Road's source code view, or as plain text. To-do markers, %% comments %%, images and the heading at the top are left out (Copy title copies the title on its own), links become plain text, and a line break inside a paragraph stays a line break. If the chapter still has to-do markers, the dialog lists them first. Your format is remembered on each device, and after copying the notice offers “Mark as posted today”. Inkswell never connects to any site: you paste the chapter yourself.",
  "help.serial.copySites":
    "On Royal Road, leave “Enable Clean Paste” off when you paste: it drops italics, and Inkswell's copy has nothing for it to clean. The HTML format works only on AO3 (its HTML editor) and Royal Road (the <> source code button); on other sites, paste rich text.",
  "help.serial.target": "To give every new chapter a word goal, open Customize → Scene template, choose “Open template note” and add targetWords: 3000 (or your own number) to its properties. Write then shows the chapter's words against the goal, and so does the release list. Only scenes created after that get it. For the chapters you already have, choose “Set scene word targets…” in the project's menu, or give one chapter a goal under Target words in the Inspector (Scene details in Write).",
  "help.serial.phones": "On a phone, Publish needs a larger screen, but every chapter menu has the posting actions, and the project card on Home and the Release card on Track show the next release and your buffer. To hide the release list, the Track card and the Home line, turn off Customize → Features → Release tracking.",

  // --- Help index section: customize ---
  "help.section.customize.phase": "Customize",
  "help.section.customize.summary": "Shape Inkswell to your process — types, fields, templates, structures, checklists, prompts.",

  // --- Help index section: data ---
  "help.section.data.phase": "Your data & backups",
  "help.section.data.summary": "Where everything is stored, and how to recover it.",
  "help.data.storage": "Everything Inkswell stores is plain text. Scene prose is ordinary notes in your project's scene folder, and a scene's details (status, synopsis, POV, chapter, plotlines, its audit checklist, the posted date) are properties on its note. Plan data — beats, outline structure, goals, the revision log, the story, chapter and prose checklists, compile and publishing settings — lives in the frontmatter of your PROJECT INDEX NOTE: the note named after your project, at the top of the project's folder (new projects keep their scenes one folder down). The Overview's synopsis and plot notes are in a planning note beside it, and scene snapshots in a Snapshots folder beside it. Codex entries are ordinary notes with a codex key. Plugin settings, writing history, sprints, and the ideas inbox live in the plugin's data.json.",
  "help.data.history": "Writing history counts the words you type in Obsidian — in its editors and in the Write panel. A file that changes outside Obsidian, or that arrives from another device via sync, only resets that file's starting point; those words are never logged as written on this device.",
  "help.data.sync": "To see every device's history together, turn on “Sync writing history across devices” in Settings. Each device then keeps one small, machine-written log note (an inkswell-log key in its frontmatter) under your base folder's “Writing log” folder, and Track merges them. Rename a device via that note's device property; if a device is gone, delete its note.",
  "help.data.recoveryHeading": "If something goes wrong",
  "help.data.fileRecovery": "Obsidian's File Recovery (Settings → File Recovery → View) keeps periodic snapshots of every note that changes, including ones Inkswell writes. Its search matches FILE NAMES: for plan data, search for your project's name and open the index note's snapshots; for prose or a scene's details, search the scene's name.",
  "help.data.conflicts": "Whenever Inkswell must displace a version of your text — resolving an editor-vs-disk conflict, leaving a scene before you've resolved one, or overwriting a file during compile at your request — the displaced version is saved to the “Inkswell conflicts” folder first. Nothing is silently discarded.",
  "help.data.backups": "Inkswell also keeps a backup of data.json for each of the last 7 days you opened Obsidian, in a backups folder next to it — inside the plugin's own folder under your vault's configuration directory. To bring back just your settings (custom codex types, renamed types, the rail, and Customize lists such as beat templates, statuses and markers), run the command “Restore settings from a backup” and pick a day; your writing history stays as it is. Codex fields and the scene template are notes in your vault, so File Recovery covers those. To restore everything: disable Inkswell, copy the backup over data.json, and re-enable. If data.json can't be read when Obsidian starts, Inkswell loads the newest backup by itself and tells you.",

  // --- Help panel ---
  "help.panel.title": "How Inkswell works",
  "help.panel.intro": "A reference for every part of the workbench. The pipeline runs Plan → Write → Revise → Publish, with Codex and Track alongside. Expand a section to dig in.",
  "help.panel.shape": "Shape Inkswell to your process under {link} — codex types and fields, templates, structures, checklists, prompts, and which features are shown (or right-click an optional tab to hide it). Hiding is lossless — your data is kept and turning it back on restores it.",
  "help.panel.shape.link": "Customize",
  "help.panel.reset": "Reset tips & replay welcome",
  "help.panel.reset.done": "Tips reset.",
  // The support line (src/help/support.ts), also used by Settings → Help.
  // {koFi} and {sponsors} become links; the site names stay as they are.
  "help.support.line": "Inkswell is free. If it helps your writing, you can support it on {koFi} or {sponsors}.",
  "help.support.koFi": "Ko-fi",
  "help.support.sponsors": "GitHub Sponsors",

  // --- Contextual tip ---
  "help.hint.dismiss": "Dismiss this tip",

  // --- Welcome ---
  "welcome.title": "Welcome to Inkswell",
  "welcome.intro": "A complete workbench for novels, serials and fanfiction — one tab, organised by the phase you're in. Switch phases from the icon rail on the left (on a phone, the bar at the bottom):",
  "welcome.phase.plan.name": "Plan",
  "welcome.phase.plan.blurb": "Overview, beat sheet, and story structure.",
  "welcome.phase.write.name": "Write",
  "welcome.phase.write.blurb": "Focused editor with to-do markers.",
  "welcome.phase.revise.name": "Revise",
  "welcome.phase.revise.blurb": "Audit, revision log, and analysis.",
  "welcome.phase.publish.name": "Publish",
  "welcome.phase.publish.blurb": "Compile and launch your book.",
  "welcome.phase.codex.name": "Codex",
  "welcome.phase.codex.blurb": "Your story bible, used throughout.",
  "welcome.phase.track.name": "Track",
  "welcome.phase.track.blurb": "Word counts, streaks, and sprints.",
  "welcome.tips": "New to a panel? Look for the “How this works” tip at the top — dismiss it once you've got it. The Help tab in the rail keeps the full guide.",
  "welcome.start": "Get started",
} as const;
