/** Test-only: read back the ZIPs the built-in Word and EPUB writers make, and check their XML. */
import { inflateRawSync } from "node:zlib";
import { expect } from "vitest";
import { crc32 } from "../../src/compile/docx/zip";

/** Every entry by name, checked against its sizes and checksum. */
export function unzip(data: Uint8Array): Map<string, Uint8Array> {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let eocd = data.length - 22;
  while (eocd >= 0 && v.getUint32(eocd, true) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error("no EOCD");
  const count = v.getUint16(eocd + 10, true);
  let at = v.getUint32(eocd + 16, true);
  const out = new Map<string, Uint8Array>();
  for (let n = 0; n < count; n++) {
    expect(v.getUint32(at, true)).toBe(0x02014b50);
    const method = v.getUint16(at + 10, true);
    const crc = v.getUint32(at + 16, true);
    const csize = v.getUint32(at + 20, true);
    const usize = v.getUint32(at + 24, true);
    const nameLen = v.getUint16(at + 28, true);
    const extraLen = v.getUint16(at + 30, true);
    const commentLen = v.getUint16(at + 32, true);
    const local = v.getUint32(at + 42, true);
    const name = new TextDecoder().decode(data.subarray(at + 46, at + 46 + nameLen));
    expect(v.getUint32(local, true)).toBe(0x04034b50);
    const lNameLen = v.getUint16(local + 26, true);
    const lExtraLen = v.getUint16(local + 28, true);
    const body = data.subarray(local + 30 + lNameLen + lExtraLen, local + 30 + lNameLen + lExtraLen + csize);
    const raw = method === 8 ? new Uint8Array(inflateRawSync(body)) : body;
    expect(raw.length).toBe(usize);
    expect(crc32(raw)).toBe(crc);
    out.set(name, raw);
    at += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

/** Minimal well-formedness: balanced tags, no raw `<`/`&` in text or attributes. */
export function assertWellFormed(xml: string): void {
  const body = xml.replace(/^<\?xml[^>]*\?>\s*/, "");
  const stack: string[] = [];
  const tagRe = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+="[^"<]*")*)\s*(\/?)>/g;
  let last = 0;
  for (let m = tagRe.exec(body); m; m = tagRe.exec(body)) {
    const between = body.slice(last, m.index);
    expect(between, `stray markup before <${m[2]}>`).not.toMatch(/[<>]/);
    expect(between).not.toMatch(/&(?!amp;|lt;|gt;|quot;|apos;)/);
    expect(m[3]).not.toMatch(/&(?!amp;|lt;|gt;|quot;|apos;)/);
    if (m[1]) expect(stack.pop(), `unbalanced </${m[2]}>`).toBe(m[2]);
    else if (!m[4]) stack.push(m[2]);
    last = tagRe.lastIndex;
  }
  expect(body.slice(last).trim()).toBe("");
  expect(stack).toEqual([]);
}
