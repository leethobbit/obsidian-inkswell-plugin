/**
 * English UI strings — Serial works (src/serial): the story form and release
 * tracking. See ./index.ts for the rules.
 */
export const serial = {
  // --- Story form (New project, project menus) ---
  "serial.form.label": "Form",
  "serial.form.desc": "A serial is posted chapter by chapter while you write it. You can change this later from the project menu.",
  "serial.form.novel": "Novel",
  "serial.form.serial": "Serial",
  "serial.form.toSerial": "Change form to serial",
  "serial.form.toNovel": "Change form to novel",
  "serial.form.nowSerial": "\"{title}\" is now a serial.",
  "serial.form.nowNovel": "\"{title}\" is now a novel. Nothing was removed: change it back any time.",
  "serial.form.saveFailed": "Couldn't change the form of \"{title}\".",

  // --- Serial settings ---
  "serial.settings.saveFailed": "Couldn't save the serial settings of \"{title}\".",

  // --- Posting (scene menus) ---
  "serial.posted.mark": "Mark as posted",
  "serial.posted.unmark": "Mark as not posted",
  "serial.posted.update": "Mark as updated",
  "serial.posted.marked": "Marked \"{title}\" as posted today.",
  "serial.posted.unmarked": "Marked \"{title}\" as not posted.",
  "serial.posted.updated": "Marked \"{title}\" as updated. Its posted date stays the same.",
  "serial.posted.failed": "Couldn't save whether this chapter is posted.",
  "serial.posted.stopped": "Stopped after {done} of {total} scene notes. Run it again to finish: notes already marked are skipped.",
  "serial.posted.busy": "Still marking chapters. Try again when that's done.",

  // --- "Mark everything up to here as posted" ---
  "serial.through.menu": "Mark everything up to here as posted…",
  "serial.through.title": "Mark everything up to here as posted",
  "serial.through.intro.one": "{count} chapter up to \"{title}\" isn't marked as posted yet.",
  "serial.through.intro.other": "{count} chapters up to \"{title}\" aren't marked as posted yet.",
  "serial.through.keep": "Chapters already marked keep their dates.",
  "serial.through.date": "Posted on",
  "serial.through.dateDesc": "One date for all of them. You can change a chapter's date later in its properties.",
  "serial.through.writes.one": "This adds the posted date to {count} scene note. If you sync your vault or keep it in git, that's one changed file.",
  "serial.through.writes.other": "This adds the posted date to {count} scene notes. If you sync your vault or keep it in git, each one is a changed file.",
  "serial.through.cta": "Mark as posted",
  "serial.through.badDate": "Pick a date first.",
  "serial.through.progress": "Marking chapters as posted: {done} of {total}…",
  "serial.through.done.one": "Marked {count} chapter as posted.",
  "serial.through.done.other": "Marked {count} chapters as posted.",

  // --- Copy for posting ---
  "serial.copy.menu": "Copy for posting…",
  "serial.copy.title": "Copy for posting",
  "serial.copy.summary.one": "\"{title}\", {count} word.",
  "serial.copy.summary.other": "\"{title}\", {count} words.",
  "serial.copy.todos.one": "{count} to-do marker is left out of the copy, but the text around it may be unfinished:",
  "serial.copy.todos.other": "{count} to-do markers are left out of the copy, but the text around them may be unfinished:",
  "serial.copy.todosMore.one": "and {count} more",
  "serial.copy.todosMore.other": "and {count} more",
  "serial.copy.unknown": "These look like to-do markers but aren't ones you've set up, so they're copied as written: {markers}",
  "serial.copy.heading": "The heading at the top, \"{heading}\", is left out: the site has its own chapter title field.",
  "serial.copy.images.one": "{count} image is left out. Add images on the site.",
  "serial.copy.images.other": "{count} images are left out. Add images on the site.",
  "serial.copy.format": "Format",
  "serial.copy.format.rich": "Rich text",
  "serial.copy.format.html": "HTML",
  "serial.copy.format.plain": "Plain text",
  "serial.copy.formatDesc.rich": "For a site's rich-text editor: AO3, Royal Road, Scribble Hub, Wattpad.",
  "serial.copy.formatDesc.html": "The HTML source, for AO3's HTML editor.",
  "serial.copy.formatDesc.plain": "No italics or bold, for sites that only take plain text.",
  "serial.copy.copyTitle": "Copy title",
  "serial.copy.titleCopied": "Copied the title: {title}",
  "serial.copy.cta": "Copy",
  "serial.copy.done.rich": "Copied \"{title}\" as rich text.",
  "serial.copy.done.html": "Copied \"{title}\" as HTML.",
  "serial.copy.done.plain": "Copied \"{title}\" as plain text.",
  "serial.copy.fellBack": "Copied \"{title}\" as plain text: this device couldn't copy rich text.",
  "serial.copy.markToday": "Mark as posted today",
  "serial.copy.failed": "Couldn't copy to the clipboard.",
  "serial.copy.readFailed": "Couldn't read this chapter.",
  "serial.copy.empty": "Nothing to copy: \"{title}\" has no text yet.",
} as const;
