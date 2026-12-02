// Make proof folder: one press on a thread with Narrow's version makes
// <proofs folder>/<thread id>-<YYYY-MM-DD> (then -2, -3…), never overwriting and never deleting.
// In it: BRIEF.md, CLAUDE.md, README.md, .gitignore, sources/ (the pages Narrow saved, copied by
// the names its version recorded), the lockdown (.claude/settings.json and the guard, a fixed file
// copied from proof/guard.ts), and git init with no remote. The folder is recorded on the thread.
import {
  constants,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { bunPath } from "../core/bun.ts";
import { loadConfig } from "../core/config.ts";
import { derive } from "../core/derive.ts";
import * as index from "../core/index-db.ts";
import { append, read } from "../core/log.ts";
import { dataDir } from "../core/paths.ts";
import { materialDir } from "../narrow/material.ts";
import { orgFor } from "../providers/github.ts";
import {
  briefMd,
  CLAUDE_MD,
  type Copied,
  GITIGNORE,
  type NotSaved,
  readmeMd,
  settingsJson,
} from "./brief.ts";
import { citedRepos, cloneRepo, type Git, pickRepo } from "./clone.ts";
import { installPushCheck } from "./leaks.ts";
import { atLeast, BRIEF_CHANGED, currentVersion, type FolderData, folderOf, MIN_CLAUDE } from "./shape.ts";

const THREAD = /^[a-z0-9.-]+$/;
const SAVED_FILE = /^[0-9a-f]{16}\.txt$/;
const FOLDER_NAME = /^[a-z0-9.-]+-\d{4}-\d{2}-\d{2}(-\d+)?$/;
// A proofs folder's path: letters, digits, spaces and a few marks. No quote, glob or newline, so
// it is safe as written in a permission rule, a hook's argument and a shell command.
const SAFE_PATH = /^[\p{L}\p{N} ._/@+,()-]+$/u;
const GUARD = path.join(import.meta.dir, "guard.ts");

export type Where = { home: string; data: string; app: string };
const here = (): Where => ({
  home: os.homedir(),
  data: dataDir(),
  app: path.resolve(import.meta.dir, ".."),
});

const realOr = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return path.resolve(p);
  }
};
const inside = (p: string, dir: string) => p === dir || p.startsWith(`${dir}${path.sep}`);

/**
 * The proofs folder as Settings has it, checked: `~` is your home folder; then it must be a full
 * path, inside your home folder, outside Job Signal's data and app folders, with no link on its
 * way. Throws the reason, in words, when it isn't.
 */
export function proofsRoot(typed: string, w: Where = here()): string {
  const raw = typed.trim();
  if (!raw) throw new Error("Give a folder for the proof folders");
  const home = realpathSync(w.home);
  if (raw.startsWith("~") && raw !== "~" && !raw.startsWith("~/"))
    throw new Error("Start it with ~/ for your home folder, or give the full path");
  const full = raw === "~" ? home : raw.startsWith("~/") ? path.join(home, raw.slice(2)) : raw;
  if (!path.isAbsolute(full)) throw new Error("Give the full path, starting with / or ~/");
  if (!SAFE_PATH.test(full))
    throw new Error("Use letters, digits, spaces and . _ - @ + , ( ) only in the folder's path");
  if (raw.split("/").some((p) => p === "." || p === "..")) throw new Error("Give the path without . or ..");
  const parts = full.split("/").filter(Boolean);
  if (parts.some((p) => p.toLowerCase().startsWith(".claude") || p.toLowerCase() === ".git"))
    throw new Error("Not inside a .claude or .git folder");
  const abs = `/${parts.join("/")}`;
  if (!inside(abs, home) || abs === home)
    throw new Error(`It must be a folder inside your home folder (${home})`);
  for (const [dir, what] of [
    [w.data, "Job Signal's data folder"],
    [w.app, "Job Signal's own folder"],
  ] as const)
    if (inside(abs, realOr(dir)) || inside(abs, path.resolve(dir)))
      throw new Error(`Not inside ${what} (${dir})`);
  // The part that exists already: no link on the way, and a folder.
  let have = abs;
  while (!existsSync(have)) have = path.dirname(have);
  if (realpathSync(have) !== have) throw new Error(`${have} is a link: give the folder it points to`);
  if (!statSync(have).isDirectory()) throw new Error(`${have} is a file, not a folder`);
  return abs;
}

/** The proofs folder from Settings, or the reason it can't be used. */
export function proofsFolder(w: Where = here()): {
  typed: string;
  path: string | null;
  error: string | null;
} {
  const typed = loadConfig().proofs.folder;
  try {
    return { typed, path: proofsRoot(typed, w), error: null };
  } catch (err) {
    return { typed, path: null, error: (err as Error).message };
  }
}

/** `claude --version`, as Claude Code answers it; null when nothing answers. */
export function claudeVersion(): string | null {
  const bin = process.env.JOBSIGNAL_CLAUDE_BIN ?? Bun.which("claude");
  if (!bin) return null;
  try {
    const r = Bun.spawnSync([bin, "--version"], { stdout: "pipe", stderr: "pipe", timeout: 10_000 });
    return r.exitCode === 0 ? r.stdout.toString().trim().slice(0, 80) || null : null;
  } catch {
    return null;
  }
}

/** Today as the folder's name has it, on this Mac's calendar. */
export const dayOf = (now: Date) =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

/** A new folder, never one that exists: <id>-<day>, else -2, -3… */
function newFolder(root: string, id: string, day: string): string {
  for (let n = 1; n < 100; n++) {
    const dir = path.join(root, n === 1 ? `${id}-${day}` : `${id}-${day}-${n}`);
    try {
      mkdirSync(dir); // not recursive: fails when it exists, so two presses never share one
      return dir;
    } catch (err) {
      if ((err as { code?: string }).code !== "EEXIST") throw err;
    }
  }
  throw new Error(`There are 99 folders for ${id} today already`);
}

const put = (file: string, text: string) => writeFileSync(file, text, { flag: "wx" });

export type Options = {
  where?: Where;
  now?: Date;
  bun?: string;
  claude?: () => string | null;
  org?: (domain: string, name?: string) => Promise<string | null>;
  git?: Git;
};

/** The thread, its brief and the version a folder is made from; throws when there is none to use. */
function versionOf(id: string) {
  if (!THREAD.test(id)) throw new Error("Not a thread id");
  const log = read(id);
  if (!log.length) throw new Error("No such thread");
  const d = { ...derive(log), id };
  if (!d.research) throw new Error("Press Work first: the folder starts from Work's brief");
  const cur = currentVersion(log, d.research.id);
  if (!cur) throw new Error("Press Narrow first: the folder is made from its 90-minute version");
  if (!cur.matches) throw new Error(BRIEF_CHANGED);
  return { log, d, cur };
}

/** One press of Make proof folder: returns the toast. Throws on a request that can't be made. */
export async function makeFolder(id: string, o: Options = {}): Promise<string> {
  const { d, cur } = versionOf(id);
  const now = o.now ?? new Date();
  const root = proofsRoot(loadConfig().proofs.folder, o.where ?? here());
  mkdirSync(root, { recursive: true });
  if (realpathSync(root) !== root) throw new Error(`${root} is a link: give the folder it points to`);
  const folder = newFolder(root, id, dayOf(now));
  if (realpathSync(folder) !== folder) throw new Error(`${folder} is a link`);

  // The lockdown and the rules first: a session opened while the rest is written is already held.
  mkdirSync(path.join(folder, ".claude", "hooks"), { recursive: true });
  put(path.join(folder, ".claude", "settings.json"), settingsJson(folder, o.bun ?? bunPath()));
  copyFileSync(GUARD, path.join(folder, ".claude", "hooks", "guard.ts"), constants.COPYFILE_EXCL);
  put(path.join(folder, "CLAUDE.md"), CLAUDE_MD);
  put(path.join(folder, ".gitignore"), GITIGNORE);
  let git: string | null = null;
  try {
    const r = Bun.spawnSync(["git", "init", "-q"], {
      cwd: folder,
      stdout: "pipe",
      stderr: "pipe",
      timeout: 20_000,
    });
    if (r.exitCode !== 0) git = r.stderr.toString().trim().slice(0, 200) || `git init exited ${r.exitCode}`;
    // The push check: your push from your own terminal is refused when it would publish personal data.
    else installPushCheck(folder, id, o.bun ?? bunPath());
  } catch (err) {
    git = (err as Error).message.slice(0, 200);
  }

  // sources/: only the files this version names, each name checked again (it comes from the log).
  mkdirSync(path.join(folder, "sources"));
  const copied: Copied[] = [];
  const notSaved: NotSaved[] = [];
  for (const s of cur.data.saved) {
    if (!s.file) {
      notSaved.push({ url: s.url, label: s.label, reason: s.reason ?? "not saved" });
      continue;
    }
    if (!SAVED_FILE.test(s.file)) {
      notSaved.push({ url: s.url, label: s.label, reason: "its file name isn't one Narrow writes" });
      continue;
    }
    const from = materialDir(id, s.file);
    if (!existsSync(from) || !lstatSync(from).isFile()) {
      notSaved.push({ url: s.url, label: s.label, reason: "its saved copy is gone from the thread" });
      continue;
    }
    copyFileSync(from, path.join(folder, "sources", s.file), constants.COPYFILE_EXCL);
    copied.push({ ...s, file: s.file });
  }

  // sources/repo/: a cited repo of the company's own org, cloned; any other waits for Clone it.
  const org = await (o.org ?? orgFor)(id, d.company || undefined).catch(() => null);
  const pick = pickRepo(citedRepos(d), org);
  const clone = pick?.status === "cloned" ? await cloneRepo(folder, pick.repo, o.git) : pick;

  put(path.join(folder, "BRIEF.md"), briefMd({ d, v: cur.data, copied, notSaved, clone, day: dayOf(now) }));
  put(path.join(folder, "README.md"), readmeMd(d));

  const claude = (o.claude ?? claudeVersion)();
  const data: FolderData = {
    text: `Proof started: ${folder}`,
    path: folder,
    narrow: cur.entry.id,
    claude,
    claude_ok: atLeast(claude),
    git,
    sources: copied.length,
    not_saved: notSaved.length,
    clone,
  };
  append(id, { actor: "proof", kind: "proof_folder", data, refs: [cur.entry.id] });
  index.reindex(id);
  return data.claude_ok === false
    ? `Proof folder made. Update Claude Code first: ${claude} is older than ${MIN_CLAUDE}`
    : `Proof folder made: ${folder}`;
}

/** Clone it: the repo the folder's record asked about, cloned into that folder now. */
export async function cloneAsked(id: string, git?: Git): Promise<string> {
  const { log, cur } = versionOf(id);
  const f = folderOf(log, cur.entry.id);
  if (!f) throw new Error("Make the proof folder first");
  if (f.clone?.status !== "ask") throw new Error("There is no repo waiting to be cloned");
  if (!existsSync(f.path)) throw new Error("The folder is gone or was moved: make it again");
  const clone = await cloneRepo(f.path, f.clone.repo, git);
  append(id, {
    actor: "proof",
    kind: "proof_folder",
    data: { ...f, clone, text: `${f.clone.repo} ${clone.status === "cloned" ? "cloned" : "not cloned"}` },
    refs: [cur.entry.id],
  });
  index.reindex(id);
  return clone.status === "cloned"
    ? `Cloned ${clone.repo} into sources/repo`
    : `${clone.repo} not cloned: ${clone.reason}`;
}

/** Open the folder made for the thread's current version in Finder: that recorded path only. */
export function openFolder(
  id: string,
  opener: (dir: string) => void = (dir) => Bun.spawn(["open", dir]),
): string {
  if (!THREAD.test(id)) throw new Error("Not a thread id");
  const log = read(id);
  const d = derive(log);
  const f = folderOf(log, currentVersion(log, d.research?.id)?.entry.id);
  if (!f) throw new Error("No proof folder on this thread yet");
  const dir = f.path;
  if (!path.isAbsolute(dir) || !FOLDER_NAME.test(path.basename(dir)))
    throw new Error("The recorded folder isn't one Job Signal makes");
  if (!existsSync(dir) || !lstatSync(dir).isDirectory())
    throw new Error("The folder is gone or was moved: make it again");
  opener(dir);
  return "Opened in Finder";
}
