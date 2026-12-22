import { describe, expect, it } from "vitest";
import { isEpubTarget, pandocMetadataArgs } from "../src/compile/pandoc-meta";

const book = { title: "The Window to the Stars", author: "Dana Reyes" };

describe("pandocMetadataArgs (EPUB title + author)", () => {
  it("adds title and author for every EPUB writer", () => {
    for (const to of ["epub", "epub2", "epub3", "EPUB3"]) {
      expect(pandocMetadataArgs(to, book, [])).toEqual([
        "--metadata=title:The Window to the Stars",
        "--metadata=author:Dana Reyes",
      ]);
    }
  });

  it("adds nothing for other targets", () => {
    expect(isEpubTarget("docx")).toBe(false);
    expect(pandocMetadataArgs("docx", book, [])).toEqual([]);
    expect(pandocMetadataArgs("pdf", book, [])).toEqual([]);
  });

  it("keeps a colon in the title (pandoc splits at the first one only)", () => {
    expect(pandocMetadataArgs("epub", { title: "Book: Part One", author: "" }, [])).toEqual([
      "--metadata=title:Book: Part One",
    ]);
  });

  it("skips an empty title or author", () => {
    expect(pandocMetadataArgs("epub", { title: "  ", author: "" }, [])).toEqual([]);
  });

  it("leaves a key the writer already passes, in every spelling", () => {
    const spellings = [
      ["--metadata=title:Mine"],
      ["--metadata", "title:Mine"],
      ["-M", "title=Mine"],
      ["-Mtitle=Mine"],
      ["--metadata=Title:Mine"],
    ];
    for (const extra of spellings) {
      expect(pandocMetadataArgs("epub", book, extra)).toEqual(["--metadata=author:Dana Reyes"]);
    }
    expect(pandocMetadataArgs("epub", book, ["-M", "author=Pen Name"])).toEqual([
      "--metadata=title:The Window to the Stars",
    ]);
  });

  it("adds nothing when the writer supplies a metadata file", () => {
    expect(pandocMetadataArgs("epub", book, ["--metadata-file=meta.yaml"])).toEqual([]);
    expect(pandocMetadataArgs("epub", book, ["--epub-metadata", "meta.xml"])).toEqual([]);
  });

  it("isn't fooled by unrelated options", () => {
    expect(pandocMetadataArgs("epub", book, ["--reference-doc=ref.docx", "--toc"])).toHaveLength(2);
  });
});
