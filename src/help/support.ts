/**
 * The quiet "support Inkswell" line shown in Settings (Help group) and at the
 * foot of the Help tab. Passive links only: Obsidian's developer policies allow
 * them without a README disclosure; a pop-up or banner asking for support would
 * need one, so don't turn this into one.
 *
 * The URLs must match `fundingUrl` in manifest.json (Obsidian's plugin list
 * shows those); tests/support-links.test.ts holds the two together.
 */

import { t } from "../i18n";
import { fillTemplate } from "../i18n/dom";

export const SUPPORT_URLS = {
  koFi: "https://ko-fi.com/leethobbit",
  sponsors: "https://github.com/sponsors/leethobbit",
} as const;

/** "Inkswell is free. … on Ko-fi or GitHub Sponsors." with both names as links. */
export function fillSupportLine(parent: HTMLElement): void {
  fillTemplate(parent, t("help.support.line"), {
    koFi: (el) => {
      el.createEl("a", { text: t("help.support.koFi"), href: SUPPORT_URLS.koFi });
    },
    sponsors: (el) => {
      el.createEl("a", { text: t("help.support.sponsors"), href: SUPPORT_URLS.sponsors });
    },
  });
}

/**
 * The same line as a fresh fragment, for a Setting description. Build a new one
 * per render: a fragment empties once it is inserted, and the settings tab's
 * definitions are captured once and rendered again on every open.
 */
export function supportFragment(): DocumentFragment {
  return createFragment((frag) => fillSupportLine(frag.createSpan()));
}
