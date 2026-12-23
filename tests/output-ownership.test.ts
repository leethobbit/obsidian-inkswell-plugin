import { describe, expect, it } from "vitest";
import {
  COMPILE_MARKER,
  bytesFingerprint,
  isOwnText,
  stampText,
} from "../src/compile/output-ownership";
import { isOwnCompile, withZipComment, zip, zipComment, ZIP_MARKER } from "../src/compile/docx/zip";

describe("compile output ownership", () => {
  it("a stamped output is ours until any character changes", () => {
    const out = stampText(`${COMPILE_MARKER}\nChapter one.\n`);
    expect(out).toMatch(/^<!-- inkswell:compile fp=\S+ -->\nChapter one\.\n$/);
    expect(isOwnText(out)).toBe(true);
    expect(isOwnText(out.replace(/\n/g, "\r\n"))).toBe(true); // line endings never count
    expect(isOwnText(out.replace("one", "One"))).toBe(false);
    expect(isOwnText(out + "x")).toBe(false);
  });

  it("an unstamped or bare-marker file is not provably ours", () => {
    expect(isOwnText("A note.\n")).toBe(false);
    expect(isOwnText(`${COMPILE_MARKER}\nChapter one.\n`)).toBe(false);
  });

  it("html: the stamp sits wherever the marker was", () => {
    const html = stampText(`<!doctype html>\n${COMPILE_MARKER}\n<html></html>\n`);
    expect(html.startsWith("<!doctype html>\n<!-- inkswell:compile fp=")).toBe(true);
    expect(isOwnText(html)).toBe(true);
  });

  it("withZipComment marks a pandoc ZIP as ours without touching its entries", async () => {
    const archive = await zip([{ name: "a.txt", data: new TextEncoder().encode("hello") }], { compress: false });
    expect(isOwnCompile(archive)).toBe(false);
    const stamped = withZipComment(archive, ZIP_MARKER);
    expect(stamped && isOwnCompile(stamped)).toBe(true);
    expect(stamped && zipComment(withZipComment(stamped, "") ?? new Uint8Array())).toBe("");
    expect(withZipComment(new TextEncoder().encode("%PDF-1.7 not a zip"), ZIP_MARKER)).toBeNull();
  });

  it("bytesFingerprint tells any byte change apart", () => {
    const a = new Uint8Array([1, 2, 3]);
    expect(bytesFingerprint(a)).toBe(bytesFingerprint(new Uint8Array([1, 2, 3])));
    expect(bytesFingerprint(a)).not.toBe(bytesFingerprint(new Uint8Array([1, 2, 4])));
    expect(bytesFingerprint(a)).not.toBe(bytesFingerprint(new Uint8Array([1, 2, 3, 0])));
  });
});
