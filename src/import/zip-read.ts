/**
 * ZIP reader for the .docx importer. PURE (no Obsidian, no Node).
 *
 * Reads the central directory (so local-header data descriptors, flag bit 3,
 * don't matter: sizes and CRCs come from the directory), then hands out one
 * entry at a time: STORED entries are copied, DEFLATE entries go through the
 * injected {@link Inflate} (the platform's `DecompressionStream` in production,
 * `node:zlib` in tests). Every entry is checked against its CRC-32.
 *
 * Failures are typed ({@link ImportReadError}) so the dialog can explain them:
 * not a ZIP at all, a ZIP64 archive (a > 4 GB manuscript isn't a real case),
 * a damaged archive, an encrypted file (a password-protected .docx is an OLE
 * compound file, not a ZIP), or one over the size cap.
 */
import { crc32 } from "../compile/docx/zip";
import { ImportReadError, type Inflate } from "./types";

/** Refuse a .docx bigger than this (plan D11: a manuscript with images, not a photo archive). */
export const MAX_IMPORT_BYTES = 200 * 1024 * 1024;
/** Refuse an entry that claims to inflate past this (one XML part of a ~10M-word book is ~150 MB). */
export const MAX_ENTRY_BYTES = 512 * 1024 * 1024;

export interface ZipEntryInfo {
  /** Name as stored (forward slashes). */
  name: string;
  method: number;
  flags: number;
  crc: number;
  compressedSize: number;
  size: number;
  /** Offset of the local file header. */
  offset: number;
}

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;
const SIG_ZIP64_LOCATOR = 0x07064b50;
const OLE_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

const utf8 = new TextDecoder("utf-8");

export class ZipReader {
  /** Entries by stored name, in central-directory order. */
  readonly entries = new Map<string, ZipEntryInfo>();
  /** Lower-cased name → stored name (OPC part names compare case-insensitively). */
  private readonly folded = new Map<string, string>();

  constructor(
    private readonly data: Uint8Array,
    private readonly inflate: Inflate,
    list: ZipEntryInfo[]
  ) {
    for (const e of list) {
      if (this.entries.has(e.name)) continue; // a duplicate name: the first one wins
      this.entries.set(e.name, e);
      const key = e.name.toLowerCase();
      if (!this.folded.has(key)) this.folded.set(key, e.name);
    }
  }

  /** The stored name for `name` (exact, else case-insensitive), or null. */
  resolve(name: string): string | null {
    const n = name.replace(/\\/g, "/").replace(/^\/+/, "");
    if (this.entries.has(n)) return n;
    return this.folded.get(n.toLowerCase()) ?? null;
  }

  has(name: string): boolean {
    return this.resolve(name) !== null;
  }

  /** Declared (uncompressed) size of an entry, or null when absent. */
  sizeOf(name: string): number | null {
    const key = this.resolve(name);
    return key === null ? null : (this.entries.get(key) as ZipEntryInfo).size;
  }

  /**
   * An entry's bytes (inflated, CRC-checked), or null when there's no such
   * entry. The result never shares memory with the archive.
   */
  async read(name: string): Promise<Uint8Array | null> {
    const key = this.resolve(name);
    if (key === null) return null;
    const e = this.entries.get(key) as ZipEntryInfo;
    const d = this.data;
    if (e.size > MAX_ENTRY_BYTES) throw new ImportReadError("too-large", `ZIP entry ${e.name} is too large`);
    if (e.offset + 30 > d.length) throw corrupt(`local header of ${e.name} is outside the file`);
    const v = view(d);
    if (v.getUint32(e.offset, true) !== SIG_LOCAL) throw corrupt(`bad local header for ${e.name}`);
    const start = e.offset + 30 + v.getUint16(e.offset + 26, true) + v.getUint16(e.offset + 28, true);
    const end = start + e.compressedSize;
    if (end > d.length) throw corrupt(`${e.name} is truncated`);
    const body = d.subarray(start, end);

    let out: Uint8Array;
    if (e.method === 0) {
      out = body.slice();
    } else {
      try {
        out = await this.inflate(body);
      } catch (err) {
        if (err instanceof ImportReadError) throw err;
        throw corrupt(`${e.name} could not be decompressed`);
      }
    }
    if (out.length !== e.size) throw corrupt(`${e.name} has the wrong size`);
    if (crc32(out) !== e.crc) throw corrupt(`${e.name} failed its CRC check`);
    return out;
  }
}

function corrupt(message: string): ImportReadError {
  return new ImportReadError("corrupt", message);
}

function view(d: Uint8Array): DataView {
  return new DataView(d.buffer, d.byteOffset, d.byteLength);
}

function startsWith(d: Uint8Array, bytes: number[]): boolean {
  if (d.length < bytes.length) return false;
  for (let i = 0; i < bytes.length; i++) if (d[i] !== bytes[i]) return false;
  return true;
}

/** Does `d` contain `text` encoded as UTF-16LE (how OLE directory entries name their streams)? */
function containsUtf16(d: Uint8Array, text: string): boolean {
  const first = text.charCodeAt(0);
  outer: for (let i = 0; i + text.length * 2 <= d.length; i++) {
    if (d[i] !== first || d[i + 1] !== 0) continue;
    for (let k = 1; k < text.length; k++) {
      if (d[i + 2 * k] !== text.charCodeAt(k) || d[i + 2 * k + 1] !== 0) continue outer;
    }
    return true;
  }
  return false;
}

/**
 * An OLE compound file: an encrypted .docx (streams `EncryptionInfo` +
 * `EncryptedPackage`) or a legacy .doc (`WordDocument`), which needs "save as
 * .docx" rather than a password.
 */
function oleError(d: Uint8Array): ImportReadError {
  if (containsUtf16(d, "WordDocument") && !containsUtf16(d, "EncryptedPackage")) {
    return new ImportReadError("not-zip", "This is a Word 97–2003 .doc file, not a .docx");
  }
  return new ImportReadError("encrypted", "This file is password-protected");
}

/** Find the end-of-central-directory record (the last one whose comment fits the file). */
function findEocd(d: Uint8Array): number {
  const v = view(d);
  const floor = Math.max(0, d.length - 22 - 0xffff);
  let loose = -1;
  for (let i = d.length - 22; i >= floor; i--) {
    if (v.getUint32(i, true) !== SIG_EOCD) continue;
    const len = v.getUint16(i + 20, true);
    if (i + 22 + len === d.length) return i;
    if (loose < 0 && i + 22 + len <= d.length) loose = i; // trailing bytes after the comment
  }
  return loose;
}

/**
 * Parse a ZIP's central directory. Throws {@link ImportReadError}; never
 * reads past the buffer.
 */
export function openZip(data: Uint8Array, inflate: Inflate): ZipReader {
  if (data.length > MAX_IMPORT_BYTES) throw new ImportReadError("too-large", "The file is larger than 200 MB");
  if (startsWith(data, OLE_MAGIC)) throw oleError(data);

  const eocd = data.length >= 22 ? findEocd(data) : -1;
  if (eocd < 0) {
    if (startsWith(data, [0x50, 0x4b, 0x03, 0x04])) throw corrupt("the archive is truncated (no central directory)");
    throw new ImportReadError("not-zip", "This file is not a .docx (ZIP) archive");
  }
  const v = view(data);
  const disk = v.getUint16(eocd + 4, true);
  const cdDisk = v.getUint16(eocd + 6, true);
  const count = v.getUint16(eocd + 10, true);
  const cdSize = v.getUint32(eocd + 12, true);
  const cdOffset = v.getUint32(eocd + 16, true);
  const zip64Locator = eocd >= 20 && v.getUint32(eocd - 20, true) === SIG_ZIP64_LOCATOR;
  if (zip64Locator || count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw new ImportReadError("zip64", "ZIP64 archives are not supported");
  }
  if (disk !== 0 || cdDisk !== 0) throw corrupt("multi-part archives are not supported");
  if (cdOffset + cdSize > eocd) throw corrupt("the central directory is outside the file");

  const list: ZipEntryInfo[] = [];
  let p = cdOffset;
  for (let k = 0; k < count; k++) {
    if (p + 46 > eocd || v.getUint32(p, true) !== SIG_CENTRAL) throw corrupt("damaged central directory");
    const flags = v.getUint16(p + 8, true);
    const method = v.getUint16(p + 10, true);
    const crc = v.getUint32(p + 16, true);
    const compressedSize = v.getUint32(p + 20, true);
    const size = v.getUint32(p + 24, true);
    const nameLen = v.getUint16(p + 28, true);
    const extraLen = v.getUint16(p + 30, true);
    const commentLen = v.getUint16(p + 32, true);
    const offset = v.getUint32(p + 42, true);
    if (p + 46 + nameLen > eocd) throw corrupt("damaged central directory");
    // Bit 11 marks UTF-8; OOXML part names are ASCII either way, so decode as UTF-8 regardless.
    const name = utf8.decode(data.subarray(p + 46, p + 46 + nameLen)).replace(/\\/g, "/");
    if (compressedSize === 0xffffffff || size === 0xffffffff || offset === 0xffffffff) {
      throw new ImportReadError("zip64", "ZIP64 archives are not supported");
    }
    if (flags & 0x1) throw new ImportReadError("encrypted", "The archive is encrypted");
    const isDir = name.endsWith("/");
    if (!isDir && method !== 0 && method !== 8) throw corrupt(`unsupported compression method ${method}`);
    if (!isDir) list.push({ name, method, flags, crc, compressedSize, size, offset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return new ZipReader(data, inflate, list);
}
