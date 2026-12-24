import { mkdir, rm, stat } from "node:fs/promises";
import path from "node:path";

import { test } from "@playwright/test";

const LOCK_DIR = path.join(import.meta.dirname, "../playwright/.locks");
/** A lock older than this belongs to a crashed worker. */
const STALE_MS = 5 * 60_000;
const POLL_MS = 500;

/**
 * Runs `fn` while no other Playwright worker holds the lock `name`. For tests that edit shared
 * singletons (the settings global): the device projects run in parallel and would overwrite each
 * other's values half-way through. Waiting for the turn does not count against the test's timeout.
 */
export async function withLock<T>(name: string, fn: () => Promise<T>): Promise<T> {
  await mkdir(LOCK_DIR, { recursive: true });
  const lock = path.join(LOCK_DIR, name);
  for (;;) {
    try {
      await mkdir(lock);
      break;
    } catch {
      const age = await stat(lock).then(
        (s) => Date.now() - s.mtimeMs,
        () => 0,
      );
      if (age > STALE_MS) await rm(lock, { recursive: true, force: true });
      const { timeout } = test.info();
      // 0 is «no limit». A bit more than the wait, for the calls around it.
      if (timeout > 0) test.setTimeout(timeout + POLL_MS + 50);
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
  }
  try {
    return await fn();
  } finally {
    await rm(lock, { recursive: true, force: true });
  }
}
