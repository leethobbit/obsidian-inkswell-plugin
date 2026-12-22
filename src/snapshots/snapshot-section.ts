/**
 * Scene snapshots in the Scene panel (Write's side panel): take one, and per
 * snapshot Compare, Restore and a menu (Open as note, Edit label, Delete).
 */

import { Menu, TFile, setIcon } from "obsidian";
import { formatNumber, t, tp } from "../i18n";
import { countWords } from "../lib/wordcount";
import { splitFrontmatter } from "../lib/frontmatter";
import { confirmDelete, openScene, promptText } from "../scenes/scene-actions";
import { SnapshotContext, cacheReady, compareSnapshot, restoreSnapshot, sceneSnapshotFolder, takeSnapshot } from "./snapshot-actions";
import { SceneSnapshot, deleteSnapshot, listSnapshots, setSnapshotLabel } from "./snapshot-io";
import { snapshotDate, snapshotName } from "./snapshot-modals";

/** Whether the section is open, kept for the session (it re-renders on every scene switch). */
let sectionOpen = false;

/** Render the section into `host` (nothing when the note isn't a scene of a book). */
export function renderSnapshotSection(host: HTMLElement, ctx: SnapshotContext, scene: TFile): void {
  const folder = sceneSnapshotFolder(ctx.store, scene);
  if (!folder) return;
  const section = host.createEl("details", { cls: "inkswell-inspector__snapshots" });
  section.open = sectionOpen;
  section.addEventListener("toggle", () => {
    sectionOpen = section.open;
  });

  const draw = (): void => {
    section.empty();
    const list = listSnapshots(ctx.app, scene, folder);
    section.createEl("summary", {
      text: list.length ? t("snapshot.section.count", { count: formatNumber(list.length) }) : t("snapshot.section"),
    });

    const take = section.createEl("button", { cls: "inkswell-snapshot__take" });
    setIcon(take.createSpan({ cls: "inkswell-snapshot__takeicon" }), "camera");
    take.createSpan({ text: t("snapshot.take") });
    take.onclick = () => {
      void takeSnapshot(ctx, scene).then((file) => {
        if (file) draw();
      });
    };

    if (list.length === 0) {
      section.createDiv({ cls: "inkswell-stats__muted inkswell-snapshot__empty", text: t("snapshot.empty") });
      return;
    }

    const rows = section.createDiv({ cls: "inkswell-snapshot__list" });
    // The scene's length now, for "N more / fewer than now": the live text when open.
    const nowWords = (async (): Promise<number> => {
      const live = ctx.live?.text(scene.path);
      const text = live ?? splitFrontmatter(await ctx.app.vault.cachedRead(scene)).body;
      return countWords(text);
    })();
    for (const snap of list) renderRow(rows, ctx, scene, snap, nowWords, draw);
  };
  draw();
}

function renderRow(
  parent: HTMLElement,
  ctx: SnapshotContext,
  scene: TFile,
  snap: SceneSnapshot,
  nowWords: Promise<number>,
  redraw: () => void
): void {
  const row = parent.createDiv({ cls: "inkswell-snapshot__row" });
  const text = row.createDiv({ cls: "inkswell-snapshot__text" });
  text.createDiv({ cls: "inkswell-snapshot__name", text: snapshotName(snap.meta) });
  const sub = text.createDiv({ cls: "inkswell-snapshot__sub" });
  const parts = [tp("common.words", snap.meta.words)];
  if (snap.meta.label) parts.unshift(snapshotDate(snap.meta));
  sub.setText(parts.join(" · "));
  void nowWords.then((now) => {
    const diff = snap.meta.words - now;
    const vs =
      diff === 0
        ? t("snapshot.vsNow.same")
        : t(diff > 0 ? "snapshot.vsNow.more" : "snapshot.vsNow.less", { diff: formatNumber(Math.abs(diff)) });
    sub.setText([...parts, vs].join(" · "));
  });

  const actions = row.createDiv({ cls: "inkswell-snapshot__actions" });
  const compare = actions.createEl("button", { text: t("snapshot.compare"), attr: { "aria-label": t("snapshot.compare.aria") } });
  compare.onclick = () => void compareSnapshot(ctx, scene, snap, redraw);
  const restore = actions.createEl("button", { text: t("snapshot.restore"), attr: { "aria-label": t("snapshot.restore.aria") } });
  restore.onclick = () => {
    void restoreSnapshot(ctx, scene, snap).then((done) => {
      if (done) redraw();
    });
  };
  const more = actions.createEl("button", { cls: "clickable-icon", attr: { "aria-label": t("snapshot.more") } });
  setIcon(more, "more-horizontal");
  more.onclick = (e) => {
    const menu = new Menu();
    menu.addItem((item) =>
      item
        .setTitle(t("snapshot.openNote"))
        .setIcon("file-text")
        .onClick(() => openScene(ctx.app, snap.file))
    );
    menu.addItem((item) =>
      item
        .setTitle(t("snapshot.editLabel"))
        .setIcon("pencil")
        .onClick(async () => {
          const label = await promptText(ctx.app, {
            title: t("snapshot.editLabel.title"),
            value: snap.meta.label ?? "",
            multiline: false,
            cta: t("common.save"),
          });
          if (label === null) return;
          const reread = cacheReady(ctx.app, snap.file, true);
          await setSnapshotLabel(ctx.app, snap.file, label);
          await reread;
          redraw();
        })
    );
    menu.addSeparator();
    menu.addItem((item) =>
      item
        .setTitle(t("snapshot.delete"))
        .setIcon("trash-2")
        .onClick(async () => {
          if (!(await confirmDelete(ctx.app, t("snapshot.delete.confirm", { name: snapshotName(snap.meta) })))) return;
          await deleteSnapshot(ctx.app, snap.file);
          redraw();
        })
    );
    menu.showAtMouseEvent(e);
  };
}
