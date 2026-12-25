/** Where the importer and Remove import… are offered, and how the removal dialog names files. */
import { describe, expect, it } from "vitest";
import type InkswellPlugin from "../main";
import { canImportFile, offersRemoveImport } from "../src/import/import-actions";
import { MANUSCRIPT_NOTE_BYTES } from "../src/import/import-source";
import { nameSome } from "../src/import/removal-modals";
import type { Project } from "../src/projects/types";
import { FakeApp } from "./fakes/fake-app";

const IMPORTED = { from: "docx", source: "Glass.docx", started: "2026-12-23T14:00Z", at: "2026-12-23T14:01Z" };

const book = (vaultPath: string, title: string, scenes: string[] = [], inkswell: object = {}): Project =>
  ({
    vaultPath,
    draft: { format: "scenes", title, titleInFrontmatter: true, vaultPath },
    scenes: scenes.map((path) => ({ title: path, path, indent: 0, numbering: [] })),
    inkswell,
  }) as unknown as Project;

describe("canImportFile (the file menu's item)", () => {
  const setup = (path: string, size: number, projects: Project[] = []) => {
    const app = new FakeApp({ [path]: "x" });
    const file = app.file(path);
    file.stat.size = size;
    const plugin = { store: { getProjects: () => projects } } as unknown as InkswellPlugin;
    return canImportFile(plugin, file);
  };

  it("offers a long note, not a short one", () => {
    expect(setup("Old/My novel.md", MANUSCRIPT_NOTE_BYTES)).toBe(true);
    expect(setup("Old/A thought.md", MANUSCRIPT_NOTE_BYTES - 1)).toBe(false);
  });

  it("never a book's index note or a scene, however long", () => {
    const books = [book("Book/Book.md", "Book", ["Book/Draft 1/One.md"])];
    expect(setup("Book/Draft 1/One.md", 90_000, books)).toBe(false);
    expect(setup("Book/Book.md", 90_000, books)).toBe(false);
    expect(setup("Book/Draft 1/Loose.md", 90_000, books)).toBe(true);
  });
});

describe("offersRemoveImport", () => {
  it("an imported book with one draft; not once it has another, nor for other books", () => {
    const imported = book("A/A.md", "A", [], { imported: IMPORTED });
    const other = book("B/B.md", "B");
    expect(offersRemoveImport(imported, [imported, other])).toBe(true);
    expect(offersRemoveImport(other, [imported, other])).toBe(false);
    expect(offersRemoveImport(imported, [imported, book("A/Drafts/Second/A.md", "A")])).toBe(false);
  });
});

describe("nameSome", () => {
  it("names files inside the book folder, without .md, and counts the rest", () => {
    const paths = ["W/B/One.md", "W/B/S/Two.md", "W/B/map.png", "Elsewhere/Three.md"];
    expect(nameSome("W/B", paths)).toBe("One, S/Two, map.png, Elsewhere/Three");
    expect(nameSome("W/B", paths, 2)).toBe("One, S/Two and 2 more");
    expect(nameSome("", ["One.md"])).toBe("One");
  });
});
