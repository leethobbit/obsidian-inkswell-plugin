/**
 * "What a new one starts with": edits the BODY of a template note (everything
 * after the frontmatter) in place, without a writer ever opening the note.
 * Shared by Customize → Codex types (a type's starter content) and Customize →
 * Scene template. Frontmatter bytes are never re-serialized (replaceBody), so
 * `codex-fields`, tags, and hand formatting survive exactly.
 *
 * The note stays the source of truth (data-safety review #42): the box saves
 * only over the body it was loaded from. When the note changed since (edited in
 * its own tab via "Open template note", or synced from another device), the
 * note's version is kept, the box's text goes to the Inkswell conflicts folder,
 * and the box shows the note. Coming back to an unedited box re-reads the note.
 */

import { Notice, TFile } from "obsidian";
import { readTemplateBody, writeTemplateBody } from "../codex/codex-template-io";
import { t } from "../i18n";
import { writeConflictBackup } from "../lib/conflict-backup";
import { autosizeTextarea } from "../lib/form-fields";
import { sameText } from "../lib/line-endings";
import { tryFileOp } from "../lib/notify";
import { openScene } from "../scenes/scene-actions";
import { taggedTextarea } from "../views/panel-kit";
import type { SectionCtx } from "./section";

export interface TemplateBodyEditorOptions {
  /** The template note, or null when none exists yet. */
  file: TFile | null;
  /** Create the note (starter content); the editor re-renders with it. */
  create(): Promise<TFile>;
  /** `tagField` key so a rebuild keeps caret + uncommitted text. */
  fieldKey: string;
  /** One line under the box explaining `{{title}}` and any app-managed keys. */
  hint: string;
  /** What "none" means for this template, e.g. "New entries start with a heading only." */
  noneText: string;
}

/**
 * Per template note: the body the box's text is based on (read from the note,
 * or last saved to it). Kept across re-renders, because the box's unsaved text
 * is too (preserveFocus hands it to the rebuilt box).
 */
const loaded = new Map<string, string>();

export function renderTemplateBodyEditor(
  host: HTMLElement,
  ctx: SectionCtx,
  opts: TemplateBodyEditorOptions
): void {
  const wrap = host.createDiv({ cls: "inkswell-tplbody" });
  const { file } = opts;

  if (!file) {
    wrap.createDiv({ cls: "inkswell-stats__muted", text: opts.noneText });
    const row = wrap.createDiv({ cls: "inkswell-tplbody__actions" });
    const create = row.createEl("button", { text: t("customize.templateBody.create") });
    create.type = "button";
    create.onclick = async () => {
      const made = await tryFileOp(() => opts.create(), t("customize.fields.createTemplateFailed"));
      if (made) ctx.rerender();
    };
    return;
  }

  const ta = taggedTextarea(wrap, opts.fieldKey, { cls: "inkswell-tplbody__text" });
  ta.rows = 8;
  ta.spellcheck = true;
  ta.placeholder = t("customize.templateBody.loading");
  ta.disabled = true;
  /** Show `body` as the note's current text (the box holds nothing unsaved). */
  const show = (body: string): void => {
    ta.value = body;
    loaded.set(file.path, body);
    autosizeTextarea(ta);
  };
  void readTemplateBody(ctx.app, file).then((body) => {
    if (!ta.isConnected) return;
    ta.disabled = false;
    ta.placeholder = "";
    // Text a rebuild carried over stays, on the body it was typed against.
    if (!ta.value) show(body);
    else if (!loaded.has(file.path)) loaded.set(file.path, body);
    autosizeTextarea(ta);
  });

  // Back from editing the note in its own tab: an unedited box catches up.
  ta.addEventListener("focus", () => {
    const base = loaded.get(file.path);
    if (base === undefined || !sameText(ta.value, base)) return;
    void readTemplateBody(ctx.app, file).then((body) => {
      if (ta.isConnected && sameText(ta.value, base) && !sameText(body, base)) show(body);
    });
  });

  ta.onchange = () => {
    const text = ta.value;
    const base = loaded.get(file.path) ?? null;
    ctx.markSelfWrite(file.path);
    void tryFileOp(async () => {
      const result = await writeTemplateBody(ctx.app, file, text, base);
      if (result.written) {
        loaded.set(file.path, text);
        return;
      }
      // Changed elsewhere since the box loaded: keep the note's version and the
      // box's text both. Without a backup the box keeps the text (the throw
      // reports the failure), so nothing is lost either way.
      const backup = await writeConflictBackup(ctx.app, file.basename, "unsaved editor text", text);
      if (ta.isConnected && ta.value === text) show(result.found);
      new Notice(t("customize.templateBody.conflict", { name: file.basename, path: backup }));
    }, t("customize.templateBody.saveFailed"));
  };

  wrap.createDiv({ cls: "inkswell-stats__muted inkswell-tplbody__hint", text: opts.hint });

  const row = wrap.createDiv({ cls: "inkswell-tplbody__actions" });
  const open = row.createEl("button", { text: t("customize.templateBody.open") });
  open.type = "button";
  open.setAttribute("aria-label", t("customize.templateBody.openAria", { path: file.path }));
  open.onclick = () => openScene(ctx.app, file);
  row.createSpan({ cls: "inkswell-stats__muted", text: file.path });
}
