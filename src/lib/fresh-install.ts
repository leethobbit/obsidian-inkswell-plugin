/**
 * Is this a new Inkswell install, or a device its data file hasn't reached yet?
 * (#14)
 *
 * With no data.json and no backup at load, Inkswell used to start from the
 * defaults and save them within a second. On a vault that already uses Inkswell
 * (a new phone joining a synced vault before data.json has downloaded, or an
 * iCloud device whose data.json and backups were evicted) the sync tool then
 * uploaded those defaults, and every other device adopted them: custom codex
 * types, Customize changes, goals and the author name were reset everywhere.
 *
 * So saves stay held until the vault can be checked, once the metadata cache is
 * ready: notes only Inkswell writes mean the file is on its way. A Longform
 * index alone counts only when Longform itself isn't installed, so a Longform
 * writer trying Inkswell for the first time starts fresh as before.
 */

import { App, normalizePath } from "obsidian";

/** Frontmatter keys only Inkswell writes (index data, device log notes, codex entries). */
const INKSWELL_KEYS = ["inkswell", "inkswell-log", "codex"] as const;

export async function vaultUsesInkswell(app: App): Promise<boolean> {
  const longformInstalled = await app.vault.adapter.exists(
    normalizePath(`${app.vault.configDir}/plugins/longform`)
  );
  for (const file of app.vault.getMarkdownFiles()) {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion -- cast tames Obsidian's `any`-typed frontmatter
    const fm = app.metadataCache.getFileCache(file)?.frontmatter as Record<string, unknown> | undefined;
    if (!fm) continue;
    if (INKSWELL_KEYS.some((k) => k in fm)) return true;
    if (!longformInstalled && "longform" in fm) return true;
  }
  return false;
}
