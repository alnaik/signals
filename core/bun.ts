// Which bun to run. Homebrew's real binary lives in a versioned Cellar folder that an upgrade
// deletes: a board started from it would then fail every spawn (ENOENT on posix_spawn). Its bin/
// link on PATH survives upgrades.
import { existsSync } from "node:fs";

/** Bun's stable path, for what outlives this process (launchd agents): the PATH link over a Cellar folder. */
export function bunPath(exec = process.execPath, onPath = Bun.which("bun")): string {
  return exec.includes("/Cellar/") && onPath ? onPath : exec;
}

/**
 * Bun to spawn now: this process's own while it is still there, else the one on PATH (an upgrade
 * took this one's folder away), else this one's path as it was.
 */
export function bunNow(
  exec = process.execPath,
  onPath: () => string | null = () => Bun.which("bun"),
  exists: (p: string) => boolean = existsSync,
): string {
  if (exists(exec)) return exec;
  return onPath() ?? exec;
}
