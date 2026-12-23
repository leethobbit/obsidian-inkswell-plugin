// @vitest-environment happy-dom
/**
 * data.json safety across devices and sessions (2026-12 data-safety audit,
 * #12 #13 #14 #15 #16 #35 #39). Runs the real plugin's load/persist code
 * against an in-memory plugin dir (`FakeAdapter`), one plugin instance per
 * "device" or launch; the sync tool is modelled by copying data.json between
 * adapters by hand.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("obsidian", async (importOriginal) => {
  const orig = await importOriginal<Record<string, unknown>>();
  const Component = orig["Component"] as new () => object;
  class Stub {
    constructor(..._a: unknown[]) {}
  }
  class Plugin extends Component {
    app: { vault: { adapter: { read(p: string): Promise<string>; exists(p: string): Promise<boolean>; write(p: string, d: string): Promise<void> } } };
    manifest: { dir: string; id: string };
    constructor(app: Plugin["app"], manifest: Plugin["manifest"]) {
      super();
      this.app = app;
      this.manifest = manifest;
    }
    async loadData(): Promise<unknown> {
      const p = `${this.manifest.dir}/data.json`;
      if (!(await this.app.vault.adapter.exists(p))) return undefined;
      try {
        return JSON.parse(await this.app.vault.adapter.read(p));
      } catch {
        return undefined;
      }
    }
    async saveData(data: unknown): Promise<void> {
      await this.app.vault.adapter.write(`${this.manifest.dir}/data.json`, JSON.stringify(data));
    }
  }
  return {
    ...orig,
    Plugin,
    ItemView: Stub,
    FileView: Stub,
    HoverPopover: Stub,
    MarkdownRenderChild: Stub,
    MarkdownView: Stub,
    PluginSettingTab: Stub,
    Scope: Stub,
    SuggestModal: Stub,
    WorkspaceLeaf: Stub,
    getIconIds: () => [],
    setTooltip: () => {},
  };
});

import { LogSync } from "../src/tracking/log-sync";
import { parseDeviceLog, serializeDeviceLog } from "../src/tracking/device-log";
import { emptyLog, WritingLogData } from "../src/tracking/types";
import { FakeApp, flushAsync } from "./fakes/fake-app";
import { capturedNotices } from "./fakes/obsidian";

const OWN_ID = "dev-own-1";
const NOTE_PATH = "Inkswell/Writing log/Desktop (dev-ow).md";

function trackerStub(): { setRemoteLogs: (s: unknown[]) => void } {
  return { setRemoteLogs: () => {} };
}

function makeLogSync(app: FakeApp, log: WritingLogData): LogSync {
  const sync = new LogSync({
    app: app.asApp(),
    identity: { id: OWN_ID, name: "Desktop" },
    log,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    tracker: trackerStub() as never,
    folder: () => "Inkswell/Writing log",
    markSelfWrite: () => {},
  });
  sync.load();
  return sync;
}

describe("LogSync never writes over history only the note holds (#12)", () => {
  it("enabling sync with a smaller in-memory log (reinstall / backup restore) keeps the days only the device's own note holds", async () => {
    // The device's own note, mirrored before data.json was lost / rolled back:
    // it holds four days of history.
    const history = {
      "2026-12-15": 1200,
      "2026-12-16": 800,
      "2026-12-17": 1500,
      "2026-12-18": 950,
    };
    const app = new FakeApp({
      [NOTE_PATH]: serializeDeviceLog({
        id: OWN_ID,
        name: "Desktop",
        updated: "2026-12-18T20:00:00.000Z",
        daily: history,
        sprints: [{ start: "2026-12-17T10:00:00.000Z", durationSec: 1500, words: 600, goal: null }],
      }),
    });

    // data.json came back empty (plugin reinstalled: the localStorage device id
    // survives) or from a 4-day-old backup — either way the in-memory log lacks
    // those days.
    const log = emptyLog();
    const sync = makeLogSync(app, log);
    sync.setEnabled(true); // writer turns "Sync writing history" back on
    await sync.flush();
    await flushAsync();

    const after = parseDeviceLog(app.vault.raw(NOTE_PATH) ?? "");
    expect(after).not.toBeNull();
    // Correct behaviour: history only the note held is never erased.
    expect(after?.daily).toMatchObject(history);
    expect(after?.sprints.length).toBe(1);
  });
});

// --- main.ts persistence harness ----------------------------------------------------

import InkswellPlugin from "../main.ts";

const DIR = ".obsidian/plugins/inkswell";
const DATA = `${DIR}/data.json`;

/** The plugin dir on disk: data.json + backups/, through vault.adapter like the real plugin. */
class FakeAdapter {
  files = new Map<string, string>();
  async exists(p: string): Promise<boolean> {
    return this.files.has(p) || [...this.files.keys()].some((k) => k.startsWith(`${p}/`));
  }
  async read(p: string): Promise<string> {
    const v = this.files.get(p);
    if (v === undefined) throw new Error(`ENOENT ${p}`);
    return v;
  }
  async write(p: string, d: string): Promise<void> {
    this.files.set(p, d);
  }
  async mkdir(): Promise<void> {}
  async remove(p: string): Promise<void> {
    this.files.delete(p);
  }
  async list(dir: string): Promise<{ files: string[]; folders: string[] }> {
    const files = [...this.files.keys()].filter(
      (k) => k.startsWith(`${dir}/`) && !k.slice(dir.length + 1).includes("/")
    );
    return { files, folders: [] };
  }
  json(p = DATA): Record<string, unknown> | undefined {
    const v = this.files.get(p);
    return v === undefined ? undefined : (JSON.parse(v) as Record<string, unknown>);
  }
}

// readStoredData waits with window.setTimeout between its two reads.
const g = globalThis as unknown as { window?: unknown };
g.window ??= globalThis;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPlugin = InkswellPlugin & Record<string, any>;

/** One device running Inkswell against `adapter` (its plugin dir); state loaded as in onload. */
async function bootPlugin(adapter: FakeAdapter, app = new FakeApp()): Promise<AnyPlugin> {
  const a = app as unknown as {
    vault: { adapter: unknown };
    workspace: Record<string, unknown>;
  };
  a.vault.adapter = adapter;
  a.workspace.getLeavesOfType = () => [];
  const plugin = new InkswellPlugin(app.asApp(), { dir: DIR, id: "inkswell" } as never) as AnyPlugin;
  // UI/DOM side effects of adoptSettings are out of scope here.
  plugin.applyFormFactor = () => {};
  plugin.logSync = { setEnabled: () => {}, schedule: () => {}, flush: async () => {} } as never;
  await plugin.loadPersisted();
  return plugin;
}

function realData(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    settings: {
      welcomeSeen: true,
      categoryNoticeSeen: true,
      authorName: "Mina Mora",
      dailyWordGoal: 1500,
      customCategories: [{ id: "spell", label: "Spell", plural: "Spells", icon: "sparkles" }],
    },
    writingLog: { daily: { "2026-12-18": 2000 }, baselines: {}, sprints: [], mood: {} },
    ideas: [],
    activeProject: null,
    ...extra,
  };
}

describe("a session with saves held is kept on the device (#13)", () => {
  it("an idea captured while data.json is still downloading survives the app closing", async () => {
    const adapter = new FakeAdapter();
    // data.json not on this device yet (iCloud); a local backup exists.
    adapter.files.set(`${DIR}/backups/data-2026-12-18.json`, JSON.stringify(realData()));

    const phone = await bootPlugin(adapter);
    expect(phone.recovery?.kind).toBe("missing"); // precondition: running on the backup

    phone.addIdea("The lighthouse keeper's daughter narrates book two");
    await phone.persist(); // the quit-time flush (flushAllPending ends with persist)
    // App killed / closed; data.json still hasn't arrived on the next launch.

    const relaunch = await bootPlugin(adapter);
    const texts = (relaunch.ideas as { text: string }[]).map((i) => i.text);
    // Correct behaviour: a capture the UI confirmed is not silently lost.
    expect(texts).toContain("The lighthouse keeper's daughter narrates book two");
  });
});

describe("no data file and no backup on a vault that uses Inkswell (#14)", () => {
  it("a device whose data.json hasn't synced down (and has no local backups) does not reset the vault's settings on another device", async () => {
    // The synced plugin dir. Device B is running with the writer's real settings.
    const synced = new FakeAdapter();
    synced.files.set(DATA, JSON.stringify(realData()));
    const deviceB = await bootPlugin(synced);
    expect(deviceB.settings.customCategories.length).toBe(1);

    // Device A: same vault (Inkswell already in use), but its copy of the plugin
    // dir has main.js only — data.json not downloaded yet, no backups.
    const deviceADisk = new FakeAdapter();
    const deviceA = await bootPlugin(
      deviceADisk,
      new FakeApp({
        "Books/Novel/Novel.md": "---\nlongform:\n  format: scenes\n  title: Novel\n  sceneFolder: /\n  scenes:\n    - Opening\n---\n",
        "Books/Novel/Opening.md": "The tide came in.\n",
      })
    );
    expect(deviceA.recovery?.fresh).toBe(true); // saves held until the vault is checked
    await deviceA.persist(); // onLayoutReady's categoryNoticeSeen save

    // The sync tool carries A's data.json to B (A's file is newer).
    const fromA = deviceADisk.files.get(DATA);
    if (fromA !== undefined) synced.files.set(DATA, fromA);
    await deviceB.onExternalSettingsChange();

    // Correct behaviour: B's real settings are not replaced by A's defaults.
    expect(deviceB.settings.customCategories.length).toBe(1);
    expect(deviceB.settings.authorName).toBe("Mina Mora");
    expect(deviceB.settings.dailyWordGoal).toBe(1500);
  });
});

describe("ideas merge across devices (#15)", () => {
  it("an idea captured on the phone survives the desktop's next save of the synced data.json", async () => {
    const synced = new FakeAdapter();
    synced.files.set(DATA, JSON.stringify(realData()));
    const desktop = await bootPlugin(synced);
    const phone = await bootPlugin(synced);

    phone.addIdea("Chapter 12 should open on the ferry");
    await phone.persist();
    // Sanity: the phone's save did carry the idea.
    expect(JSON.stringify(synced.json()?.["ideas"])).toContain("ferry");

    // Sync delivers the phone's file to the desktop; the desktop writer keeps typing.
    await desktop.onExternalSettingsChange();
    await desktop.persist(); // tracker's debounced save

    // The phone was backgrounded/killed after capturing; next launch reads the synced file.
    const phoneAgain = await bootPlugin(synced);
    const texts = (phoneAgain.ideas as { text: string }[]).map((i) => i.text);
    expect(texts).toContain("Chapter 12 should open on the ferry");
  });
});

describe("settings a newer build wrote survive this build's saves (#16 #35)", () => {
  it("a device on an older build adopting a newer device's data.json keeps the list overrides it doesn't know", async () => {
    const synced = new FakeAdapter();
    synced.files.set(DATA, JSON.stringify(realData()));
    const olderDevice = await bootPlugin(synced); // runs this build

    // A newer build (another device) saves a list override for a list id this
    // build doesn't have yet, plus a hidden shipped item this build doesn't ship.
    const newer = realData();
    (newer["settings"] as Record<string, unknown>)["listOverrides"] = {
      "codex.roles": { hidden: ["role-mentor"] },
      "audit.story": { hidden: ["st-future-checkpoint"] },
    };
    synced.files.set(DATA, JSON.stringify(newer));
    await olderDevice.onExternalSettingsChange();
    await olderDevice.persist(); // the older device's next save (2 s after typing)

    const after = synced.json()?.["settings"] as { listOverrides?: Record<string, { hidden?: string[] }> };
    // Correct behaviour: data written by a newer build passes through untouched.
    expect(after.listOverrides?.["codex.roles"]).toEqual({ hidden: ["role-mentor"] });
    expect(after.listOverrides?.["audit.story"]?.hidden).toContain("st-future-checkpoint");
  });
});

// --- beyond the audit repros ---------------------------------------------------------

import { vaultUsesInkswell } from "../src/lib/fresh-install";

const pendingFiles = (adapter: FakeAdapter): string[] =>
  [...adapter.files.keys()].filter((k) => /\/data-pending-[^/]+\.json$/.test(k));

describe("held sessions (#13 #14), continued", () => {
  it("a held session is folded into data.json once the file can be read, and its pending file goes", async () => {
    const adapter = new FakeAdapter();
    adapter.files.set(`${DIR}/backups/data-2026-12-18.json`, JSON.stringify(realData()));
    const phone = await bootPlugin(adapter);
    phone.addIdea("Open on the ferry");
    await phone.persist();
    expect(adapter.files.has(DATA)).toBe(false); // held: data.json never written
    expect(pendingFiles(adapter)).toHaveLength(1);

    // data.json arrives (newer than the backup: another device changed the author).
    const real = realData();
    (real["settings"] as Record<string, unknown>)["authorName"] = "M. Mora";
    adapter.files.set(DATA, JSON.stringify(real));
    const relaunch = await bootPlugin(adapter);
    await relaunch.persistChain;

    expect(relaunch.recovery).toBeNull();
    expect(relaunch.settings.authorName).toBe("M. Mora"); // the file's newer setting
    expect((relaunch.ideas as { text: string }[]).map((i) => i.text)).toEqual(["Open on the ferry"]);
    expect(JSON.stringify(adapter.json()?.["ideas"])).toContain("ferry");
    expect(pendingFiles(adapter)).toHaveLength(0);
  });

  it("a new install on a vault without Inkswell notes starts saving once the vault is checked", async () => {
    const adapter = new FakeAdapter();
    const plugin = await bootPlugin(adapter, new FakeApp({ "Notes/Groceries.md": "Milk.\n" }));
    expect(plugin.recovery?.fresh).toBe(true);
    await plugin.settleFreshStart();
    await plugin.persistChain;
    expect(plugin.recovery).toBeNull();
    expect(adapter.json()?.["settings"]).toBeDefined();
  });

  it("held on the defaults, the arriving file wins for settings and keeps this session's idea", async () => {
    const adapter = new FakeAdapter();
    const app = new FakeApp({ "Codex/Anna.md": "---\ncodex: character\n---\n" });
    const device = await bootPlugin(adapter, app);
    await device.settleFreshStart();
    expect(device.recovery?.fresh).toBe(true); // the vault uses Inkswell: still held
    device.addIdea("A second narrator");
    await device.persist();
    expect(adapter.files.has(DATA)).toBe(false);

    adapter.files.set(DATA, JSON.stringify(realData()));
    await device.persist(); // the 5 s check finds the file
    expect(device.recovery).toBeNull();
    expect(device.settings.authorName).toBe("Mina Mora");
    expect(device.settings.customCategories).toHaveLength(1);
    const saved = adapter.json();
    expect(JSON.stringify(saved?.["ideas"])).toContain("second narrator");
    expect((saved?.["settings"] as { customCategories: unknown[] }).customCategories).toHaveLength(1);
  });

  it("vaultUsesInkswell: Inkswell-only keys count; a Longform index counts only without Longform installed", async () => {
    const withLongform = new FakeAdapter();
    withLongform.files.set(".obsidian/plugins/longform/manifest.json", "{}");
    const longformIndex = { "Books/N/N.md": "---\nlongform:\n  format: scenes\n  title: N\n---\n" };
    const check = async (files: Record<string, string>, adapter: FakeAdapter): Promise<boolean> => {
      const app = new FakeApp(files);
      (app as unknown as { vault: { adapter: unknown } }).vault.adapter = adapter;
      return vaultUsesInkswell(app.asApp());
    };
    expect(await check(longformIndex, new FakeAdapter())).toBe(true);
    expect(await check(longformIndex, withLongform)).toBe(false);
    expect(await check({ "Codex/A.md": "---\ncodex: place\n---\n" }, withLongform)).toBe(true);
    expect(await check({ "Notes/A.md": "---\ntags: [x]\n---\n" }, new FakeAdapter())).toBe(false);
  });
});

describe("ideas merge across devices (#15), continued", () => {
  it("a deletion made on the other device is taken, and this device's unsaved capture survives", async () => {
    const idea = { id: "i-1", text: "Old idea", created: "2026-12-01T00:00:00.000Z", pinned: false };
    const synced = new FakeAdapter();
    synced.files.set(DATA, JSON.stringify(realData({ ideas: [idea] })));
    const desktop = await bootPlugin(synced);
    const phone = await bootPlugin(synced);

    phone.removeIdea("i-1");
    await phone.persist();
    // Captured on the desktop, its save not run yet (addIdea would save at once).
    desktop.ideas.unshift({ id: "i-2", text: "New on desktop", created: "2026-12-20T00:00:00.000Z", pinned: false });
    await desktop.onExternalSettingsChange();
    expect((desktop.ideas as { text: string }[]).map((i) => i.text)).toEqual(["New on desktop"]);
    await desktop.persist();
    expect((synced.json()?.["ideas"] as { text: string }[]).map((i) => i.text)).toEqual(["New on desktop"]);
  });
});

describe("settings a newer build wrote (#35), continued", () => {
  it("an unknown option value and an unknown top-level key are saved back as stored; a changed setting saves as changed", async () => {
    const data = realData({ futureKey: { a: 1 } });
    (data["settings"] as Record<string, unknown>)["defaultCompileFormat"] = "rtf";
    const adapter = new FakeAdapter();
    adapter.files.set(DATA, JSON.stringify(data));
    const plugin = await bootPlugin(adapter);
    expect(plugin.settings.defaultCompileFormat).toBe("md"); // this build runs on what it knows

    plugin.settings.authorName = "Mina M.";
    await plugin.persist();
    const saved = adapter.json() as { futureKey: unknown; settings: Record<string, unknown> };
    expect(saved.futureKey).toEqual({ a: 1 });
    expect(saved.settings["defaultCompileFormat"]).toBe("rtf");
    expect(saved.settings["authorName"]).toBe("Mina M.");
  });
});

describe("a failed save is shown (#39)", () => {
  it("once per failure streak, again after a save has worked", async () => {
    const adapter = new FakeAdapter();
    adapter.files.set(DATA, JSON.stringify(realData()));
    const plugin = await bootPlugin(adapter);
    let fail = true;
    const write = adapter.write.bind(adapter);
    adapter.write = async (p: string, d: string) => {
      if (fail && p === DATA) throw new Error("EBUSY: resource busy or locked");
      await write(p, d);
    };
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    capturedNotices.length = 0;
    await plugin.persist();
    await plugin.persist();
    const shown = () => capturedNotices.filter((n) => n.includes("couldn't save")).length;
    expect(shown()).toBe(1);
    fail = false;
    await plugin.persist();
    fail = true;
    await plugin.persist();
    err.mockRestore();
    expect(shown()).toBe(2);
  });
});
