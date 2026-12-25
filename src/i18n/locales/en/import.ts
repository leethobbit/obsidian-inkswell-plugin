/**
 * English UI strings — Import a book (src/import): the dialog that turns a
 * Word, Markdown or text file into a new book. See ./index.ts for the rules.
 * Nothing here is written into the vault: Import notes and every title come
 * from the importer's own English text and the source file.
 */
export const importBook = {
  "import.command": "Import a book from Word, Markdown or text…",
  "import.title": "Import a book",
  "import.button": "Import…",
  "import.intoSeries": "Import a book into this series…",
  "import.fromNewProject": "Already have a manuscript in Word, Google Docs or Markdown? Import it instead",
  "import.fileMenu": "Import as a new Inkswell book…",

  // --- Step 1: pick a file ---
  "import.pick.intro":
    "Pick a Word (.docx), Markdown (.md) or text (.txt) file. Inkswell reads it and shows how it will split it into chapters and scenes. Nothing is written until you create the book.",
  "import.pick.googleDocs": "From Google Docs: File → Download → Microsoft Word (.docx).",
  "import.pick.googleDocsPhone": "From the Google Docs app: Share & export → Save as Word (.docx).",
  "import.pick.newBook": "The import always makes a new book in a new folder. Your file is never changed.",
  "import.pick.choose": "Choose a file…",
  "import.pick.another": "Choose another file…",
  "import.pick.reading": "Reading {name}…",

  // --- Why a file can't be read ---
  "import.error.notZip":
    "This isn't a .docx file. If it comes from an older version of Word, open it in Word and save it as .docx.",
  "import.error.zip64": "This file is too large to import.",
  "import.error.corrupt": "This file is damaged, or it isn't a Word document Inkswell can read.",
  "import.error.encrypted": "This file is password-protected. Remove the password in Word, save it, and try again.",
  "import.error.noDocument": "There's no Word document in this file.",
  "import.error.tooLarge": "This file is larger than 200 MB.",
  "import.error.noInflate":
    "Word files need a newer system on this device. Import on another device, or download the document as Markdown (.md).",
  "import.error.legacyWord": "Inkswell can't read this format. Open it in your word processor and save it as Word (.docx).",
  "import.error.otherFormat": "Pick a Word (.docx), Markdown (.md) or text (.txt) file.",
  "import.error.empty": "This file has no text to import.",
  "import.error.readFailed": "Couldn't read {name}.",

  // --- Step 2: how to split ---
  "import.rules.heading": "How to split",
  "import.rules.chapters": "Chapters from",
  "import.rules.chapters.heading": "Heading {level} ({count})",
  "import.rules.chapters.lines": "\"Chapter\" lines ({count})",
  "import.rules.chapters.pageBreaks": "Page breaks ({count})",
  "import.rules.chapters.none": "Don't split into chapters",
  "import.rules.acts": "Parts from",
  "import.rules.acts.none": "No parts",
  "import.rules.acts.heading": "Heading {level} ({count})",
  "import.rules.acts.lines": "\"Part\" lines",
  "import.rules.scenes": "Split chapters into scenes",
  "import.rules.scenesDesc": "At scene breaks such as * * * or #. Found: {count}.",
  "import.rules.blank": "Also split at blank-line gaps",
  "import.rules.blankDesc": "Two or more empty lines in a row. Found: {count}.",
  "import.rules.comments": "Comments",
  "import.rules.commentsDesc": "Found: {count}.",
  "import.rules.comments.notes": "Keep as notes in the text",
  "import.rules.comments.omit": "Leave out",
  "import.rules.resets": "Changing how to split starts the outline over and undoes your changes to it. Undo brings them back.",

  // --- Step 2: the outline ---
  "import.outline.heading": "Outline",
  "import.outline.hint": "Open a chapter to see its scenes. Use ⋯ to rename, merge or skip.",
  "import.outline.undo": "Undo",
  "import.outline.resetAll": "Undo all changes",
  "import.outline.changes.one": "{count} change",
  "import.outline.changes.other": "{count} changes",
  "import.outline.noChapter": "No chapters",
  "import.outline.part": "Part",
  "import.outline.kept": "Kept",
  "import.outline.skipped": "Skipped: goes to Import notes",
  "import.outline.menu": "More actions",
  "import.outline.expand": "Show scenes",
  "import.outline.collapse": "Hide scenes",
  "import.outline.renameLabel": "New title",
  "import.outline.empty": "Nothing in this file becomes a scene.",

  "import.segment.contents": "Contents",
  "import.segment.copyright": "Copyright page",
  "import.segment.titlePage": "Title page",
  "import.segment.frontMatter": "Front matter",
  "import.segment.backMatter": "Back matter",

  "import.flag.veryShort": "Very short",
  "import.flag.veryLong": "Very long",
  "import.flag.looksLikeToc": "Looks like a table of contents",
  "import.flag.firstChapterHeavy": "Holds much of the book",
  "import.flag.shortMedian": "Short chapters",
  "import.warn.shortMedian": "Most chapters are very short. Another chapter rule may fit this file better.",
  "import.warn.firstChapterHeavy":
    "The first chapter holds more than 30% of the words. The chapter rule may have missed some chapters.",
  "import.warn.looksLikeToc": "A chapter looks like a table of contents. Merge it into its neighbour or pick another rule.",

  "import.action.rename": "Rename…",
  "import.action.mergeChapter": "Merge into the previous chapter",
  "import.action.mergeScene": "Merge with the previous scene",
  "import.action.dontSplitChapter": "Don't split this chapter into scenes",
  "import.action.splitChapter": "Split this chapter at scene breaks",
  "import.action.keep": "Keep in the book",
  "import.action.skip": "Skip (keep it in Import notes)",

  // --- Step 2: the book ---
  "import.book.heading": "Book",
  "import.book.status": "Status of the imported scenes",
  "import.book.statusDesc": "Every imported scene starts with this status.",
  "import.book.folder": "The book goes in {folder}.",
  "import.book.checking": "Checking the vault…",

  // --- Step 2: what isn't prose ---
  "import.report.heading": "Not imported as prose",
  "import.report.none": "Everything in the file becomes prose in the book.",
  "import.report.tracked":
    "This file has unresolved tracked changes. Inkswell imports the text as if they were all accepted. To review them first, cancel and resolve them in Word or Google Docs.",
  "import.report.skipped.one": "{count} section is skipped and kept in Import notes: {titles}.",
  "import.report.skipped.other": "{count} sections are skipped and kept in Import notes: {titles}.",
  "import.report.commentsNotes.one": "{count} comment becomes a [NOTE: …] marker in the text. Exports leave markers out.",
  "import.report.commentsNotes.other": "{count} comments become [NOTE: …] markers in the text. Exports leave markers out.",
  "import.report.commentsOmitted.one": "{count} comment is left out.",
  "import.report.commentsOmitted.other": "{count} comments are left out.",
  "import.report.insertions.one": "{count} tracked insertion is accepted.",
  "import.report.insertions.other": "{count} tracked insertions are accepted.",
  "import.report.deletedWords.one": "{count} word in tracked deletions is dropped.",
  "import.report.deletedWords.other": "{count} words in tracked deletions are dropped.",
  "import.report.headerFooter.one": "{count} word in headers and footers isn't imported.",
  "import.report.headerFooter.other": "{count} words in headers and footers aren't imported.",
  "import.report.hidden.one": "{count} word of hidden text isn't imported.",
  "import.report.hidden.other": "{count} words of hidden text aren't imported.",
  "import.report.unsupportedImages.one": "{count} image can't be imported: {names}.",
  "import.report.unsupportedImages.other": "{count} images can't be imported: {names}.",
  "import.report.images.one": "{count} image is copied into the book's Images folder.",
  "import.report.images.other": "{count} images are copied into the book's Images folder.",
  "import.report.emptyScenes.one": "{count} empty scene is left out.",
  "import.report.emptyScenes.other": "{count} empty scenes are left out.",
  "import.report.markers.one":
    "{count} bracketed note in the text is a to-do marker in Inkswell, like [TODO]. Exports leave it out.",
  "import.report.markers.other":
    "{count} bracketed notes in the text are to-do markers in Inkswell, like [TODO]. Exports leave them out.",

  "import.create.one": "Create book ({count} note)",
  "import.create.other": "Create book ({count} notes)",

  // --- Why Create can't run ---
  "import.refused.noTitle": "Give the book a title.",
  "import.refused.nothing": "There's nothing to import: every part is skipped or empty.",
  "import.refused.titleTaken": "A book with this title is already in the vault ({path}). Pick another title.",
  "import.refused.indexNameTaken": "Another book's index note has this name ({path}). Pick another title.",
  "import.refused.pathExists": "Something already exists at {path}. Pick another title or folder.",
  "import.refused.planClash": "Two notes would get the same name ({path}). Rename one in the outline.",

  // --- Step 3: creating ---
  "import.run.heading": "Creating \"{title}\"…",
  "import.run.progress": "{done} of {total} files",
  "import.run.keepOpen": "Keep Obsidian open until it finishes.",
  "import.run.keepOpenPhone": "Keep Obsidian open and the screen on until it finishes.",
  "import.run.cancelling": "Cancelling. The files made so far go to the trash…",

  // --- Step 4: the result ---
  "import.done.heading": "\"{title}\" is ready",
  "import.done.cancelledHeading": "Import cancelled",
  "import.done.failedHeading": "The import stopped",
  "import.done.failed": "Something went wrong: {message}",
  "import.done.nothingWritten": "Nothing was written.",
  "import.done.trashed.one": "What it had made ({count} item) is in the trash.",
  "import.done.trashed.other": "What it had made ({count} items) is in the trash.",
  "import.done.left.one": "{count} item couldn't be moved to the trash: {paths}",
  "import.done.left.other": "{count} items couldn't be moved to the trash: {paths}",
  "import.done.images.one": "{count} image was copied into the Images folder.",
  "import.done.images.other": "{count} images were copied into the Images folder.",
  "import.done.skipped.one": "{count} skipped section is in Import notes.",
  "import.done.skipped.other": "{count} skipped sections are in Import notes.",
  "import.done.onHeadings.one": "Footnotes, comments or images from {count} heading are in Import notes.",
  "import.done.onHeadings.other": "Footnotes, comments or images from {count} headings are in Import notes.",
  "import.done.unplaced": "Some text didn't fit any scene. It's kept at the end of Import notes.",
  "import.done.remove": "Not split the way you wanted? Remove import… in the book's ⋯ menu takes it back out, so you can try again.",
  "import.done.openNotes": "Open Import notes",
  "import.done.backToPreview": "Back to the preview",

  // --- Remove import… (an imported book's menu) ---
  "import.remove.menu": "Remove import…",
  "import.remove.heading": "Remove \"{title}\"?",
  "import.remove.intro":
    "This takes back the import of {source} ({date}): the book, its scenes, its Images folder and Import notes. The file you imported isn't touched.",
  "import.remove.edited.one": "{count} file was changed or added since the import. It stays unless you tick it:",
  "import.remove.edited.other": "{count} files were changed or added since the import. They stay unless you tick them:",
  "import.remove.tickAll": "All of them",
  "import.remove.others.one": "{count} other file in the folder isn't part of the import and stays: {names}.",
  "import.remove.others.other": "{count} other files in the folder aren't part of the import and stay: {names}.",
  "import.remove.andMore": "{names} and {count} more",
  "import.remove.whatStays": "Whatever stays is no longer a book in Inkswell. The files are still in {folder}.",
  "import.remove.trash": "Removed files go where Obsidian's \"Deleted files\" setting sends them.",
  "import.remove.cta.one": "Remove {count} file",
  "import.remove.cta.other": "Remove {count} files",
  "import.remove.working": "Removing…",
  "import.remove.done.one": "Removed \"{title}\" ({count} file).",
  "import.remove.done.other": "Removed \"{title}\" ({count} files).",
  "import.remove.kept.one": "{count} file stays in {folder}.",
  "import.remove.kept.other": "{count} files stay in {folder}.",
  "import.remove.failed.one": "{count} item couldn't be removed: {names}.",
  "import.remove.failed.other": "{count} items couldn't be removed: {names}.",
  "import.remove.notImported": "This book wasn't made by an import, so there's nothing to take back.",

  // --- An import that never finished (asked before the next one) ---
  "import.unfinished.heading": "An import didn't finish",
  "import.unfinished.intro.one":
    "An earlier import of \"{title}\" ({date}) stopped before the book was complete. {count} file is left in {folder}.",
  "import.unfinished.intro.other":
    "An earlier import of \"{title}\" ({date}) stopped before the book was complete. {count} files are left in {folder}.",
  "import.unfinished.keep": "Keep the files",
  "import.unfinished.later": "Decide later",
} as const;
