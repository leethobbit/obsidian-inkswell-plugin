/**
 * Book metadata for pandoc EPUB export. Pure (no Obsidian).
 *
 * Without it pandoc writes an EPUB with an empty `dc:title`, an "UNTITLED"
 * title page and no author, so e-readers list the book as untitled. The
 * writer's own pandoc options win: a key they already pass is left alone, and
 * a metadata file (`--metadata-file`, `--epub-metadata`) means they manage the
 * metadata themselves, so nothing is added.
 */

export interface BookMetadata {
  title: string;
  author: string;
}

/** True for pandoc's EPUB writers (`epub`, `epub2`, `epub3`). */
export function isEpubTarget(to: string): boolean {
  return /^epub[23]?$/i.test(to.trim());
}

/** The metadata keys `args` already sets with `-M` / `--metadata`. */
function keysSet(args: readonly string[]): Set<string> | null {
  const keys = new Set<string>();
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith("--metadata-file") || a.startsWith("--epub-metadata")) return null;
    let spec: string | undefined;
    if (a === "-M" || a === "--metadata") spec = args[++i];
    else if (a.startsWith("--metadata=")) spec = a.slice("--metadata=".length);
    else if (a.startsWith("-M")) spec = a.slice(2);
    if (spec) keys.add(spec.split(/[:=]/)[0].trim().toLowerCase());
  }
  return keys;
}

/**
 * The `--metadata` arguments to put BEFORE the writer's own pandoc options for
 * an EPUB: title and author, each only when it's known and not already set.
 * Empty for every other target.
 */
export function pandocMetadataArgs(to: string, meta: BookMetadata, extraArgs: readonly string[]): string[] {
  if (!isEpubTarget(to)) return [];
  const taken = keysSet(extraArgs);
  if (!taken) return [];
  const out: string[] = [];
  const title = meta.title.trim();
  const author = meta.author.trim();
  if (title && !taken.has("title")) out.push(`--metadata=title:${title}`);
  if (author && !taken.has("author")) out.push(`--metadata=author:${author}`);
  return out;
}
