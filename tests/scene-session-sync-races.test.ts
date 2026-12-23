/**
 * SceneSession against a second device and other Inkswell writers (1.33.3,
 * from the 2026-12 data-safety review): #1 teardown racing a sync delivery,
 * #2 Keep my version racing the other device's next save, #27 two devices
 * ping-ponging an older version, #28 Inkswell's own deliberate rewrites, #33 a
 * snapshot Restore on another device, #38 the properties an older copy brings
 * back, and a rejected disk version arriving again after Keep my version.
 *
 * Two devices are two FakeApps; sync is copying one file's bytes into the other
 * vault with `vault.modify` and then calling `handleExternalModify`, which is
 * what WritePanel's vault "modify" handler does. The session clock is injected
 * so the older-copy window (contract 6) can be crossed.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { OLDER_COPY_WINDOW_MS, SceneSession, SessionState } from "../src/views/scene-session";
import { CONFLICT_FOLDER } from "../src/lib/conflict-backup";
import { findGaps } from "../src/lib/placeholders";
import { parseNote, splitFrontmatter, stripFrontmatter } from "../src/lib/frontmatter";
import { toLf } from "../src/lib/line-endings";
import { moveMarkerToLog } from "../src/revisions/move-to-log";
import { writeSceneMeta } from "../src/scenes/scene-meta";
import { createSnapshot, readSnapshotBody, restoreOnDisk } from "../src/snapshots/snapshot-io";
import type { Project } from "../src/projects/types";
import { capturedNotices, stickyNotices } from "./fakes/obsidian";
import { FakeApp, flushAsync } from "./fakes/fake-app";

const SCENE_PATH = "Books/My Novel/Scenes/Alpha.md";
const FM = "---\nstatus: draft\npov: Mara\n---\n";
const X = "The lamplighter came at dusk.\n";

/** A clock the sessions read; tests move it past the older-copy window. */
const clock = { t: 1_000_000 };
const later = (): void => {
  clock.t += OLDER_COPY_WINDOW_MS + 60_000;
};

interface Harness {
  session: SceneSession;
  setDoc: (text: string | null) => void;
  getDoc: () => string | null;
  states: SessionState[];
  reloads: string[];
}

async function makeSession(app: FakeApp, path = SCENE_PATH): Promise<Harness> {
  let doc: string | null = null;
  const states: SessionState[] = [];
  const reloads: string[] = [];
  const session = await SceneSession.load({
    app: app.asApp(),
    file: app.file(path),
    getDoc: () => doc,
    onStateChange: (s) => states.push(s),
    onReloaded: (body) => {
      reloads.push(body);
      doc = body;
    },
    autosaveMs: 60000,
    now: () => clock.t,
  });
  doc = session.loadedBody;
  return { session, setDoc: (t) => (doc = t), getDoc: () => doc, states, reloads };
}

const bodyOf = (app: FakeApp, path = SCENE_PATH): string => splitFrontmatter(app.vault.raw(path) ?? "").body;
const dataOf = (app: FakeApp, path = SCENE_PATH): Record<string, unknown> => parseNote(app.vault.raw(path) ?? "").data;

function backupTexts(app: FakeApp): string[] {
  return app.vault
    .getMarkdownFiles()
    .map((f) => f.path)
    .filter((p) => p.startsWith(`${CONFLICT_FOLDER}/`))
    .sort()
    .map((p) => app.vault.raw(p) ?? "");
}

/** Sync delivering `text` to a device whose Write session has the scene open. */
async function deliver(app: FakeApp, h: Harness, text: string): Promise<void> {
  await app.vault.modify(app.file(SCENE_PATH) as never, text);
  await h.session.handleExternalModify();
  await flushAsync(2);
}

beforeEach(() => {
  capturedNotices.length = 0;
  stickyNotices.length = 0;
  clock.t = 1_000_000;
});

describe("SceneSession: leaving the scene while a sync delivery is handled (#1)", () => {
  const Y = "The lamplighter came at dusk.\nA paragraph typed on the phone.\n";

  /** WritePanel.detachSession: flush (captures the doc now), dispose, the editor goes. */
  function detach(h: Harness): Promise<unknown> {
    const flushed = h.session.flush();
    h.session.dispose();
    h.setDoc(null);
    return flushed;
  }

  it("dirty editor: the other device's text stays and the editor's is backed up", async () => {
    const app = new FakeApp({ [SCENE_PATH]: FM + X });
    const h = await makeSession(app);
    h.setDoc(X + "My unsaved paragraph.\n");
    h.session.noteChange();

    await app.vault.modify(app.file(SCENE_PATH) as never, FM + Y);
    const handled = h.session.handleExternalModify();
    const flushed = detach(h); // the writer clicks another scene first
    await handled;

    expect(await flushed).toBe("conflict");
    expect(bodyOf(app)).toBe(Y);
    expect(backupTexts(app).some((t) => t.includes("My unsaved paragraph."))).toBe(true);
  });

  it("clean editor: leaving does not write the old text back over the other device's edit", async () => {
    const app = new FakeApp({ [SCENE_PATH]: FM + X });
    const h = await makeSession(app);

    await app.vault.modify(app.file(SCENE_PATH) as never, FM + Y);
    const handled = h.session.handleExternalModify();
    const flushed = detach(h);
    await handled;

    expect(await flushed).toBe("noop");
    expect(bodyOf(app)).toBe(Y);
  });

  it("conflict banner up: leaving keeps the newest disk version and backs up the editor", async () => {
    const app = new FakeApp({ [SCENE_PATH]: FM + X });
    const h = await makeSession(app);
    h.setDoc(X + "My unsaved paragraph.\n");
    h.session.noteChange();
    await deliver(app, h, FM + "Their first version.\n");
    expect(h.session.state).toBe("conflict");

    const Y2 = "Their first version.\nTheir second save.\n";
    await app.vault.modify(app.file(SCENE_PATH) as never, FM + Y2);
    const handled = h.session.handleExternalModify();
    const flushed = detach(h);
    await handled;

    expect(await flushed).toBe("conflict");
    expect(bodyOf(app)).toBe(Y2);
    expect(backupTexts(app).some((t) => t.includes("My unsaved paragraph."))).toBe(true);
  });
});

describe("SceneSession: Keep my version (#2 and a rejected version arriving again)", () => {
  it("a save from the other device that lands while the backup is written is backed up too", async () => {
    const app = new FakeApp({ [SCENE_PATH]: FM + X });
    const h = await makeSession(app);
    h.setDoc(X + "My unsaved paragraph.\n");
    h.session.noteChange();
    await deliver(app, h, FM + "Their first version.\n");
    expect(h.session.state).toBe("conflict");

    const V2 = "Their first version.\nTheir second paragraph, saved a moment later.\n";
    const vault = app.vault as unknown as { create: (p: string, c: string) => Promise<unknown> };
    const realCreate = vault.create.bind(app.vault);
    let injected = false;
    vault.create = async (path: string, content: string) => {
      const f = await realCreate(path, content);
      if (!injected && path.startsWith(`${CONFLICT_FOLDER}/`)) {
        injected = true;
        await app.vault.modify(app.file(SCENE_PATH) as never, FM + V2);
        void h.session.handleExternalModify();
      }
      return f;
    };

    await h.session.resolveKeepMine();
    await flushAsync();

    expect(bodyOf(app)).toBe(X + "My unsaved paragraph.\n");
    expect(backupTexts(app).some((t) => t.includes("Their second paragraph, saved a moment later."))).toBe(true);
  });

  it("the version turned down comes back from sync: the banner returns instead of a silent reload", async () => {
    const app = new FakeApp({ [SCENE_PATH]: FM + X });
    const h = await makeSession(app);
    h.setDoc(X + "Mine.\n");
    h.session.noteChange();
    const theirs = FM + "Their version.\n";
    await deliver(app, h, theirs);
    await h.session.resolveKeepMine();
    expect(h.session.state).toBe("clean");
    expect(bodyOf(app)).toBe(X + "Mine.\n");

    // The other device hadn't seen the write yet and sends its version again.
    await deliver(app, h, theirs);
    expect(h.session.state).toBe("conflict");
    expect(h.reloads).toEqual([]); // the editor still holds the chosen text
    expect(h.getDoc()).toBe(X + "Mine.\n");

    // Choosing the disk version this time takes it.
    await h.session.resolveReloadFromDisk();
    expect(h.session.state).toBe("clean");
    expect(h.getDoc()).toBe("Their version.\n");
  });
});

describe("SceneSession: an older version on purpose (#27 #28 #33)", () => {
  it("two devices agree on a deliberate return to an earlier version instead of ping-ponging (#27)", async () => {
    const A = "The grey cat sat by the door.\n";
    const B = "The gray cat sat by the door.\n";
    const F = "---\nstatus: draft\n---\n";

    const desktop = new FakeApp({ [SCENE_PATH]: F + A });
    const d = await makeSession(desktop);
    d.setDoc(B);
    expect(await d.session.save()).toBe("saved");

    const phone = new FakeApp({ [SCENE_PATH]: desktop.vault.raw(SCENE_PATH) ?? "" });
    const p = await makeSession(phone);
    p.setDoc(A); // changes the word back on purpose
    expect(await p.session.save()).toBe("saved");

    let rounds = 0;
    while (rounds < 8 && desktop.vault.raw(SCENE_PATH) !== phone.vault.raw(SCENE_PATH)) {
      if (rounds % 2 === 0) await deliver(desktop, d, phone.vault.raw(SCENE_PATH) ?? "");
      else await deliver(phone, p, desktop.vault.raw(SCENE_PATH) ?? "");
      rounds++;
    }

    // Each device writes an older version back at most once; then it's meant.
    expect(rounds).toBeLessThanOrEqual(3);
    expect(bodyOf(desktop)).toBe(A);
    expect(bodyOf(phone)).toBe(A);
    // The desktop's newer text is kept, and the writer is told where.
    expect(backupTexts(desktop).some((t) => t.includes(B))).toBe(true);
    expect(stickyNotices.some((n) => n.includes("went back to an earlier version"))).toBe(true);
  });

  it("Move to log from Write's Revision panel keeps the marker out of the scene (#28)", async () => {
    const INDEX = "Book/Book.md";
    const SCENE = "Book/Scenes/One.md";
    const A = "She ran to the sea.\n\nThe end.\n";
    const B = "She ran to the sea. [TODO: check the tides]\n\nThe end.\n";
    const app = new FakeApp({
      [INDEX]: "---\nlongform:\n  format: scenes\n  title: Book\n  sceneFolder: Scenes\n  scenes:\n    - One\n---\n",
      [SCENE]: "---\nstatus: draft\n---\n" + A,
    });
    const project: Project = {
      vaultPath: INDEX,
      draft: {
        format: "scenes",
        title: "Book",
        titleInFrontmatter: true,
        draftTitle: null,
        workflow: null,
        sceneFolder: "Scenes",
        scenes: [{ title: "One", indent: 0 }],
        ignoredFiles: [],
        sceneTemplate: null,
      },
      scenes: [{ title: "One", indent: 0, path: SCENE }],
      unknownFiles: [],
      inkswell: null,
    };
    const h = await makeSession(app, SCENE);
    h.setDoc(B); // the marker typed this sitting, autosaved
    expect(await h.session.save()).toBe("saved");
    app.vault.on("modify", (f) => {
      if ((f as { path: string }).path === SCENE) void h.session.handleExternalModify();
    });

    const hit = findGaps(toLf(stripFrontmatter(app.vault.raw(SCENE) ?? "")))[0];
    // The hooks WritePanel gives its Revision panel (expectDeliberateWrite → acceptChangesFor).
    const ok = await moveMarkerToLog(app.asApp(), project, { title: "One", path: SCENE }, hit, {
      flush: async () => {
        await h.session.flush("editor-alive");
      },
      changed: () => void h.session.handleExternalModify(),
      beforeWrite: () => h.session.acceptChangesFor(),
    });
    await flushAsync();

    expect(ok).toBe(true);
    expect(bodyOf(app, SCENE)).toBe(A);
    expect(h.getDoc()).toBe(A);
    expect(backupTexts(app)).toEqual([]); // announced: nothing to back up, no notice
    expect(stickyNotices).toEqual([]);
  });

  it("an announced change to an earlier version is taken quietly", async () => {
    const app = new FakeApp({ [SCENE_PATH]: FM + X });
    const h = await makeSession(app);
    h.setDoc("Version two.\n");
    expect(await h.session.save()).toBe("saved");
    h.session.acceptChangesFor();
    await deliver(app, h, FM + X); // e.g. Replace undoing the edit
    expect(h.reloads).toEqual([X]);
    expect(bodyOf(app)).toBe(X);
    expect(capturedNotices).toEqual([]);
  });

  describe("a snapshot Restore made on another device (#33)", () => {
    const INDEX_PATH = "Books/My Novel/My Novel.md";
    const B0 = "The lamplighter came at dusk.\n";
    const B1 = "The lamplighter came at dusk. He lit every lamp on the street, slowly.\n";
    const B2 = "The lamplighter came.\n"; // the big cut

    /** Desktop with Write open: B1 saved, a snapshot of it, then the cut saved. */
    async function desktopWithSnapshot(): Promise<{ app: FakeApp; h: Harness; snap: string }> {
      const app = new FakeApp({ [INDEX_PATH]: "---\nlongform:\n  format: scenes\n  title: My Novel\n---\n", [SCENE_PATH]: FM + B0 });
      const h = await makeSession(app);
      h.setDoc(B1);
      expect(await h.session.save()).toBe("saved");
      const snap = await createSnapshot(app.asApp(), {
        scene: app.file(SCENE_PATH),
        folder: "Books/My Novel/Snapshots",
        body: B1,
        label: "Before the big cut",
      });
      h.setDoc(B2);
      expect(await h.session.save()).toBe("saved");
      return { app, h, snap: snap.path };
    }

    async function restoreOnPhone(desktop: FakeApp, snap: string): Promise<FakeApp> {
      const phone = new FakeApp({ [SCENE_PATH]: desktop.vault.raw(SCENE_PATH) ?? "", [snap]: desktop.vault.raw(snap) ?? "" });
      await restoreOnDisk(phone.asApp(), phone.file(SCENE_PATH), (await readSnapshotBody(phone.asApp(), phone.file(snap))) ?? "");
      return phone;
    }

    it("sticks on the desktop when the desktop last saved more than the window ago", async () => {
      const { app, h, snap } = await desktopWithSnapshot();
      later();
      const phone = await restoreOnPhone(app, snap);
      await deliver(app, h, phone.vault.raw(SCENE_PATH) ?? "");

      expect(bodyOf(app)).toBe(B1);
      expect(h.getDoc()).toBe(B1);
      expect(backupTexts(app).some((t) => t.includes(B2))).toBe(true); // the cut is kept
      expect(stickyNotices).toHaveLength(1);
    });

    it("within the window it is written back once; restored again, it sticks", async () => {
      const { app, h, snap } = await desktopWithSnapshot();
      const phone = await restoreOnPhone(app, snap);
      await deliver(app, h, phone.vault.raw(SCENE_PATH) ?? "");
      expect(bodyOf(app)).toBe(B2); // taken for a sync echo: written back

      await deliver(app, h, phone.vault.raw(SCENE_PATH) ?? ""); // the writer restores again
      expect(bodyOf(app)).toBe(B1);
      expect(backupTexts(app).some((t) => t.includes(B2))).toBe(true);
    });

    it("two live Write sessions: past the window, nobody writes back over the restore", async () => {
      const desktop = new FakeApp({ [SCENE_PATH]: FM + B0 });
      const d = await makeSession(desktop);
      d.setDoc(B1);
      await d.session.save();
      d.setDoc(B2);
      await d.session.save();

      const phone = new FakeApp({ [SCENE_PATH]: desktop.vault.raw(SCENE_PATH) ?? "" });
      const p = await makeSession(phone);
      later();
      p.setDoc(B1); // restores the snapshot through the editor
      expect(await p.session.save()).toBe("saved");

      let writes = 0;
      desktop.vault.on("modify", (f) => {
        if ((f as { path: string }).path === SCENE_PATH) writes++;
      });
      await deliver(desktop, d, phone.vault.raw(SCENE_PATH) ?? "");
      expect(writes).toBe(1); // the delivery itself, no answer
      expect(bodyOf(desktop)).toBe(B1);
    });
  });
});

describe("SceneSession: the properties an older copy brings back (#38)", () => {
  it("putting the newer text back keeps the Status set here and the other device's new stamp", async () => {
    const app = new FakeApp({ [SCENE_PATH]: FM + X });
    const h = await makeSession(app);
    h.setDoc("First version.\n");
    expect(await h.session.save()).toBe("saved");
    h.setDoc("First version.\nSecond version.\n");
    expect(await h.session.save()).toBe("saved");

    await writeSceneMeta(app.asApp(), app.file(SCENE_PATH) as never, { status: "written" });
    await h.session.handleExternalModify();

    h.setDoc("First version.\nSecond version.\nStill typing");
    await deliver(app, h, "---\nstatus: draft\npov: Mara\nupdated: 2026-12-15T15:01\n---\nFirst version.\n");

    expect(bodyOf(app)).toBe("First version.\nSecond version.\nStill typing");
    expect(dataOf(app)).toEqual({ status: "written", pov: "Mara", updated: "2026-12-15T15:01" });
  });

  it("an older copy that adds nothing gets this session's frontmatter back byte for byte", async () => {
    const app = new FakeApp({ [SCENE_PATH]: "---\nstatus: draft   # keep\npov: Mara\n---\n" + X });
    const h = await makeSession(app);
    h.setDoc("Two.\n");
    expect(await h.session.save()).toBe("saved");
    h.setDoc("Two.\nThree.\n");
    expect(await h.session.save()).toBe("saved");

    await deliver(app, h, "---\nstatus: draft\npov: Mara\n---\nTwo.\n");
    expect(app.vault.raw(SCENE_PATH)).toBe("---\nstatus: draft   # keep\npov: Mara\n---\nTwo.\nThree.\n");
  });
});
