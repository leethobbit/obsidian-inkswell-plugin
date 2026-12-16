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
} as const;
