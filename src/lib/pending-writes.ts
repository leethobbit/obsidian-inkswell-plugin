/**
 * Vault writes nobody awaits. An inline field saves on `change` with a
 * fire-and-forget `void tryFileOp(…)`, so when the quit flush commits a field
 * the writer was still typing in, nothing holds the save it starts: the window
 * could close mid-write. The writers inline fields go through
 * (`writeFrontmatter`, `writeSection`, `writeTemplateBody`) register here, and
 * the quit flush waits for them with {@link settleWrites}. Pure (no Obsidian).
 */

const pending = new Set<Promise<unknown>>();

/** `write`, remembered until it settles. Its result and rejection pass through untouched. */
export function trackWrite<T>(write: Promise<T>): Promise<T> {
  pending.add(write);
  const done = (): void => {
    pending.delete(write);
  };
  void write.then(done, done);
  return write;
}

/** Resolves once every tracked write, including ones started meanwhile, has settled. Never rejects. */
export async function settleWrites(): Promise<void> {
  while (pending.size > 0) await Promise.allSettled([...pending]);
}

/** Writes still in flight (tests). */
export function pendingWriteCount(): number {
  return pending.size;
}
