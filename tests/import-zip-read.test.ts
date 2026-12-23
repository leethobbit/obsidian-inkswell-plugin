import { describe, expect, it } from "vitest";
import { zip } from "../src/compile/docx/zip";
import { ImportReadError, type ReadErrorCode } from "../src/import/types";
import { MAX_ENTRY_BYTES, MAX_IMPORT_BYTES, openZip } from "../src/import/zip-read";
import { nodeInflate, rawZip } from "./helpers/docx-fixture";

const enc = new TextEncoder();
const dec = new TextDecoder();
const text = (s: string) => enc.encode(s);
const big = text("The quick brown fox jumps over the lazy dog. ".repeat(50));

async function codeOf(fn: () => unknown): Promise<ReadErrorCode | "ok" | "raw"> {
  try {
    await fn();
    return "ok";
  } catch (e) {
    return e instanceof ImportReadError ? e.code : "raw";
  }
}

describe("zip-read: entries", () => {
  it("reads STORED and DEFLATE entries and checks them", async () => {
    const data = rawZip([
      { name: "a.txt", data: text("stored"), method: 0 },
      { name: "b.txt", data: big, method: 8 },
    ]);
    const z = openZip(data, nodeInflate);
    expect([...z.entries.keys()]).toEqual(["a.txt", "b.txt"]);
    expect(dec.decode((await z.read("a.txt")) as Uint8Array)).toBe("stored");
    expect(await z.read("b.txt")).toEqual(big);
    expect(await z.read("missing.txt")).toBeNull();
  });

  it("reads the export's own zip() output (STORED)", async () => {
    const data = await zip([{ name: "word/document.xml", data: big }], { compress: false });
    expect(await openZip(data, nodeInflate).read("word/document.xml")).toEqual(big);
  });

  it("ignores local sizes when the data-descriptor flag is set (sizes come from the directory)", async () => {
    const data = rawZip([{ name: "d.xml", data: big, flags: 0x0808 }, { name: "e.xml", data: text("after"), method: 0, flags: 0x0808 }]);
    const z = openZip(data, nodeInflate);
    expect(await z.read("d.xml")).toEqual(big);
    expect(dec.decode((await z.read("e.xml")) as Uint8Array)).toBe("after");
  });

  it("decodes UTF-8 names and looks parts up case-insensitively", async () => {
    const data = rawZip([{ name: "word/media/Bild_ä_画像.PNG", data: text("img"), method: 0 }]);
    const z = openZip(data, nodeInflate);
    expect(z.has("word/media/Bild_ä_画像.PNG")).toBe(true);
    expect(z.resolve("/word/media/bild_ä_画像.png")).toBe("word/media/Bild_ä_画像.PNG");
    expect(z.sizeOf("word/media/bild_ä_画像.png")).toBe(3);
  });

  it("returns a copy for STORED entries (images must not pin the whole archive)", async () => {
    const data = rawZip([{ name: "a", data: text("abc"), method: 0 }]);
    const out = (await openZip(data, nodeInflate).read("a")) as Uint8Array;
    expect(out.buffer).not.toBe(data.buffer);
  });

  it("keeps the first of two entries with the same name", async () => {
    const data = rawZip([
      { name: "x", data: text("first"), method: 0 },
      { name: "x", data: text("second"), method: 0 },
    ]);
    expect(dec.decode((await openZip(data, nodeInflate).read("x")) as Uint8Array)).toBe("first");
  });

  it("finds the directory behind an archive comment", async () => {
    const data = rawZip([{ name: "a", data: text("abc"), method: 0 }], { comment: "inkswell:compile" });
    expect(dec.decode((await openZip(data, nodeInflate).read("a")) as Uint8Array)).toBe("abc");
  });
});

describe("zip-read: typed errors", () => {
  it("not a zip", async () => {
    expect(await codeOf(() => openZip(text("Just some text, not an archive at all."), nodeInflate))).toBe("not-zip");
    expect(await codeOf(() => openZip(new Uint8Array(0), nodeInflate))).toBe("not-zip");
  });

  it("a password-protected .docx (OLE compound file) is encrypted; a .doc is not-zip", async () => {
    const ole = (stream: string) => {
      const b = new Uint8Array(2048);
      b.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
      const name = new Uint8Array(stream.length * 2);
      for (let i = 0; i < stream.length; i++) name[2 * i] = stream.charCodeAt(i);
      b.set(name, 1024);
      return b;
    };
    expect(await codeOf(() => openZip(ole("EncryptedPackage"), nodeInflate))).toBe("encrypted");
    expect(await codeOf(() => openZip(ole("WordDocument"), nodeInflate))).toBe("not-zip");
  });

  it("an encrypted zip entry", async () => {
    const data = rawZip([{ name: "a", data: text("abc"), method: 0, flags: 0x0801 }]);
    expect(await codeOf(() => openZip(data, nodeInflate))).toBe("encrypted");
  });

  it("ZIP64: by EOCD sentinel, by entry sentinel, by locator", async () => {
    const one = [{ name: "a", data: text("abc"), method: 0 }];
    expect(await codeOf(() => openZip(rawZip(one, { eocdCount: 0xffff }), nodeInflate))).toBe("zip64");
    expect(await codeOf(() => openZip(rawZip([{ ...one[0], size: 0xffffffff }]), nodeInflate))).toBe("zip64");
    expect(await codeOf(() => openZip(rawZip(one, { zip64Locator: true }), nodeInflate))).toBe("zip64");
  });

  it("truncated archives and damaged directories are corrupt", async () => {
    const data = rawZip([{ name: "a.xml", data: big }]);
    expect(await codeOf(() => openZip(data.subarray(0, 40), nodeInflate))).toBe("corrupt");
    const badDir = data.slice();
    const cd = new DataView(badDir.buffer).getUint32(badDir.length - 22 + 16, true);
    badDir[cd] = 0;
    expect(await codeOf(() => openZip(badDir, nodeInflate))).toBe("corrupt");
  });

  it("CRC mismatch, wrong size, bad inflate and unknown methods are corrupt", async () => {
    const crc = openZip(rawZip([{ name: "a", data: text("abc"), method: 0, crc: 1234 }]), nodeInflate);
    expect(await codeOf(() => crc.read("a"))).toBe("corrupt");
    const size = openZip(rawZip([{ name: "a", data: big, size: 10 }]), nodeInflate);
    expect(await codeOf(() => size.read("a"))).toBe("corrupt");
    const garbage = openZip(rawZip([{ name: "a", data: big }]), () => Promise.reject(new Error("bad deflate")));
    expect(await codeOf(() => garbage.read("a"))).toBe("corrupt");
    expect(await codeOf(() => openZip(rawZip([{ name: "a", data: text("abc"), method: 12 }]), nodeInflate))).toBe("corrupt");
  });

  it("a truncated entry body is corrupt, not a RangeError", async () => {
    const data = rawZip([{ name: "a", data: big, method: 0, compressedSize: 10_000_000 }]);
    expect(await codeOf(() => openZip(data, nodeInflate).read("a"))).toBe("corrupt");
  });

  it("refuses files over the size cap and entries that claim to inflate past it", async () => {
    expect(MAX_IMPORT_BYTES).toBe(200 * 1024 * 1024);
    expect(await codeOf(() => openZip(new Uint8Array(MAX_IMPORT_BYTES + 1), nodeInflate))).toBe("too-large");
    const huge = openZip(rawZip([{ name: "a", data: big, size: MAX_ENTRY_BYTES + 1 }]), nodeInflate);
    expect(await codeOf(() => huge.read("a"))).toBe("too-large");
  });
});
