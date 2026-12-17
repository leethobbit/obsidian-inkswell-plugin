/**
 * "Copy for posting…" (serial-works plan D7): reads one release unit, shows
 * what the copy leaves out and warns about to-do markers, then puts the text
 * on the clipboard in the chosen format. The text itself is `post-copy.ts`.
 *
 * The clipboard write happens inside the Copy tap with the text already built:
 * iOS only lets a page write the clipboard during a user gesture, so the unit
 * is read BEFORE the dialog opens, never after the tap. Rich text needs
 * `ClipboardItem`; where it's missing or refused, the plain text is copied and
 * the notice says so.
 *
 * After a copy, a notice offers "Mark as posted today" (or "Mark as updated"
 * for a unit already posted), storing the fingerprints of the bodies that were
 * copied (`PreparedPost.hashes`).
 */

import { App, Notice, Setting, TFile } from "obsidian";
import { t, tp } from "../i18n";
import type { MessageKey } from "../i18n";
import { FormModal } from "../lib/form-modal";
import { parseNote } from "../lib/frontmatter";
import { markerSet } from "../lib/placeholders";
import { COPY_FORMATS, CopyFormat, PreparedPost, parseCopyFormat, preparePost } from "./post-copy";
import type InkswellPlugin from "../../main";

/** How many to-do markers the dialog quotes before "and N more". */
const TODOS_SHOWN = 3;
/** The copied notice stays long enough to reach its Mark button. */
const COPIED_NOTICE_MS = 10000;

const FORMAT_LABEL: Record<CopyFormat, MessageKey> = {
  rich: "serial.copy.format.rich",
  html: "serial.copy.format.html",
  plain: "serial.copy.format.plain",
};
const FORMAT_DESC: Record<CopyFormat, MessageKey> = {
  rich: "serial.copy.formatDesc.rich",
  html: "serial.copy.formatDesc.html",
  plain: "serial.copy.formatDesc.plain",
};
const FORMAT_DONE: Record<CopyFormat, MessageKey> = {
  rich: "serial.copy.done.rich",
  html: "serial.copy.done.html",
  plain: "serial.copy.done.plain",
};

// The last format chosen, per device (`window.localStorage`, scoped by vault
// name, like write-mode.ts): a writer who always posts to AO3's HTML tab on
// the desktop and to a rich-text editor on the phone keeps both.
const formatKey = (vaultName: string): string => `inkswell-copy-format:${vaultName}`;

function loadCopyFormat(vaultName: string): CopyFormat {
  try {
    return parseCopyFormat(window.localStorage.getItem(formatKey(vaultName)));
  } catch {
    return "rich";
  }
}

function saveCopyFormat(vaultName: string, format: CopyFormat): void {
  try {
    window.localStorage.setItem(formatKey(vaultName), format);
  } catch {
    /* storage unavailable: the choice lasts for this dialog */
  }
}

export interface CopyTarget {
  /** The release unit's title (chapter title, or the scene's). */
  title: string;
  /** The unit's counted scenes, manuscript order. */
  files: TFile[];
  /** Every scene of the unit is posted: the notice offers "Mark as updated". */
  posted: boolean;
}

/** Read the unit (open editors saved first) and open the dialog. */
export async function openCopyForPosting(
  plugin: InkswellPlugin,
  target: CopyTarget,
  onMark: (hashes: ReadonlyMap<string, string>) => void
): Promise<void> {
  let post: PreparedPost;
  try {
    await plugin.flushEditorsFor(new Set(target.files.map((f) => f.path)));
    const scenes = [];
    for (const file of target.files) {
      scenes.push({ path: file.path, body: parseNote(await plugin.app.vault.read(file)).body });
    }
    post = preparePost(scenes, markerSet(plugin.settings.listOverrides.markers));
  } catch (error) {
    console.error("[Inkswell] Copy for posting: couldn't read the chapter", error);
    new Notice(t("serial.copy.readFailed"));
    return;
  }
  if (!post.plain.trim()) {
    new Notice(t("serial.copy.empty", { title: target.title }));
    return;
  }
  new CopyForPostingModal(plugin.app, target, post, onMark).open();
}

type CopyOutcome = "copied" | "fellBack" | "failed";

/** Put `post` on the clipboard. Call it synchronously from the tap (iOS). */
async function writeClipboard(format: CopyFormat, post: PreparedPost): Promise<CopyOutcome> {
  try {
    if (format === "rich") {
      if (typeof ClipboardItem !== "undefined" && typeof navigator.clipboard.write === "function") {
        try {
          await navigator.clipboard.write([
            new ClipboardItem({
              "text/html": new Blob([post.html], { type: "text/html" }),
              "text/plain": new Blob([post.plain], { type: "text/plain" }),
            }),
          ]);
          return "copied";
        } catch (error) {
          console.warn("[Inkswell] Rich-text copy refused; copying plain text", error);
        }
      }
      await navigator.clipboard.writeText(post.plain);
      return "fellBack";
    }
    await navigator.clipboard.writeText(format === "html" ? post.html : post.plain);
    return "copied";
  } catch (error) {
    console.error("[Inkswell] Copy for posting: clipboard write failed", error);
    return "failed";
  }
}

class CopyForPostingModal extends FormModal {
  private format: CopyFormat;

  constructor(
    app: App,
    private target: CopyTarget,
    private post: PreparedPost,
    private onMark: (hashes: ReadonlyMap<string, string>) => void
  ) {
    super(app);
    this.cta = null;
    this.format = loadCopyFormat(app.vault.getName());
  }

  protected renderForm(contentEl: HTMLElement): void {
    const post = this.post;
    contentEl.addClass("inkswell-copy-post");
    contentEl.createEl("h3", { text: t("serial.copy.title") });
    contentEl.createEl("p", {
      text: tp("serial.copy.summary", post.words, { title: this.target.title }),
    });

    if (post.todos.length > 0 || post.unknownMarkers.length > 0) {
      const warn = contentEl.createDiv({ cls: "inkswell-copy-post__warning" });
      if (post.todos.length > 0) {
        warn.createEl("p", { text: tp("serial.copy.todos", post.todos.length) });
        const list = warn.createEl("ul");
        for (const token of post.todos.slice(0, TODOS_SHOWN)) list.createEl("li").createEl("code", { text: token });
        const more = post.todos.length - TODOS_SHOWN;
        if (more > 0) list.createEl("li", { text: tp("serial.copy.todosMore", more) });
      }
      if (post.unknownMarkers.length > 0) {
        warn.createEl("p", {
          text: t("serial.copy.unknown", {
            markers: post.unknownMarkers.map((k) => `[${k}: …]`).join("  ·  "),
          }),
        });
      }
    }
    if (post.heading) {
      contentEl.createEl("p", {
        cls: "setting-item-description",
        text: t("serial.copy.heading", { heading: post.heading }),
      });
    }
    if (post.images > 0) {
      contentEl.createEl("p", { cls: "setting-item-description", text: tp("serial.copy.images", post.images) });
    }

    const formatRow = new Setting(contentEl)
      .setName(t("serial.copy.format"))
      .setDesc(t(FORMAT_DESC[this.format]));
    formatRow.addDropdown((d) => {
      for (const f of COPY_FORMATS) d.addOption(f, t(FORMAT_LABEL[f]));
      d.setValue(this.format).onChange((v) => {
        this.format = parseCopyFormat(v);
        formatRow.setDesc(t(FORMAT_DESC[this.format]));
      });
    });

    new Setting(contentEl)
      .addButton((b) => b.setButtonText(t("serial.copy.copyTitle")).onClick(() => this.copyTitle()))
      .addButton((b) => b.setButtonText(t("serial.copy.cta")).setCta().onClick(() => void this.trySubmit()))
      .addButton((b) => b.setButtonText(t("common.cancel")).onClick(() => this.close()));
  }

  /** The heading the copy left out, else the unit's title, for the site's title field. */
  private copyTitle(): void {
    const title = this.post.heading ?? this.target.title;
    const failed = () => new Notice(t("serial.copy.failed"));
    try {
      navigator.clipboard.writeText(title).then(
        () => new Notice(t("serial.copy.titleCopied", { title })),
        failed
      );
    } catch {
      // No clipboard API in this webview: say so instead of failing silently.
      failed();
    }
  }

  protected async submit(): Promise<boolean> {
    const format = this.format;
    // Starts the write before the first await: still inside the tap.
    const outcome = await writeClipboard(format, this.post);
    saveCopyFormat(this.app.vault.getName(), format);
    if (outcome === "failed") {
      new Notice(t("serial.copy.failed"));
      return false;
    }
    this.notifyCopied(
      outcome === "fellBack"
        ? t("serial.copy.fellBack", { title: this.target.title })
        : t(FORMAT_DONE[format], { title: this.target.title })
    );
    return true;
  }

  /** The copied notice, with the Mark button. */
  private notifyCopied(message: string): void {
    const hashes = this.post.hashes;
    const onMark = this.onMark;
    let notice: Notice | null = null;
    const body = createFragment((frag) => {
      frag.createDiv({ text: message });
      const mark = frag.createEl("button", {
        cls: "inkswell-notice-action",
        text: this.target.posted ? t("serial.posted.update") : t("serial.copy.markToday"),
      });
      mark.onclick = (ev) => {
        ev.preventDefault();
        notice?.hide();
        onMark(hashes);
      };
    });
    notice = new Notice(body, COPIED_NOTICE_MS);
  }
}
