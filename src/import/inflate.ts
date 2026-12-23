/**
 * The production {@link Inflate}: raw DEFLATE through the platform's
 * `DecompressionStream("deflate-raw")` (Chromium 103+, Safari/iOS 16.4+).
 *
 * There is deliberately no fallback (plan §13 decision 1): on a platform
 * without it the dialog says Word files need a newer system on this device and
 * Markdown still works. Check {@link hasPlatformInflate} before offering .docx.
 */
import { MAX_ENTRY_BYTES } from "./zip-read";
import { ImportReadError, type Inflate } from "./types";

/** True when this platform can inflate raw DEFLATE natively. */
export function hasPlatformInflate(): boolean {
  if (typeof DecompressionStream !== "function") return false;
  try {
    new DecompressionStream("deflate-raw");
    return true;
  } catch {
    return false;
  }
}

/**
 * Inflate with `DecompressionStream`. Stops (as a corrupt entry) once the
 * output passes {@link MAX_ENTRY_BYTES}, so a crafted archive can't fill memory.
 */
export const platformInflate: Inflate = async (raw) => {
  if (!hasPlatformInflate()) {
    throw new ImportReadError("no-inflate", "This device can't decompress Word files");
  }
  const stream = new Blob([new Uint8Array(raw)]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > MAX_ENTRY_BYTES) {
      await reader.cancel();
      throw new ImportReadError("too-large", "A part of the file decompresses to more than 512 MB");
    }
    chunks.push(value);
  }
  if (chunks.length === 1) return chunks[0];
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
};
