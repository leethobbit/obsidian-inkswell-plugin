/**
 * SceneSession safety contract: a save never overwrites disk text the session
 * hasn't seen (conflict abort), external changes reload-in-place when clean and
 * raise a conflict when dirty, own writes are classified by content (no time
 * windows), saves serialize, flush captures synchronously, and every forced
 * displacement writes a backup to "Inkswell conflicts" first.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { SceneSession, SessionState } from "../src/views/scene-session";
import { CONFLICT_FOLDER } from "../src/lib/conflict-backup";
import { toLf } from "../src/lib/line-endings";
import { capturedNotices, stickyNotices } from "./fakes/obsidian";
import { FakeApp, flushAsync } from "./fakes/fake-app";

const SCENE_PATH = "Books/My Novel/Scenes/Alpha.md";
const SCENE = `---
status: draft
pov: Mara
---
The lamplighter came at dusk.
`;

interface Harness {
  session: SceneSession;
  /** The "editor buffer" — tests mutate this to simulate typing. */
  setDoc: (text: string | null) => void;
  states: SessionState[];
  reloads: string[];
}

async function makeSession(app: FakeApp, autosaveMs = 60000): Promise<Harness> {
  let doc: string | null = null;
  const states: SessionState[] = [];
  const reloads: string[] = [];
  const session = await SceneSession.load({
    app: app.asApp(),
    file: app.file(SCENE_PATH),
    getDoc: () => doc,
    onStateChange: (s) => states.push(s),
    onReloaded: (body) => {
      reloads.push(body);
      doc = body; // mirror the panel: reseed the editor
    },
    autosaveMs,
  });
  doc = session.loadedBody; // editor seeded from the loaded body
  return { session, setDoc: (t) => (doc = t), states, reloads };
}

function bodyOf(app: FakeApp, path = SCENE_PATH): string {
  const raw = app.vault.raw(path) ?? "";
  const m = raw.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/);
  return m ? raw.slice(m[0].length) : raw;
}

function backupPaths(app: FakeApp): string[] {
  return app.vault
    .getMarkdownFiles()
    .map((f) => f.path)
    .filter((p) => p.startsWith(`${CONFLICT_FOLDER}/`))
    .sort();
}

describe("SceneSession", () => {
  let app: FakeApp;

  beforeEach(() => {
    app = new FakeApp({ [SCENE_PATH]: SCENE });
    capturedNotices.length = 0;
    stickyNotices.length = 0;
  });

  it("saves the edited body and preserves frontmatter byte-for-byte", async () => {
    const h = await makeSession(app);
    h.setDoc("The lamplighter never came.\n");
    expect(await h.session.save()).toBe("saved");
    expect(app.vault.raw(SCENE_PATH)).toBe(
      "---\nstatus: draft\npov: Mara\n---\nThe lamplighter never came.\n"
    );
    expect(h.session.state).toBe("clean");
  });

  it("C1: a save over an unseen disk change ABORTS and flips to conflict", async () => {
    const h = await makeSession(app);
    // Sync / a second tab writes newer prose while our editor holds old text.
    await app.vault.modify(
      app.file(SCENE_PATH) as never,
      "---\nstatus: draft\n---\nFive hundred new words from the other tab.\n"
    );
    h.setDoc("The lamplighter never came.\n"); // stale-buffer edit

    expect(await h.session.save()).toBe("conflict");
    // The newer disk text was NOT clobbered — the write never happened.
    expect(bodyOf(app)).toBe("Five hundred new words from the other tab.\n");
    expect(h.session.state).toBe("conflict");
    expect(h.states).toContain("conflict");
  });

  it("a frontmatter-only disk change is NOT a conflict; the new frontmatter is kept", async () => {
    const h = await makeSession(app);
    await app.fileManager.processFrontMatter(app.file(SCENE_PATH) as never, (fm) => {
      fm["status"] = "revised";
    });
    h.setDoc("Rewritten opening line.\n");
    expect(await h.session.save()).toBe("saved");
    const raw = app.vault.raw(SCENE_PATH) ?? "";
    expect(raw).toContain("status: revised");
    expect(bodyOf(app)).toBe("Rewritten opening line.\n");
  });

  it("save is a noop when the buffer matches the baseline", async () => {
    const h = await makeSession(app);
    const before = app.vault.raw(SCENE_PATH);
    expect(await h.session.save()).toBe("noop");
    expect(app.vault.raw(SCENE_PATH)).toBe(before);
  });

  it("overlapping saves serialize; the latest text wins coherently", async () => {
    const h = await makeSession(app);
    h.setDoc("Draft one.\n");
    const first = h.session.save();
    h.setDoc("Draft two — final.\n");
    const second = h.session.save();
    await Promise.all([first, second]);
    expect(bodyOf(app)).toBe("Draft two — final.\n");
    expect(h.session.state).toBe("clean");
  });

  it("own-write classification: our save's modify event is ignored (no reload, still clean)", async () => {
    const h = await makeSession(app);
    h.setDoc("New paragraph.\n");
    await h.session.save();
    // The vault modify our own save produced now reaches the subscription.
    await h.session.handleExternalModify();
    expect(h.reloads).toEqual([]);
    expect(h.session.state).toBe("clean");
  });

  it("C4: an external change with a CLEAN editor reloads in place", async () => {
    const h = await makeSession(app);
    await app.vault.modify(
      app.file(SCENE_PATH) as never,
      "---\nstatus: draft\npov: Mara\n---\nSynced from the other device.\n"
    );
    await h.session.handleExternalModify();
    expect(h.reloads).toEqual(["Synced from the other device.\n"]);
    expect(h.session.loadedBody).toBe("Synced from the other device.\n");
    expect(h.session.state).toBe("clean");
    // A later edit + save now builds on the synced version, not the old one.
    h.setDoc("Synced from the other device.\nAnd one more line.\n");
    expect(await h.session.save()).toBe("saved");
  });

  it("C4: an external change with a DIRTY editor raises a conflict (buffer untouched)", async () => {
    const h = await makeSession(app);
    h.setDoc("Half-typed sentence the user is mid-thought on");
    await app.vault.modify(
      app.file(SCENE_PATH) as never,
      "---\nstatus: draft\npov: Mara\n---\nSynced text.\n"
    );
    await h.session.handleExternalModify();
    expect(h.session.state).toBe("conflict");
    expect(h.reloads).toEqual([]); // never reseed over the user's words
  });

  it("resolveKeepMine backs up the DISK version, then force-writes the buffer", async () => {
    const h = await makeSession(app);
    h.setDoc("My version.\n");
    await app.vault.modify(
      app.file(SCENE_PATH) as never,
      "---\nstatus: draft\npov: Mara\n---\nDisk version.\n"
    );
    await h.session.handleExternalModify();
    expect(h.session.state).toBe("conflict");

    const backup = await h.session.resolveKeepMine();
    expect(backup.startsWith(`${CONFLICT_FOLDER}/`)).toBe(true);
    expect(app.vault.raw(backup)).toContain("Disk version.");
    expect(bodyOf(app)).toBe("My version.\n");
    expect(h.session.state).toBe("clean");
  });

  it("resolveReloadFromDisk backs up the EDITOR text, then reseeds from disk", async () => {
    const h = await makeSession(app);
    h.setDoc("My unsaved words.\n");
    await app.vault.modify(
      app.file(SCENE_PATH) as never,
      "---\nstatus: draft\npov: Mara\n---\nDisk version.\n"
    );
    await h.session.handleExternalModify();

    const backup = await h.session.resolveReloadFromDisk();
    expect(backup.startsWith(`${CONFLICT_FOLDER}/`)).toBe(true);
    expect(app.vault.raw(backup)).toContain("My unsaved words.");
    expect(h.reloads).toEqual(["Disk version.\n"]);
    expect(bodyOf(app)).toBe("Disk version.\n"); // disk untouched by the reload
    expect(h.session.state).toBe("clean");
  });

  it("two same-second backups never clobber each other (suffix on collision)", async () => {
    const h1 = await makeSession(app);
    h1.setDoc("Words A.\n");
    await app.vault.modify(app.file(SCENE_PATH) as never, "---\na: 1\n---\nDisk 1.\n");
    await h1.session.handleExternalModify();
    await h1.session.resolveKeepMine();

    // A second conflict on the same scene, resolved within the same clock second.
    await app.vault.modify(app.file(SCENE_PATH) as never, "---\na: 2\n---\nDisk 2.\n");
    await h1.session.handleExternalModify();
    h1.setDoc("Words B.\n");
    await h1.session.resolveKeepMine();

    expect(backupPaths(app)).toHaveLength(2);
  });

  it("flush captures the doc synchronously — safe to destroy the editor next line", async () => {
    const h = await makeSession(app);
    h.setDoc("Typed just before switching scenes.\n");
    const flushed = h.session.flush();
    h.setDoc(null); // the panel destroys the editor immediately after flush()
    expect(await flushed).toBe("saved");
    expect(bodyOf(app)).toBe("Typed just before switching scenes.\n");
  });

  it("a new session loaded after awaiting flush() sees the saved text (C2 ordering)", async () => {
    const h = await makeSession(app);
    h.setDoc("The paragraph that used to vanish.\n");
    const flushed = h.session.flush();
    h.setDoc(null);
    h.session.dispose();
    await flushed; // renderEditor awaits the handoff before re-reading
    const next = await makeSession(app);
    expect(next.session.loadedBody).toBe("The paragraph that used to vanish.\n");
  });

  it("autosave lands typed text on disk without any blur", async () => {
    const h = await makeSession(app, 5);
    h.setDoc("Autosaved words.\n");
    h.session.noteChange();
    await flushAsync(); // let the 5ms debounce fire and the save chain drain
    await new Promise((r) => setTimeout(r, 20));
    await flushAsync();
    expect(bodyOf(app)).toBe("Autosaved words.\n");
  });

  it("conflict pauses autosave and blur-saves (no retry spin against the banner)", async () => {
    const h = await makeSession(app, 5);
    await app.vault.modify(app.file(SCENE_PATH) as never, "---\na: 1\n---\nNewer disk.\n");
    h.setDoc("Stale buffer edit.\n");
    await h.session.handleExternalModify();
    expect(h.session.state).toBe("conflict");

    h.session.noteChange(); // typing while the banner is up
    await new Promise((r) => setTimeout(r, 20));
    await flushAsync();
    expect(bodyOf(app)).toBe("Newer disk.\n"); // nothing overwrote the disk
    expect(await h.session.save()).toBe("conflict"); // blur-save short-circuits
  });

  it("teardown save failure writes a backup and says where the words went", async () => {
    const h = await makeSession(app);
    h.setDoc("Words typed into a doomed scene.\n");
    // The file vanishes (deleted by sync) — vault.process will throw.
    await app.vault.delete(app.file(SCENE_PATH) as never);
    expect(await h.session.flush()).toBe("error");
    const backups = backupPaths(app);
    expect(backups).toHaveLength(1);
    expect(app.vault.raw(backups[0])).toContain("Words typed into a doomed scene.");
    expect(capturedNotices.some((n) => n.includes("backed up to"))).toBe(true);
    // Words moved out of the scene: the notice stays until closed (#88).
    expect(stickyNotices.some((n) => n.includes("backed up to"))).toBe(true);
  });

  /** A conflict whose editor text the panel is about to destroy. */
  async function conflicted(): Promise<Harness> {
    const h = await makeSession(app);
    h.setDoc("My unsaved words.\n");
    await app.vault.modify(app.file(SCENE_PATH) as never, "---\nstatus: draft\npov: Mara\n---\nDisk version.\n");
    await h.session.handleExternalModify();
    expect(h.session.state).toBe("conflict");
    return h;
  }

  it("leaving a scene in conflict backs the editor text up and keeps the disk version", async () => {
    const h = await conflicted();
    const flushed = h.session.flush(); // scene switch / leaving Write / view close
    h.setDoc(null);
    h.session.dispose();
    expect(await flushed).toBe("conflict");
    expect(bodyOf(app)).toBe("Disk version.\n");
    const backups = backupPaths(app);
    expect(backups).toHaveLength(1);
    expect(app.vault.raw(backups[0])).toContain("My unsaved words.");
    expect(capturedNotices.some((n) => n.includes("kept the disk version") && n.includes(backups[0]))).toBe(true);
    expect(stickyNotices.some((n) => n.includes("kept the disk version"))).toBe(true);
  });

  it("a conflict found by the teardown write itself is backed up too", async () => {
    const h = await makeSession(app);
    h.setDoc("Typed before the sync's modify event arrived.\n");
    await app.vault.modify(app.file(SCENE_PATH) as never, "---\na: 1\n---\nSynced text.\n");
    expect(await h.session.flush()).toBe("conflict"); // no handleExternalModify first
    expect(bodyOf(app)).toBe("Synced text.\n");
    expect(backupPaths(app)).toHaveLength(1);
  });

  it("a flush that keeps the editor up (Search's replace) leaves the conflict to the banner", async () => {
    const h = await conflicted();
    expect(await h.session.flush("editor-alive")).toBe("conflict");
    expect(backupPaths(app)).toEqual([]);
    expect(h.session.state).toBe("conflict");
  });

  it("the same conflicted text is backed up once (quit flush, then the view closing)", async () => {
    const h = await conflicted();
    await h.session.flush(); // quit task
    await h.session.flush(); // onClose
    expect(backupPaths(app)).toHaveLength(1);
    h.setDoc("My unsaved words.\nPlus a line typed after.\n");
    await h.session.flush();
    expect(backupPaths(app)).toHaveLength(2); // new words, new backup
  });

  it("no backup when the editor text matches the disk after all, or is empty", async () => {
    const h = await conflicted();
    h.setDoc("Disk version.\n");
    await h.session.flush();
    h.setDoc("  \n");
    await h.session.flush();
    expect(backupPaths(app)).toEqual([]);
  });
});

/**
 * Contract 4 (#64): no write without an edit. CodeMirror normalizes every line
 * break to "\n", so a scene saved with Windows endings never equals its editor
 * text byte-for-byte. This harness mirrors the real editor (seeds and reloads
 * are normalized), which the plain harness above does not.
 */
describe("SceneSession — Windows line endings", () => {
  const CRLF_PATH = SCENE_PATH;
  const CRLF_SCENE = "---\r\nstatus: draft\r\n---\r\nFirst line.\r\nSecond line.\r\n";
  let app: FakeApp;

  beforeEach(() => {
    app = new FakeApp({ [CRLF_PATH]: CRLF_SCENE });
    capturedNotices.length = 0;
  });

  async function makeCmSession(): Promise<Harness> {
    let doc: string | null = null;
    const states: SessionState[] = [];
    const reloads: string[] = [];
    const session = await SceneSession.load({
      app: app.asApp(),
      file: app.file(CRLF_PATH),
      getDoc: () => doc,
      onStateChange: (s) => states.push(s),
      onReloaded: (body) => {
        reloads.push(body);
        doc = toLf(body); // CodeMirror normalizes inserted text
      },
      autosaveMs: 60000,
    });
    doc = toLf(session.loadedBody); // CodeMirror normalizes the seed
    return { session, setDoc: (t) => (doc = t), states, reloads };
  }

  it("opening and leaving a CRLF scene never rewrites it", async () => {
    const h = await makeCmSession();
    expect(await h.session.save()).toBe("noop"); // blur
    expect(await h.session.flush()).toBe("noop"); // scene switch / quit
    expect(app.vault.raw(CRLF_PATH)).toBe(CRLF_SCENE); // byte-identical
    expect(h.session.state).toBe("clean");
  });

  it("a real edit keeps the file's own CRLF endings", async () => {
    const h = await makeCmSession();
    h.setDoc("First line.\nSecond line, edited.\n");
    expect(await h.session.save()).toBe("saved");
    expect(app.vault.raw(CRLF_PATH)).toBe("---\r\nstatus: draft\r\n---\r\nFirst line.\r\nSecond line, edited.\r\n");
    expect(h.session.state).toBe("clean");
    // Our own write comes back as a modify: recognized, no reload or conflict.
    await h.session.handleExternalModify();
    expect(h.reloads).toEqual([]);
    expect(h.session.state).toBe("clean");
  });

  it("a synced change to an open, unedited CRLF scene reloads quietly — no false conflict", async () => {
    const h = await makeCmSession();
    await app.vault.modify(app.file(CRLF_PATH) as never, "---\r\nstatus: draft\r\n---\r\nWords from the iPad.\r\n");
    await h.session.handleExternalModify();
    expect(h.session.state).toBe("clean");
    expect(h.reloads).toEqual(["Words from the iPad.\r\n"]);
  });

  it("another tool rewriting only the endings is not a conflict, even mid-edit", async () => {
    const h = await makeCmSession();
    h.setDoc("First line.\nSecond line.\nA new line being typed.\n");
    await app.vault.modify(app.file(CRLF_PATH) as never, "---\nstatus: draft\n---\nFirst line.\nSecond line.\n");
    await h.session.handleExternalModify();
    expect(h.session.state).not.toBe("conflict");
    expect(await h.session.save()).toBe("saved");
    // The file is LF now, so the save writes LF.
    expect(bodyOf(app, CRLF_PATH)).toBe("First line.\nSecond line.\nA new line being typed.\n");
  });

  it("an unseen change to the WORDS is still a conflict (the safety contract holds)", async () => {
    const h = await makeCmSession();
    await app.vault.modify(app.file(CRLF_PATH) as never, "---\r\nstatus: draft\r\n---\r\nSomeone else's words.\r\n");
    h.setDoc("First line.\nMy edit.\n");
    expect(await h.session.save()).toBe("conflict");
    expect(bodyOf(app, CRLF_PATH)).toBe("Someone else's words.\r\n");
  });

  it("an older copy of our own text with OTHER endings is still recognized (#88)", async () => {
    const h = await makeCmSession();
    h.setDoc("First line.\nSecond line, edited.\n");
    expect(await h.session.save()).toBe("saved");
    // Another device re-saved the pre-edit text with "\n" endings.
    await app.vault.modify(app.file(CRLF_PATH) as never, "---\nstatus: draft\n---\nFirst line.\nSecond line.\n");
    await h.session.handleExternalModify();
    expect(h.session.state).toBe("clean");
    expect(h.reloads).toEqual([]);
    expect(bodyOf(app, CRLF_PATH)).toBe("First line.\r\nSecond line, edited.\r\n"); // ours, in our endings
  });
});

/**
 * Contract 6 (#88): an older copy of the session's OWN text is not someone
 * else's edit. The reported case: a plugin on the desktop re-stamped a date in
 * every note Sync delivered, so the iPad kept getting copies of its scene a
 * few saves old (Obsidian Sync's "Create conflict file" option puts the remote
 * copy in the original file). Each one stopped all saving behind a conflict
 * banner, or, with nothing unsaved, silently reloaded over the newest words.
 */
describe("SceneSession — an older copy of its own text comes back (#88)", () => {
  let app: FakeApp;
  /** What the other device sends: an older body under a freshly stamped date. */
  const stamped = (body: string): string => `---\nstatus: draft\npov: Mara\nupdated: 2026-12-15T15:01\n---\n${body}`;

  beforeEach(() => {
    app = new FakeApp({ [SCENE_PATH]: SCENE });
    capturedNotices.length = 0;
    stickyNotices.length = 0;
  });

  const olderCopyNotices = (): string[] => capturedNotices.filter((n) => n.includes("older copy"));

  /** A session that has saved two versions of the scene. */
  async function writing(): Promise<Harness> {
    const h = await makeSession(app);
    h.setDoc("First version.\n");
    expect(await h.session.save()).toBe("saved");
    h.setDoc("First version.\nSecond version.\n");
    expect(await h.session.save()).toBe("saved");
    return h;
  }

  it("mid-typing: puts the newer text back instead of raising a conflict", async () => {
    const h = await writing();
    h.setDoc("First version.\nSecond version.\nStill typing"); // unsaved
    await app.vault.modify(app.file(SCENE_PATH) as never, stamped("First version.\n"));
    await h.session.handleExternalModify();

    expect(h.session.state).toBe("clean");
    expect(h.reloads).toEqual([]); // the editor never moved
    expect(bodyOf(app)).toBe("First version.\nSecond version.\nStill typing");
    expect(app.vault.raw(SCENE_PATH)).toContain("updated: 2026-12-15T15:01"); // their frontmatter kept
    expect(backupPaths(app)).toEqual([]); // nothing displaced, nothing to back up
    expect(olderCopyNotices()).toHaveLength(1);
  });

  it("saving keeps working afterwards (no stall)", async () => {
    const h = await writing();
    h.setDoc("First version.\nSecond version.\nThird"); // typing when the copy lands
    await app.vault.modify(app.file(SCENE_PATH) as never, stamped("First version.\n"));
    await h.session.handleExternalModify();
    h.setDoc("First version.\nSecond version.\nThird version.\n");
    h.session.noteChange(); // keystrokes still arm the autosave…
    expect(h.session.state).toBe("dirty");
    expect(await h.session.save()).toBe("saved"); // …and saves still land
    expect(bodyOf(app)).toBe("First version.\nSecond version.\nThird version.\n");
  });

  it("nothing unsaved: does NOT reload the older copy over the newest words", async () => {
    const h = await writing();
    // Even the text the session opened with counts, once it was written past.
    await app.vault.modify(app.file(SCENE_PATH) as never, stamped("The lamplighter came at dusk.\n"));
    await h.session.handleExternalModify();

    expect(h.reloads).toEqual([]);
    expect(h.session.state).toBe("clean");
    expect(bodyOf(app)).toBe("First version.\nSecond version.\n");
  });

  it("a save that runs before the modify event is handled writes over the older copy", async () => {
    const h = await writing();
    await app.vault.modify(app.file(SCENE_PATH) as never, stamped("First version.\n"));
    h.setDoc("First version.\nSecond version.\nThird version.\n");
    expect(await h.session.save()).toBe("saved"); // no handleExternalModify first
    expect(bodyOf(app)).toBe("First version.\nSecond version.\nThird version.\n");
    expect(app.vault.raw(SCENE_PATH)).toContain("updated: 2026-12-15T15:01");
  });

  it("leaving the scene writes over the older copy too: no conflict backup", async () => {
    const h = await writing();
    await app.vault.modify(app.file(SCENE_PATH) as never, stamped("First version.\n"));
    h.setDoc("First version.\nSecond version.\nLast words before leaving.\n");
    const flushed = h.session.flush();
    h.setDoc(null);
    expect(await flushed).toBe("saved");
    expect(bodyOf(app)).toBe("First version.\nSecond version.\nLast words before leaving.\n");
    expect(backupPaths(app)).toEqual([]);
  });

  it("says so once per session, not on every sync round", async () => {
    const h = await writing();
    await app.vault.modify(app.file(SCENE_PATH) as never, stamped("First version.\n"));
    await h.session.handleExternalModify();
    h.setDoc("First version.\nSecond version.\nThird version.\n");
    await h.session.save();
    await app.vault.modify(app.file(SCENE_PATH) as never, stamped("First version.\nSecond version.\n"));
    await h.session.handleExternalModify();
    expect(bodyOf(app)).toBe("First version.\nSecond version.\nThird version.\n");
    expect(olderCopyNotices()).toHaveLength(1);
  });

  it("another device undoing ITS OWN change still reloads (nothing of ours was written past)", async () => {
    const h = await makeSession(app);
    await app.vault.modify(app.file(SCENE_PATH) as never, stamped("The lamplighter came at dusk.\nTheir new line.\n"));
    await h.session.handleExternalModify();
    expect(h.reloads).toHaveLength(1);
    // They undo it: the file goes back to the text this session opened with.
    await app.vault.modify(app.file(SCENE_PATH) as never, stamped("The lamplighter came at dusk.\n"));
    await h.session.handleExternalModify();
    expect(h.reloads).toEqual(["The lamplighter came at dusk.\nTheir new line.\n", "The lamplighter came at dusk.\n"]);
    expect(bodyOf(app)).toBe("The lamplighter came at dusk.\n");
    expect(olderCopyNotices()).toEqual([]);
  });

  it("…including an undo back to a version we wrote, when their edit came after it", async () => {
    const h = await writing();
    await app.vault.modify(app.file(SCENE_PATH) as never, stamped("First version.\nSecond version.\nTheir line.\n"));
    await h.session.handleExternalModify(); // clean editor: reloads theirs
    await app.vault.modify(app.file(SCENE_PATH) as never, stamped("First version.\nSecond version.\n"));
    await h.session.handleExternalModify(); // their undo
    expect(h.reloads[h.reloads.length - 1]).toBe("First version.\nSecond version.\n");
    expect(bodyOf(app)).toBe("First version.\nSecond version.\n");
  });

  it("a real edit from another device is still a conflict while typing", async () => {
    const h = await writing();
    h.setDoc("First version.\nSecond version.\nMy next line");
    await app.vault.modify(app.file(SCENE_PATH) as never, stamped("First version.\nA line I never saw.\n"));
    await h.session.handleExternalModify();
    expect(h.session.state).toBe("conflict");
    expect(bodyOf(app)).toBe("First version.\nA line I never saw.\n");
  });

  it("a conflict already waiting stays with its banner", async () => {
    const h = await writing();
    h.setDoc("First version.\nSecond version.\nMy next line");
    await app.vault.modify(app.file(SCENE_PATH) as never, stamped("Words I never saw.\n"));
    await h.session.handleExternalModify();
    expect(h.session.state).toBe("conflict");
    await app.vault.modify(app.file(SCENE_PATH) as never, stamped("First version.\n"));
    await h.session.handleExternalModify();
    expect(h.session.state).toBe("conflict"); // the writer is choosing; don't decide for them
    expect(bodyOf(app)).toBe("First version.\n");
  });
});
