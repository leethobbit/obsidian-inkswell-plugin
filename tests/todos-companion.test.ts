// @vitest-environment happy-dom
/**
 * The Revision log companion (sidebar) follows a save or a scene switch in
 * place, like Write's side panel: emptying its body and drawing a long book's
 * list again cost ~100 ms on every save and scene change. A new scene still
 * starts the list at the top, where its group is.
 */
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ProjectStore } from "../src/projects/project-store";
import { ActiveProject } from "../src/projects/active-project";
import { CurrentScene } from "../src/scenes/current-scene";
import { TodosCompanionView } from "../src/companions/todos-companion";
import { FakeApp, flushAsync } from "./fakes/fake-app";
import { installObsidianDom } from "./fakes/obsidian-dom";

beforeAll(installObsidianDom);

const INDEX = "Book/Book.md";
const S = (name: string) => `Book/Scenes/${name}.md`;

let app: FakeApp;
let view: TodosCompanionView;
let currentScene: CurrentScene;

const groups = () => Array.from(view.contentEl.querySelectorAll(".inkswell-revsidebar__list > details"));
const heading = (el: Element) => el.querySelector("summary > span")?.textContent ?? "";
const body = () => view.contentEl.querySelector<HTMLElement>(".inkswell-companion__body") as HTMLElement;

beforeEach(async () => {
  app = new FakeApp({
    [INDEX]:
      "---\nlongform:\n  format: scenes\n  title: Book\n  sceneFolder: Scenes\n  scenes:\n" +
      "    - One\n    - Two\n    - Three\n---\n",
    [S("One")]: "One [TODO: a].\n",
    [S("Two")]: "Two [TODO: b].\n",
    [S("Three")]: "Three [NOTE: c].\n",
  });
  const store = new ProjectStore(app.asApp());
  store.load();
  await flushAsync();
  currentScene = new CurrentScene();
  currentScene.set(S("One"));
  const plugin = {
    store,
    activeProject: new ActiveProject(INDEX),
    currentScene,
    settings: { disabledFeatures: [], listOverrides: {} },
    openSceneInWrite: () => {},
    openTodos: async () => {},
  };
  view = new TodosCompanionView({ app: app.asApp() } as never, plugin as never);
  await view.onOpen();
  await flushAsync();
});

describe("Revision log companion", () => {
  it("a save updates the list in place", async () => {
    const before = groups();
    expect(before.map(heading)).toEqual(["One — this scene", "Two", "Three"]);
    // More prose after the marker: nothing the list shows changes.
    await app.vault.modify(app.file(S("Two")), "Two [TODO: b].\nAnd more.\n");
    await flushAsync();
    const after = groups();
    expect(after).toHaveLength(3);
    expect(after.every((el, i) => el === before[i])).toBe(true);
  });

  it("a scene switch keeps the other groups and starts at the top", async () => {
    const three = groups()[2];
    body().scrollTop = 40;
    currentScene.set(S("Two"));
    await flushAsync();
    expect(groups().map(heading)).toEqual(["Two — this scene", "One", "Three"]);
    expect(groups()[2]).toBe(three);
    expect(body().scrollTop).toBe(0);
  });
});
