/**
 * Plan → Threads (serials only; docs/plans/2026-12-serial-plan-pane.md): the
 * plotlines as an open-loop ledger. Open threads come first, the one readers
 * have gone longest without at the top; each shows where it was planted, the
 * last posted chapter that touched it, and the next chapter that picks it up.
 *
 * Threads ARE plotlines (`inkswell.plotlines`, the Grid's columns): status and
 * payoff are two more fields on the same entries, written through
 * `updatePlotlines` against the CURRENT list (gotcha 10). Tagging chapters
 * happens in the Runway, the Inspector and the Grid.
 */

import { App, Notice, TFile } from "obsidian";
import { MessageKey, formatNumber, t, tp } from "../i18n";
import { preserveFocus, tagField } from "../lib/focus-preserve";
import { tryFileOp } from "../lib/notify";
import { promptText } from "../scenes/scene-actions";
import { Plotline, upsertPlotline } from "../outliner/plotgrid";
import { resolveActive } from "../projects/active-project";
import { updatePlotlines } from "../projects/index-writer";
import { ProjectStore } from "../projects/project-store";
import { readReleaseState } from "../serial/release-data";
import { THREAD_STATUSES, ThreadRow, ThreadStatus, needsPickup, sortThreads, threadLedger } from "../serial/threads";
import { renderEmptyStateAction } from "../views/panel-kit";
import type InkswellPlugin from "../../main";

const STATUS_KEYS: Record<ThreadStatus, MessageKey> = {
  open: "threads.status.open",
  resolved: "threads.status.resolved",
  dropped: "threads.status.dropped",
};

export class ThreadsPanel {
  private container: HTMLElement | null = null;
  /** The resolved / dropped list is open (kept for the view's lifetime). */
  private closedOpen = false;

  constructor(
    private app: App,
    private plugin: InkswellPlugin,
    private store: ProjectStore
  ) {}

  softRefresh(): void {
    if (this.container?.isConnected) {
      preserveFocus(this.container, () => this.render(this.container as HTMLElement));
    }
  }

  render(container: HTMLElement): void {
    this.container = container;
    container.empty();
    container.addClass("inkswell-threads");

    const projects = this.store.getProjects();
    const active = resolveActive(projects, this.plugin.activeProject.get());
    const state = active ? readReleaseState(this.app, projects, active) : null;
    if (!state) {
      container.createDiv({ cls: "inkswell-stats__muted", text: t("threads.noProject") });
      return;
    }
    const plotlines = state.project.inkswell?.plotlines ?? [];
    const rows = sortThreads(
      threadLedger(
        plotlines,
        state.units,
        (i) => state.metas[i]?.plotlines,
        state.releases.map((r) => !!r.posted)
      )
    );
    if (rows.length === 0) {
      renderEmptyStateAction(container, t("threads.empty"), [
        { label: t("threads.new"), cta: true, onClick: () => void this.newThread() },
      ]);
      return;
    }

    const bar = container.createDiv({ cls: "inkswell-threads__bar" });
    const add = bar.createEl("button", { cls: "mod-cta", text: t("threads.new") });
    add.type = "button";
    add.setAttribute("aria-label", t("threads.new.aria"));
    add.onclick = () => void this.newThread();

    const open = rows.filter((r) => r.status === "open");
    const closed = rows.filter((r) => r.status !== "open");
    if (open.length > 0) this.table(container, open);
    if (closed.length > 0) {
      const details = container.createEl("details", { cls: "inkswell-audit__section inkswell-threads__closed" });
      details.open = this.closedOpen;
      const summary = details.createEl("summary");
      summary.createSpan({ text: t("threads.closed") });
      summary.createSpan({ cls: "inkswell-release__count", text: formatNumber(closed.length) });
      details.addEventListener("toggle", () => (this.closedOpen = details.open));
      this.table(details, closed);
    }
  }

  private table(parent: HTMLElement, rows: readonly ThreadRow[]): void {
    const table = parent.createDiv({ cls: "inkswell-threads__table" });
    const head = table.createDiv({ cls: "inkswell-threads__row is-head" });
    for (const key of [
      "threads.col.thread",
      "threads.col.planted",
      "threads.col.lastSeen",
      "threads.col.next",
      "threads.col.payoff",
      "threads.col.status",
    ] as const) {
      head.createSpan({ text: t(key) });
    }
    for (const r of rows) this.row(table, r);
  }

  private row(parent: HTMLElement, r: ThreadRow): void {
    const row = parent.createDiv({ cls: "inkswell-threads__row" });
    const name = row.createDiv({ cls: "inkswell-threads__name" });
    const dot = name.createSpan({ cls: "inkswell-threads__dot" });
    if (r.plotline.color) dot.style.backgroundColor = r.plotline.color;
    name.createSpan({ text: r.plotline.title });
    if (r.orphan) name.setAttribute("aria-label", t("threads.orphan"));

    row.createSpan({
      cls: "inkswell-threads__cell",
      text: r.planted === null ? t("threads.notPlanted") : t("threads.chapter", { n: formatNumber(r.planted) }),
    });

    const seen = row.createSpan({ cls: "inkswell-threads__cell" });
    if (r.lastPosted === null || r.postedSince === null) seen.setText(t("threads.unseen"));
    else if (r.postedSince === 0) seen.setText(t("threads.since.zero", { n: formatNumber(r.lastPosted) }));
    else seen.setText(tp("threads.since", r.postedSince, { n: formatNumber(r.lastPosted) }));

    const next = row.createSpan({ cls: "inkswell-threads__cell" });
    if (r.nextPlanned !== null) next.setText(t("threads.chapter", { n: formatNumber(r.nextPlanned) }));
    else if (needsPickup(r)) {
      next.setText(t("threads.nothingAhead"));
      next.addClass("is-warning");
      next.setAttribute("aria-label", t("threads.nothingAhead.desc"));
    }

    const payoff = row.createEl("input", { type: "text", cls: "inkswell-threads__payoff" });
    tagField(payoff, `threads:payoff:${r.plotline.id}`);
    payoff.placeholder = t("threads.payoff.placeholder");
    payoff.value = r.plotline.payoff ?? "";
    payoff.onchange = () => this.save(r, { payoff: payoff.value.trim() || undefined });

    const select = row.createEl("select", { cls: "dropdown inkswell-threads__status" });
    tagField(select, `threads:status:${r.plotline.id}`);
    for (const s of THREAD_STATUSES) select.createEl("option", { value: s, text: t(STATUS_KEYS[s]) });
    select.value = r.status;
    select.onchange = () => {
      const v = select.value as ThreadStatus;
      this.save(r, { status: v === "open" ? undefined : v });
    };
  }

  /**
   * Patch one thread against the CURRENT list. An orphan (a tag with no entry)
   * gets its entry now, so its status or payoff has somewhere to live.
   */
  private save(r: ThreadRow, patch: { status?: string; payoff?: string }): void {
    const file = this.indexFile();
    if (!file) return;
    this.plugin.selfWrites.mark(file.path);
    void tryFileOp(
      () =>
        updatePlotlines(this.app, file, (cur) => {
          const at = cur.findIndex((p) => (r.orphan ? p.title === r.plotline.title : p.id === r.plotline.id));
          const list = at >= 0 ? [...cur] : upsertPlotline(cur, { title: r.plotline.title });
          const i = at >= 0 ? at : list.length - 1;
          const next: Plotline = { ...list[i] };
          const rec = next as unknown as Record<string, unknown>;
          for (const [k, v] of Object.entries(patch)) {
            if (v === undefined) delete rec[k];
            else rec[k] = v;
          }
          list[i] = next;
          return list;
        }),
      t("threads.saveFailed")
    );
  }

  private async newThread(): Promise<void> {
    const title = (await promptText(this.app, { title: t("threads.newTitle"), value: "", multiline: false, cta: t("common.create") }))?.trim();
    if (!title) return;
    const file = this.indexFile();
    if (!file) return;
    const project = this.activeProject();
    if (project?.inkswell?.plotlines?.some((p) => p.title === title)) {
      new Notice(t("threads.exists", { name: title }));
      return;
    }
    this.plugin.selfWrites.mark(file.path);
    await tryFileOp(
      () => updatePlotlines(this.app, file, (cur) => (cur.some((p) => p.title === title) ? cur : upsertPlotline(cur, { title }))),
      t("threads.saveFailed")
    );
  }

  private activeProject() {
    return resolveActive(this.store.getProjects(), this.plugin.activeProject.get());
  }

  private indexFile(): TFile | null {
    const project = this.activeProject();
    const f = project ? this.app.vault.getAbstractFileByPath(project.vaultPath) : null;
    return f instanceof TFile ? f : null;
  }
}
