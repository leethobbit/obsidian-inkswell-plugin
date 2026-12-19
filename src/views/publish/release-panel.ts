/**
 * Publish → Release (serial-works plan D8): a serial's release list. Summary
 * cards (next release, buffer, chapters posted), warnings, the schedule and
 * status editor, then the chapters: edited since posting, not posted yet, and
 * posted (newest first).
 *
 * Everything shown first comes from the metadata cache (`readReleaseState`).
 * Word counts (ProjectStats, cached by mtime) and "Edited since posting" (a
 * body fingerprint per posted scene, cached by mtime; plan D4) are filled in
 * afterwards; a newer render drops an older pass. Phones never get here
 * (Publish redirects; plan decision 4): they use the scene menus, Track and
 * Home.
 */

import { App, Menu, Setting, TFile, setIcon } from "obsidian";
import { MessageKey, formatDate, formatNumber, t, tp } from "../../i18n";
import { preserveFocus, tagField } from "../../lib/focus-preserve";
import { parseNote } from "../../lib/frontmatter";
import { resolveActive } from "../../projects/active-project";
import { ProjectStats } from "../../projects/project-stats";
import { ProjectStore } from "../../projects/project-store";
import { sceneStatuses } from "../../scenes/scene-meta";
import { PostedBodyCache, PostedScene, scanEdited } from "../../serial/edited-scan";
import { ReleaseState, readReleaseState, withWords } from "../../serial/release-data";
import { addReleaseMenuItems, copyUnitForPosting } from "../../serial/release-menu";
import { bufferLasts, nextDetail, nextHeadline, releaseDate } from "../../serial/release-summary";
import {
  DEFAULT_BUFFER_FROM,
  SERIAL_STATUSES,
  SerialPatch,
  SerialSettings,
  SerialStatus,
  WEEKDAYS,
  Weekday,
  bufferFromOf,
} from "../../serial/settings";
import { updateStorySerial } from "../../serial/story-actions";
import type { UnitRelease } from "../../serial/units";
import type InkswellPlugin from "../../../main";

const STATUS_KEYS: Record<SerialStatus, MessageKey> = {
  ongoing: "serial.status.ongoing",
  complete: "serial.status.complete",
  hiatus: "serial.status.hiatus",
};

/** A Monday, for naming the weekdays in the UI language. */
const A_MONDAY = "2026-12-14";

type ListId = "edited" | "upnext" | "posted";

export class ReleasePanel {
  private container: HTMLElement | null = null;
  /** Which lists are open (kept for the view's lifetime). */
  private open = new Set<ListId>(["edited", "upnext"]);
  /** Schedule section open? null = the default (open while no release days are set). */
  private settingsOpen: boolean | null = null;
  /** Bumped by every render: an async pass from an older render stops. */
  private generation = 0;
  private bodies: PostedBodyCache<TFile>;
  /** The last scan's edited scene paths, shown at once by the next render. */
  private editedPaths = new Set<string>();
  /** Words per scene path from the last pass (null until one finished). */
  private words: Map<string, number> | null = null;

  constructor(
    private app: App,
    private plugin: InkswellPlugin,
    private store: ProjectStore,
    private stats: ProjectStats,
    private openScene: (path: string) => void
  ) {
    this.bodies = new PostedBodyCache<TFile>(async (f) => parseNote(await this.app.vault.cachedRead(f)).body);
  }

  /** Re-render in place after our own writes (a settings field, a posting action). */
  softRefresh(): void {
    if (this.container?.isConnected) {
      preserveFocus(this.container, () => this.render(this.container as HTMLElement));
    }
  }

  render(container: HTMLElement): void {
    this.container = container;
    container.empty();
    container.addClass("inkswell-release");
    const gen = ++this.generation;

    const projects = this.store.getProjects();
    const active = resolveActive(projects, this.plugin.activeProject.get());
    const read = active ? readReleaseState(this.app, projects, active) : null;
    if (!read) {
      container.createDiv({ cls: "inkswell-stats__muted", text: t("publish.noProject") });
      return;
    }
    const state = this.words ? withWords(read, this.wordsOf(read, this.words)) : read;

    const cards = this.renderCards(container, state);
    this.renderWarnings(container, state);
    this.renderSettings(container, state);
    const lists = container.createDiv({ cls: "inkswell-release__lists" });
    const paint = (s: ReleaseState) => {
      lists.empty();
      this.renderLists(lists, s);
    };
    paint(state);
    void this.fillLater(read, gen, cards, paint);
  }

  // --- Summary --------------------------------------------------------------

  private renderCards(parent: HTMLElement, state: ReleaseState): { bufferSub: HTMLElement } {
    const o = state.overview;
    const row = parent.createDiv({ cls: "inkswell-stats__overview inkswell-release__cards" });
    const card = (icon: string, value: string, label: string) => {
      const c = row.createDiv({ cls: "inkswell-stats__card" });
      setIcon(c.createSpan({ cls: "inkswell-stats__card-icon" }), icon);
      c.createDiv({ cls: "inkswell-stats__card-value", text: value });
      c.createDiv({ cls: "inkswell-stats__card-label", text: label });
      return c;
    };

    const next = card("calendar-clock", nextHeadline(o), t("serial.release.next"));
    const detail = nextDetail(state);
    if (detail) {
      next
        .createDiv({ cls: "inkswell-release__cardsub", text: detail.text })
        .toggleClass("is-warning", detail.warn);
    }
    // Release day's one job: copy the chapter that goes up next.
    const nextUnit = o.status !== "complete" && o.nextReady && o.summary.next !== null ? state.units[o.summary.next - 1] : null;
    const nextScene = nextUnit ? state.project.scenes[nextUnit.indices[0]] : undefined;
    if (nextScene) {
      const copy = next.createEl("button", { cls: "inkswell-release__cardbtn", text: t("serial.copy.menu") });
      copy.type = "button";
      copy.onclick = () => copyUnitForPosting(this.plugin, state.project, nextScene.title);
    }

    const buffer = card("layers", tp("serial.release.chapters", o.summary.buffer), t("serial.release.buffer"));
    const bufferSub = buffer.createDiv({ cls: "inkswell-release__cardsub" });
    this.setBufferSub(bufferSub, state);

    const posted = card("send", o.ao3, t("serial.release.postedCount"));
    const last = lastPosted(state.releases);
    if (last) {
      posted.createDiv({
        cls: "inkswell-release__cardsub",
        text: t("serial.release.lastPosted", { date: formatDate(last) }),
      });
    }
    return { bufferSub };
  }

  private setBufferSub(el: HTMLElement, state: ReleaseState): void {
    const parts: string[] = [];
    const lasts = bufferLasts(state.overview);
    if (lasts) parts.push(lasts);
    if (this.words && this.plugin.settings.showWordCounts && state.overview.summary.buffer > 0) {
      parts.push(tp("serial.release.words", state.overview.summary.bufferWords));
    }
    el.setText(parts.join(" · "));
  }

  private renderWarnings(parent: HTMLElement, state: ReleaseState): void {
    const o = state.overview;
    const notes: string[] = [];
    const gaps = o.summary.gaps;
    if (gaps.length > 0) {
      const shown = gaps.slice(0, 10).map(formatNumber).join(", ");
      notes.push(tp("serial.release.gaps", gaps.length, { numbers: gaps.length > 10 ? `${shown}, …` : shown }));
    }
    if (o.summary.readyLater > 0 && o.status !== "complete") {
      notes.push(tp("serial.release.readyLater", o.summary.readyLater));
    }
    if (!o.schedule && o.status === "ongoing") notes.push(t("serial.release.setDays"));
    if (notes.length === 0) return;
    const box = parent.createDiv({ cls: "inkswell-release__notes" });
    for (const n of notes) box.createDiv({ cls: "inkswell-release__note", text: n });
  }

  // --- Schedule and status ---------------------------------------------------

  private renderSettings(parent: HTMLElement, state: ReleaseState): void {
    const settings = state.settings;
    const details = parent.createEl("details", { cls: "inkswell-audit__section inkswell-release__settings" });
    details.open = this.settingsOpen ?? !settings.schedule;
    details.createEl("summary", { text: t("serial.settings.title") });
    details.addEventListener("toggle", () => {
      this.settingsOpen = details.open;
    });
    const body = details.createDiv({ cls: "inkswell-audit__body" });

    new Setting(body)
      .setName(t("serial.settings.status"))
      .setDesc(t("serial.settings.statusDesc"))
      .addDropdown((d) => {
        for (const s of SERIAL_STATUSES) d.addOption(s, t(STATUS_KEYS[s]));
        d.setValue(settings.status ?? "ongoing");
        tagField(d.selectEl, "release:status");
        d.selectEl.onchange = () => this.save({ status: d.getValue() === "ongoing" ? undefined : (d.getValue() as SerialSettings["status"]) });
      });

    const days = new Setting(body).setName(t("serial.settings.days")).setDesc(t("serial.settings.daysDesc"));
    const strip = days.controlEl.createDiv({ cls: "inkswell-release__days" });
    const chosen = new Set<Weekday>(settings.schedule?.days ?? []);
    for (const day of this.weekOrder()) {
      const b = strip.createEl("button", { cls: "inkswell-release__day", text: this.dayLabel(day) });
      b.type = "button";
      const on = chosen.has(day);
      b.toggleClass("is-active", on);
      b.setAttribute("aria-pressed", String(on));
      b.onclick = () => {
        // Optimistic: the button shows the new state at once, and the write
        // adds or removes this one day against the CURRENT stored schedule,
        // so quick clicks before the panel re-renders all land (gotcha 10).
        const want = !b.hasClass("is-active");
        b.toggleClass("is-active", want);
        b.setAttribute("aria-pressed", String(want));
        this.save((cur) => {
          const set = new Set<Weekday>(cur.schedule?.days ?? []);
          if (want) set.add(day);
          else set.delete(day);
          const list = WEEKDAYS.filter((d) => set.has(d));
          const perDay = cur.schedule?.perDay;
          return { schedule: list.length === 0 ? undefined : perDay ? { days: list, perDay } : { days: list } };
        });
      };
    }

    new Setting(body).setName(t("serial.settings.perDay")).addText((text) => {
      text.inputEl.type = "number";
      text.inputEl.min = "1";
      text.inputEl.addClass("inkswell-release__num-input");
      text.setValue(String(settings.schedule?.perDay ?? 1));
      text.setDisabled(!settings.schedule);
      tagField(text.inputEl, "release:perDay");
      text.inputEl.onchange = () => {
        const n = Math.floor(Number(text.inputEl.value));
        const perDay = Number.isFinite(n) && n > 1 ? n : undefined;
        this.save((cur) =>
          cur.schedule ? { schedule: perDay ? { days: cur.schedule.days, perDay } : { days: cur.schedule.days } } : {}
        );
      };
    });

    new Setting(body)
      .setName(t("serial.settings.bufferFrom"))
      .setDesc(t("serial.settings.bufferFromDesc"))
      .addDropdown((d) => {
        const from = bufferFromOf(settings);
        // Offer the visible statuses, plus the stored one if the writer hid it since.
        for (const s of sceneStatuses(this.plugin.settings.listOverrides["scene.status"])) {
          if (!s.hidden || s.id === from) d.addOption(s.id, s.label);
        }
        d.setValue(from);
        tagField(d.selectEl, "release:bufferFrom");
        d.selectEl.onchange = () => {
          const v = d.getValue() as SerialSettings["bufferFrom"];
          this.save({ bufferFrom: v === DEFAULT_BUFFER_FROM ? undefined : v });
        };
      });

    new Setting(body)
      .setName(t("serial.settings.planned"))
      .setDesc(t("serial.settings.plannedDesc"))
      .addText((text) => {
        text.inputEl.type = "number";
        text.inputEl.min = "1";
        text.inputEl.addClass("inkswell-release__num-input");
        text.setValue(settings.plannedChapters ? String(settings.plannedChapters) : "");
        tagField(text.inputEl, "release:planned");
        text.inputEl.onchange = () => {
          const n = Math.floor(Number(text.inputEl.value));
          this.save({ plannedChapters: Number.isFinite(n) && n >= 1 ? n : undefined });
        };
      });
  }

  /** The release days in the writer's week order (Track's week-start setting). */
  private weekOrder(): Weekday[] {
    return this.plugin.settings.weekStart === "sunday" ? ["sun", ...WEEKDAYS.slice(0, 6)] : [...WEEKDAYS];
  }

  /** A weekday's short name in the UI language ("Mon"). */
  private dayLabel(day: Weekday): string {
    const d = new Date(`${A_MONDAY}T12:00:00`);
    d.setDate(d.getDate() + WEEKDAYS.indexOf(day));
    return formatDate(d, { weekday: "short" });
  }

  private save(patch: SerialPatch | ((cur: SerialSettings) => SerialPatch)): void {
    const projects = this.store.getProjects();
    const active = resolveActive(projects, this.plugin.activeProject.get());
    if (!active) return;
    void updateStorySerial(this.app, projects, active, patch, (p) => this.plugin.selfWrites.mark(p));
  }

  // --- The chapters -----------------------------------------------------------

  private renderLists(parent: HTMLElement, state: ReleaseState): void {
    const rels = state.releases;
    if (rels.length === 0) {
      parent.createDiv({ cls: "inkswell-stats__muted", text: t("serial.list.empty") });
      return;
    }
    const edited = rels.filter((r) => r.posted && this.unitEdited(state, r));
    const unposted = rels.filter((r) => !r.posted);
    const posted = rels.filter((r) => r.posted).reverse();

    if (edited.length > 0) {
      this.list(parent, "edited", t("serial.list.edited"), edited.length, (host) => {
        host.createDiv({ cls: "inkswell-stats__muted inkswell-release__listdesc", text: t("serial.list.editedDesc") });
        for (const r of edited) this.row(host, state, r);
      });
    }
    if (unposted.length > 0) {
      this.list(parent, "upnext", t("serial.list.upNext"), unposted.length, (host) => {
        for (const r of unposted) this.row(host, state, r);
      });
    }
    if (posted.length > 0) {
      this.list(parent, "posted", t("serial.list.posted"), posted.length, (host) => {
        for (const r of posted) this.row(host, state, r);
      });
    }
  }

  /** A collapsible list whose rows are built only while it's open (a long serial has 1,000+). */
  private list(parent: HTMLElement, id: ListId, title: string, count: number, build: (host: HTMLElement) => void): void {
    const details = parent.createEl("details", { cls: "inkswell-audit__section inkswell-release__list" });
    const summary = details.createEl("summary");
    summary.createSpan({ text: title });
    summary.createSpan({ cls: "inkswell-release__count", text: formatNumber(count) });
    const host = details.createDiv({ cls: "inkswell-release__rows" });
    let built = false;
    const ensure = () => {
      if (built || !details.open) return;
      built = true;
      build(host);
    };
    details.open = this.open.has(id);
    ensure();
    details.addEventListener("toggle", () => {
      if (details.open) this.open.add(id);
      else this.open.delete(id);
      ensure();
    });
  }

  private row(parent: HTMLElement, state: ReleaseState, r: UnitRelease): void {
    const first = r.unit.indices[0];
    const firstFile = state.files[first];
    const sceneTitle = state.project.scenes[first]?.title ?? r.unit.title;
    const row = parent.createDiv({ cls: "inkswell-release__row" });
    row.createSpan({ cls: "inkswell-release__num", text: formatNumber(r.unit.number) });

    const title = row.createEl("a", { cls: "inkswell-release__title", text: r.unit.title, href: "#" });
    title.setAttribute("aria-label", t("serial.row.open", { title: r.unit.title }));
    title.onclick = (e) => {
      e.preventDefault();
      if (firstFile) this.openScene(firstFile.path);
    };

    const words = row.createSpan({ cls: "inkswell-release__words" });
    if (this.words && this.plugin.settings.showWordCounts) {
      words.setText(
        r.target > 0
          ? t("serial.row.wordsOfTarget", { words: formatNumber(r.words), target: formatNumber(r.target) })
          : formatNumber(r.words)
      );
      words.toggleClass("is-met", r.target > 0 && r.words >= r.target);
    }

    const st = this.rowState(state, r);
    const badge = row.createSpan({ cls: `inkswell-release__state is-${st.kind}`, text: st.text });
    if (st.tip) badge.setAttribute("aria-label", st.tip);

    // Copy for posting is the list's main action: a button on every row, not
    // only in the menu (the empty cell keeps a unit with no note aligned).
    if (r.unit.indices.some((i) => state.files[i])) {
      const copyBtn = row.createEl("button", { cls: "clickable-icon inkswell-release__copy" });
      copyBtn.type = "button";
      setIcon(copyBtn, "clipboard-copy");
      copyBtn.setAttribute("aria-label", t("serial.copy.menu"));
      copyBtn.onclick = () => copyUnitForPosting(this.plugin, state.project, sceneTitle);
    } else {
      row.createSpan();
    }

    const menuBtn = row.createEl("button", { cls: "clickable-icon inkswell-release__menu" });
    menuBtn.type = "button";
    setIcon(menuBtn, "more-horizontal");
    menuBtn.setAttribute("aria-label", t("serial.row.actions"));
    const showMenu = (e: MouseEvent) => {
      e.preventDefault();
      const menu = new Menu();
      menu.addItem((i) =>
        i
          .setTitle(t("serial.row.open", { title: r.unit.title }))
          .setIcon("pencil")
          .onClick(() => firstFile && this.openScene(firstFile.path))
      );
      addReleaseMenuItems(menu, this.plugin, state.project, sceneTitle);
      menu.showAtMouseEvent(e);
    };
    menuBtn.onclick = showMenu;
    row.addEventListener("contextmenu", showMenu);
  }

  private rowState(state: ReleaseState, r: UnitRelease): { kind: string; text: string; tip?: string } {
    const o = state.overview;
    if (r.posted) {
      if (this.unitEdited(state, r)) return { kind: "edited", text: t("serial.row.edited") };
      return { kind: "posted", text: t("serial.row.posted", { date: formatDate(r.posted) }) };
    }
    if (r.partlyPosted) return { kind: "partly", text: t("serial.row.partly") };
    if (o.summary.gaps.includes(r.unit.number)) {
      return { kind: "skipped", text: t("serial.row.skipped"), tip: t("serial.row.skippedDesc") };
    }
    const date = o.scheduled.get(r.unit.number);
    if (date) return { kind: "scheduled", text: t("serial.row.scheduled", { date: releaseDate(date) }) };
    if (r.ready) return { kind: "ready", text: t("serial.row.ready") };
    return { kind: "not-ready", text: t("serial.row.notReady") };
  }

  private unitEdited(state: ReleaseState, r: UnitRelease): boolean {
    return r.unit.indices.some((i) => {
      const f = state.files[i];
      return !!f && this.editedPaths.has(f.path);
    });
  }

  // --- Filled in afterwards ---------------------------------------------------

  /** Word counts, then the edited scan; repaints the lists when either changed what they show. */
  private async fillLater(
    read: ReleaseState,
    gen: number,
    cards: { bufferSub: HTMLElement },
    paint: (s: ReleaseState) => void
  ): Promise<void> {
    const current = () => gen === this.generation;
    let state = read;
    let repaint = false;

    if (this.plugin.settings.showWordCounts) {
      const words = new Map<string, number>();
      for (const f of read.files) {
        if (f) words.set(f.path, await this.stats.sceneWords(f.path));
        if (!current()) return;
      }
      const changed = !this.words || !sameMap(words, this.words);
      this.words = words;
      state = withWords(read, this.wordsOf(read, words));
      this.setBufferSub(cards.bufferSub, state);
      repaint = changed;
    }

    const posted: PostedScene<TFile>[] = [];
    for (const r of read.releases) {
      if (!r.posted) continue;
      for (const i of r.unit.indices) {
        const f = read.files[i];
        if (f) posted.push({ file: f, postedHash: read.posted[i].postedHash });
      }
    }
    this.bodies.retain(new Set(posted.map((p) => p.file.path)));
    const edited = await scanEdited(posted, this.bodies, current);
    if (!edited) return;
    if (!sameSet(edited, this.editedPaths)) {
      this.editedPaths = edited;
      repaint = true;
    }
    if (repaint && current()) paint(state);
  }

  /** Words by manuscript index. */
  private wordsOf(state: ReleaseState, words: ReadonlyMap<string, number>): number[] {
    return state.files.map((f) => (f ? words.get(f.path) ?? 0 : 0));
  }
}

/** The latest posted date across the units, or null. */
function lastPosted(releases: readonly UnitRelease[]): string | null {
  let last: string | null = null;
  for (const r of releases) if (r.posted && (!last || r.posted > last)) last = r.posted;
  return last;
}

function sameMap(a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>): boolean {
  if (a.size !== b.size) return false;
  for (const [k, v] of a) if (b.get(k) !== v) return false;
  return true;
}

function sameSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const x of a) if (!b.has(x)) return false;
  return true;
}
