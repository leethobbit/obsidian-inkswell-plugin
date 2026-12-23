/**
 * Cover files (data-safety review 2026-12 #3/#24/#26): ownership was decided by
 * NAME, so Upload wrote over any `<index folder>/cover.<ext>` in place (a
 * writer's own art, another book's cover in a shared folder) and Remove trashed
 * it. Now an upload takes a free name, the index records the exact file
 * Inkswell created (`overview.coverUploaded`), and only that file is trashed.
 */
import { describe, expect, it } from "vitest";
import { applyUploadedCover, chooseCoverFile, removeCover } from "../src/projects/cover-actions";
import type { Project } from "../src/projects/types";
import { FakeApp } from "./fakes/fake-app";

function upload(name: string, type: string, bytes: number[]): File {
  const data = new Uint8Array(bytes);
  return { name, type, arrayBuffer: async () => data.slice().buffer } as unknown as File;
}

const single = (title: string, extra = ""): string =>
  `---\nlongform:\n  format: single\n  title: ${title}\n${extra}---\n${title} prose.\n`;

/** A render-time snapshot; the cover code must never trust its `inkswell`. */
function proj(vaultPath: string): Project {
  return {
    vaultPath,
    draft: { format: "single", title: "T", titleInFrontmatter: true, draftTitle: null, workflow: null },
    scenes: [],
    unknownFiles: [],
    inkswell: null,
  };
}

const overview = (app: FakeApp, path: string): Record<string, unknown> =>
  ((app.metadataCache.getFileCache(app.file(path) as never)?.frontmatter?.["inkswell"] as Record<string, unknown>)?.[
    "overview"
  ] ?? {}) as Record<string, unknown>;
const bytes = (app: FakeApp, path: string): number[] => Array.from(app.vault.binary(path) ?? []);
const noop = (): void => {};

describe("cover files", () => {
  it("Upload never writes over the writer's own cover.jpg", async () => {
    const app = new FakeApp({ "Book/Book.md": single("Book") });
    app.vault.setBinary("Book/cover.jpg", new Uint8Array([1, 2, 3, 4]));
    await applyUploadedCover(app.asApp(), proj("Book/Book.md"), upload("art.jpg", "image/jpeg", [9, 9]), noop);
    expect(bytes(app, "Book/cover.jpg")).toEqual([1, 2, 3, 4]);
    expect(overview(app, "Book/Book.md")).toEqual({ cover: "Book/cover 1.jpg", coverUploaded: "Book/cover 1.jpg" });
    expect(bytes(app, "Book/cover 1.jpg")).toEqual([9, 9]);
  });

  it("two books in one folder each keep their own cover; Remove on one leaves the other", async () => {
    const app = new FakeApp({ "Novels/A.md": single("A"), "Novels/B.md": single("B") });
    await applyUploadedCover(app.asApp(), proj("Novels/A.md"), upload("a.png", "image/png", [1, 1]), noop);
    await applyUploadedCover(app.asApp(), proj("Novels/B.md"), upload("b.png", "image/png", [2, 2]), noop);
    const a = overview(app, "Novels/A.md")["cover"] as string;
    const b = overview(app, "Novels/B.md")["cover"] as string;
    expect(a).not.toBe(b);
    expect(bytes(app, a)).toEqual([1, 1]);
    await removeCover(app.asApp(), proj("Novels/B.md"), noop);
    expect(app.fileManager.trashed).toEqual([b]);
    expect(bytes(app, a)).toEqual([1, 1]);
  });

  it("a cover chosen from the vault is never trashed, even one named cover.jpg in the book folder", async () => {
    const app = new FakeApp({ "Book/Book.md": single("Book") });
    app.vault.setBinary("Book/cover.jpg", new Uint8Array([5, 6, 7]));
    await chooseCoverFile(app.asApp(), proj("Book/Book.md"), app.file("Book/cover.jpg") as never, noop);
    // Replacing it by an upload, then removing that upload: cover.jpg is never touched.
    await applyUploadedCover(app.asApp(), proj("Book/Book.md"), upload("n.jpg", "image/jpeg", [8]), noop);
    await removeCover(app.asApp(), proj("Book/Book.md"), noop);
    expect(app.fileManager.trashed).toEqual(["Book/cover 1.jpg"]);
    expect(bytes(app, "Book/cover.jpg")).toEqual([5, 6, 7]);
  });

  it("a cover uploaded before 1.33.3 (no record) is unlinked, never trashed", async () => {
    const app = new FakeApp({
      "Book/Book.md": single("Book", "inkswell:\n  overview:\n    cover: Book/cover.png\n"),
    });
    app.vault.setBinary("Book/cover.png", new Uint8Array([3]));
    await removeCover(app.asApp(), proj("Book/Book.md"), noop);
    expect(app.fileManager.trashed).toEqual([]);
    expect(overview(app, "Book/Book.md")).toEqual({});
  });

  it("a second upload trashes the first (Inkswell's own), whatever the render snapshot says", async () => {
    const app = new FakeApp({ "Book/Book.md": single("Book") });
    const stale = proj("Book/Book.md"); // drawn before either upload
    await applyUploadedCover(app.asApp(), stale, upload("1.png", "image/png", [1]), noop);
    await applyUploadedCover(app.asApp(), stale, upload("2.png", "image/png", [2]), noop);
    expect(app.fileManager.trashed).toEqual(["Book/cover.png"]);
    expect(overview(app, "Book/Book.md")).toEqual({ cover: "Book/cover 1.png", coverUploaded: "Book/cover 1.png" });
  });
});
