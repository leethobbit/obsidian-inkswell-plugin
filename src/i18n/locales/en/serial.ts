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
} as const;
