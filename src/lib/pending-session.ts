/**
 * A session's changes while data.json saves are held (#13, #14).
 *
 * When data.json can't be read at load (not downloaded yet, or never synced to
 * this device), Inkswell holds every save: writing the file then would make a
 * sync tool upload stale state over newer history from another device. Without
 * somewhere else to put them, an idea the writer captured, a sprint, the day's
 * words, a setting changed in that session were lost when the app closed (on a
 * phone, usually killed rather than quit).
 *
 * So a held save writes the session here instead: one file per DEVICE in the
 * plugin dir (`data-pending-<device id>.json`), never data.json. It carries the
 * state the session started from and the state it reached, which is exactly
 * what `mergeRecoveredSession` needs to fold it into the real file once that
 * can be read. A sync tool may copy another device's pending file here; only
 * this device's own is ever read.
 *
 * All I/O goes through `vault.adapter` (the plugin dir is outside the vault's
 * file index; same reason as data-backup.ts).
 */

import { App, normalizePath } from "obsidian";
import type { PersistedState } from "./recovery-merge";
import { isPlainObject } from "./stored-data";

/** What a held session leaves behind. */
export interface PendingSession {
  /** The state the session started from (the backup, or defaults). */
  loaded: PersistedState;
  /** The state it had reached at its last held save. */
  now: PersistedState;
  /** ISO time of that save. */
  saved: string;
}

export function pendingPath(pluginDir: string, deviceId: string): string {
  const safe = deviceId.replace(/[^A-Za-z0-9_-]/g, "") || "device";
  return normalizePath(`${pluginDir}/data-pending-${safe}.json`);
}

function isState(v: unknown): v is PersistedState {
  return isPlainObject(v) && isPlainObject(v["settings"]) && isPlainObject(v["writingLog"]) && Array.isArray(v["ideas"]);
}

/** Write (replace) this device's pending session. Throws on a failed write. */
export async function writePending(
  app: App,
  pluginDir: string,
  deviceId: string,
  session: PendingSession
): Promise<void> {
  await app.vault.adapter.write(pendingPath(pluginDir, deviceId), JSON.stringify(session));
}

/** This device's pending session, or null (none, or unreadable). */
export async function readPending(app: App, pluginDir: string, deviceId: string): Promise<PendingSession | null> {
  const path = pendingPath(pluginDir, deviceId);
  try {
    if (!(await app.vault.adapter.exists(path))) return null;
    const raw: unknown = JSON.parse(await app.vault.adapter.read(path));
    if (!isPlainObject(raw) || !isState(raw["loaded"]) || !isState(raw["now"])) return null;
    return { loaded: raw["loaded"], now: raw["now"], saved: typeof raw["saved"] === "string" ? raw["saved"] : "" };
  } catch {
    return null;
  }
}

/** Remove this device's pending session once its changes are in data.json. */
export async function removePending(app: App, pluginDir: string, deviceId: string): Promise<void> {
  const path = pendingPath(pluginDir, deviceId);
  if (await app.vault.adapter.exists(path)) await app.vault.adapter.remove(path);
}
