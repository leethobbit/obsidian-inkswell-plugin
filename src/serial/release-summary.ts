/**
 * The release summary in words, shared by Publish → Release, the Track buffer
 * card and Home's hero line (serial-works plan D8), so all three say the same
 * thing the same way. Reads a `SerialOverview`; never touches the vault.
 */

import { setIcon } from "obsidian";
import { formatDate, formatNumber, t, tp } from "../i18n";
import type { SerialOverview } from "./overview";
import type { ReleaseState } from "./release-data";

/** A release date as "Fri, Dec 18" in the UI language. */
export function releaseDate(key: string): string {
  return formatDate(key, { weekday: "short", month: "short", day: "numeric" });
}

/** "3 weeks" (whole weeks, rounded down) or "less than a week". */
export function weeksText(weeks: number): string {
  return weeks >= 1 ? tp("serial.release.weeks", Math.floor(weeks)) : t("serial.release.underWeek");
}

/** The headline for the next release: a date, or why there is none. */
export function nextHeadline(o: SerialOverview): string {
  if (o.status === "hiatus") return t("serial.release.hiatus");
  if (o.status === "complete") return t("serial.release.complete");
  if (!o.nextDate) return t("serial.release.noSchedule");
  return releaseDate(o.nextDate);
}

/** What goes up next, or the problem with it. `warn` = the writer should act. */
export function nextDetail(state: ReleaseState): { text: string; warn: boolean } | null {
  const o = state.overview;
  if (o.status === "complete") return null;
  const next = o.summary.next;
  if (next === null) return o.summary.total > 0 ? { text: t("serial.release.nothingLeft"), warn: false } : null;
  if (!o.nextReady) return { text: t("serial.release.nextNotReady", { number: formatNumber(next) }), warn: !!o.nextDate };
  const unit = state.units[next - 1];
  return { text: t("serial.release.nextChapter", { number: formatNumber(next), title: unit.title }), warn: false };
}

/** The buffer's length in time: "3 weeks, until Mon, Jan 4", or null when there's nothing to say. */
export function bufferLasts(o: SerialOverview): string | null {
  if (o.weeks === null || o.summary.buffer === 0 || o.status === "complete") return null;
  const weeks = weeksText(o.weeks);
  return o.bufferUntil ? t("serial.release.lasts", { weeks, date: releaseDate(o.bufferUntil) }) : weeks;
}

/**
 * Home's one-line summary: "Next release Fri, Dec 18 · Buffer 9 chapters, 3
 * weeks". `warn` when the next slot has no ready chapter.
 */
export function homeLine(o: SerialOverview): { text: string; warn: boolean } {
  const parts: string[] = [];
  if (o.status !== "ongoing") parts.push(nextHeadline(o));
  else if (o.nextDate) parts.push(t("serial.release.line.next", { date: releaseDate(o.nextDate) }));
  if (o.status !== "complete") {
    const chapters = tp("serial.release.chapters", o.summary.buffer);
    const weeks = o.summary.buffer > 0 ? o.weeks : null;
    parts.push(
      weeks === null
        ? t("serial.release.line.buffer", { chapters })
        : weeks < 1
          ? t("serial.release.line.bufferUnderWeek", { chapters })
          : t("serial.release.line.bufferWeeks", { chapters, weeks: weeksText(weeks) })
    );
  }
  // A list of facts, not a sentence: the separator is punctuation.
  return { text: parts.join(" · "), warn: !!o.nextDate && !o.nextReady && o.summary.next !== null };
}

/**
 * The Track buffer card's body. `words` resolves to the buffer's word count
 * (null to leave it out); `onOpen` adds the link to Publish → Release.
 */
export function renderReleaseCard(
  body: HTMLElement,
  state: ReleaseState,
  words: Promise<number> | null,
  onOpen: (() => void) | null
): void {
  const o = state.overview;
  const row = (label: string, value: string) => {
    const r = body.createDiv({ cls: "inkswell-stats__row inkswell-release-card__row" });
    r.createSpan({ cls: "inkswell-stats__muted", text: label });
    r.createSpan({ cls: "inkswell-release-card__value", text: value });
    return r;
  };

  row(t("serial.release.next"), nextHeadline(o));
  const detail = nextDetail(state);
  if (detail) {
    const d = body.createDiv({ cls: "inkswell-stats__muted inkswell-release-card__detail", text: detail.text });
    d.toggleClass("is-warning", detail.warn);
  }
  if (o.status !== "complete") {
    row(t("serial.release.buffer"), tp("serial.release.chapters", o.summary.buffer));
    const lasts = bufferLasts(o);
    const sub = body.createDiv({ cls: "inkswell-stats__muted inkswell-release-card__detail" });
    if (lasts) sub.setText(lasts);
    if (words && o.summary.buffer > 0) {
      void words.then((w) => {
        const text = tp("serial.release.words", w);
        sub.setText(lasts ? `${lasts} · ${text}` : text);
      });
    }
  }
  row(t("serial.release.postedCount"), o.ao3);

  if (onOpen) {
    const link = body.createEl("a", { cls: "inkswell-stats__link", href: "#" });
    setIcon(link.createSpan({ cls: "inkswell-release-card__icon" }), "list");
    link.createSpan({ text: t("serial.release.open") });
    link.onclick = (e) => {
      e.preventDefault();
      onOpen();
    };
  }
}
