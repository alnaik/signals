// The proof folder on a thread, as its log holds it: which Narrow version a folder may be made
// from, the folder made for it, and the command that opens Claude Code in it. Browser-safe: the
// board reads a thread's folder with it too. The folder itself is made in proof/folder.ts.
import type { Entry } from "../core/log.ts";
import type { VersionData } from "../narrow/shape.ts";
import type { Clone } from "./clone.ts";

/** `onFailure` on a hook (which blocks every tool when the guard can't run) needs this Claude Code. */
export const MIN_CLAUDE = "2.1.295";

export const BRIEF_CHANGED = "The brief changed: press Narrow again";
export const SEATBELT =
  "The guard reads each command's text: a seatbelt, not a sandbox. A script written to a file and then run can still push, so Claude Code asks before every command it runs there.";

/** A folder made for one Narrow version: the log entry's data. */
export type FolderData = {
  text: string;
  path: string;
  narrow: string; // the Narrow entry it was made from
  claude: string | null; // `claude --version` as read when it was made; null when none answered
  claude_ok: boolean | null; // new enough for onFailure; null when the version couldn't be read
  git: string | null; // why git init failed, or null
  sources: number; // pages copied into sources/
  not_saved: number; // pages listed in BRIEF.md as not saved
  clone?: Clone | null; // a cited GitHub repo in sources/repo/, or why not; none when nothing cites one
};

/** "2.1.326 (Claude Code)" → [2, 1, 326]; null for anything without a version in it. */
export function parseVersion(text: string | null | undefined): number[] | null {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(String(text ?? ""));
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** Is this version at least `min`? null when it can't be read. */
export function atLeast(version: string | null | undefined, min = MIN_CLAUDE): boolean | null {
  const v = parseVersion(version);
  const m = parseVersion(min)!;
  if (!v || v.some((n) => !Number.isSafeInteger(n))) return null;
  for (let i = 0; i < 3; i++) if (v[i] !== m[i]) return v[i]! > m[i]!;
  return true;
}

/** A path as one shell word, in single quotes. */
export const shellQuote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** The command to copy: Claude Code in the folder, updated first when it was too old. */
export function startCommand(f: Pick<FolderData, "path" | "claude_ok">): string {
  const go = `cd ${shellQuote(f.path)} && claude`;
  return f.claude_ok === false ? `claude update && ${go}` : go;
}

/**
 * The thread's latest Narrow version under its latest brief, with its entry: `matches` is true only
 * when the entry records that brief as the one it was built from.
 */
export function currentVersion(
  entries: Entry[],
  brief: string | null | undefined,
): { entry: Entry; data: VersionData; matches: boolean } | null {
  let last: Entry | null = null;
  for (const e of entries) {
    if (e.kind === "research" && e.data?.problem) last = null;
    else if (e.kind === "narrow") last = e;
  }
  if (last?.data?.step !== "version") return null;
  return { entry: last, data: last.data as VersionData, matches: !!brief && last.refs?.[0] === brief };
}

/** The latest folder made from this Narrow entry, or null. */
export function folderOf(entries: Entry[], narrow: string | undefined): FolderData | null {
  if (!narrow) return null;
  const e = entries.findLast((x) => x.kind === "proof_folder" && x.data?.narrow === narrow);
  return e ? (e.data as FolderData) : null;
}
