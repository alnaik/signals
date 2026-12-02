// The proof folder's push check. Make proof folder installs it as the folder's .git/hooks/pre-push,
// so it runs when you push from your own terminal (Claude can't push from the folder at all). It
// refuses the push when any commit going out carries:
// - your email or phone (Settings' profile), or the name, email or phone of anyone saved on the
//   thread (the person a draft goes to, a hiring manager);
// - a path on this Mac (/Users/…, /home/…, ~/dev…), or a reference to the folder's private files
//   (BRIEF.md, a saved page's sources/<16 hex>.txt);
// - one of those private files itself (BRIEF.md, CLAUDE.md, .claude/, sources/);
// - an author or committer email that is yours from the profile (use GitHub's noreply address).
// The words are read at push time, so a person saved after the folder was made is covered too.
// It reads every added line of every commit going out, not only the last state: a leak removed in
// a later commit is still in the history. Binary files aren't read. Any error refuses the push.
// `git push --no-verify` skips it: that is the person's own call, in their own terminal.
import { chmodSync, writeFileSync } from "node:fs";
import path from "node:path";
import { profile } from "../apply/me.ts";
import { derive } from "../core/derive.ts";
import { read } from "../core/log.ts";
import { dataDir } from "../core/paths.ts";

export type Words = { text: string[]; phones: string[]; emails: string[] };
export type Finding = { commit: string; where: string; what: string };

const ZEROS = /^0+$/;
const NOREPLY = /@users\.noreply\.github\.com$/i;
const digits = (s: string) => s.replace(/\D/g, "");
const PRIVATE_FILE = /^(BRIEF\.md|CLAUDE\.md|CLAUDE\.local\.md|\.claude\/|sources\/)/;
const PATH_REF = /(?:\/Users|\/home)\/[^/\s'"`)]+|~\/(?:dev|proofs|JobSignal|\.jobsignal)\b/;
const FILE_REF = /\bsources\/[0-9a-f]{16}\.txt\b|\bBRIEF\.md\b/;

/** What may not leave: the profile's email and phone, and everyone saved on the thread. */
export function privateWords(thread: string): Words {
  const w: Words = { text: [], phones: [], emails: [] };
  const email = (v: string | undefined) => {
    const e = v?.trim().toLowerCase();
    if (e?.includes("@") && !NOREPLY.test(e)) w.emails.push(e);
  };
  const phone = (v: string | undefined) => {
    const d = digits(v ?? "");
    if (d.length >= 7) w.phones.push(d.slice(-10));
  };
  const me = profile();
  email(me.email);
  phone(me.phone);
  const d = derive(read(thread));
  const names = new Set<string>();
  for (const c of d.contacts) {
    names.add(c.name.trim());
    for (const ch of c.channels) {
      if (ch.channel === "email") email(ch.value);
      if (ch.channel === "phone") phone(ch.value);
    }
  }
  if (d.research?.person.name) names.add(d.research.person.name.trim());
  // A full name only (two words or more): a first name alone would match ordinary words.
  for (const n of names) if (n.split(/\s+/).length >= 2 && n.length >= 5) w.text.push(n);
  w.text.push(...w.emails);
  return w;
}

/** What in one line can't be published, or null. */
export function lineProblem(line: string, w: Words): string | null {
  const lower = line.toLowerCase();
  for (const t of w.text) if (lower.includes(t.toLowerCase())) return `names "${t}"`;
  const nums = digits(line);
  if (nums.length >= 7) for (const p of w.phones) if (nums.includes(p)) return "holds your phone number";
  const where = PATH_REF.exec(line);
  if (where) return `points at a path on this Mac (${where[0]})`;
  const file = FILE_REF.exec(line);
  if (file) return `refers to ${file[0]}, which stays in the proof folder`;
  return null;
}

function git(args: string[], cwd: string): string {
  const r = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`git ${args[0]} failed: ${r.stderr.toString().trim().slice(0, 200)}`);
  return r.stdout.toString();
}

/** The commits a push sends: pre-push's stdin lines, against what the remote already has. */
export function outgoing(stdin: string, remote: string, cwd: string): string[] {
  const shas = new Set<string>();
  for (const line of stdin.split("\n")) {
    const [, local, , theirs] = line.trim().split(/\s+/);
    if (!local || ZEROS.test(local)) continue; // a deleted ref sends nothing
    const range =
      theirs && !ZEROS.test(theirs) ? [`${theirs}..${local}`] : [local, "--not", `--remotes=${remote}`];
    for (const s of git(["rev-list", ...range], cwd).split("\n")) if (s) shas.add(s);
  }
  return [...shas];
}

/** Everything wrong with these commits, at most `max` lines of it. */
export function scan(commits: string[], w: Words, cwd: string, max = 30): Finding[] {
  const out: Finding[] = [];
  const add = (f: Finding) => out.length < max && out.push(f);
  for (const sha of commits) {
    const commit = sha.slice(0, 8);
    const [ae = "", ce = "", ...msg] = git(["show", "-s", "--format=%ae%n%ce%n%B", sha], cwd).split("\n");
    for (const e of [ae, ce])
      if (w.emails.includes(e.trim().toLowerCase()))
        add({ commit, where: "author", what: `is your email (${e.trim()}): use GitHub's noreply address` });
    msg.forEach((l, i) => {
      const why = lineProblem(l, w);
      if (why) add({ commit, where: `message line ${i + 1}`, what: why });
    });
    for (const f of git(["show", "--format=", "--name-only", "--no-renames", sha], cwd).split("\n"))
      if (f && PRIVATE_FILE.test(f))
        add({ commit, where: f, what: "is one of the proof folder's private files" });
    let file = "";
    let n = 0;
    for (const l of git(["show", "--format=", "-U0", "--no-color", "--no-ext-diff", sha], cwd).split("\n")) {
      if (l.startsWith("+++ ")) file = l.slice(4).replace(/^b\//, "");
      else if (l.startsWith("@@")) n = Number(/\+(\d+)/.exec(l)?.[1] ?? 0);
      else if (l.startsWith("+")) {
        const why = lineProblem(l.slice(1), w);
        if (why) add({ commit, where: `${file}:${n}`, what: why });
        n++;
      }
    }
  }
  return out;
}

/** The hook: a shell line that runs this file with the app's bun, the data folder and the thread. */
export function hookScript(thread: string, bun: string, data = dataDir()): string {
  const q = (s: string) => {
    if (s.includes("'")) throw new Error(`A quote in ${s}: the push check can't be written`);
    return `'${s}'`;
  };
  return [
    "#!/bin/sh",
    "# Job Signal: refuses a push that would publish personal data or a reference to this Mac's files.",
    "# It runs when you push from your terminal. To push anyway: git push --no-verify (your call).",
    `JOBSIGNAL_DATA=${q(data)} exec ${q(bun)} --config=/dev/null --no-env-file ${q(path.join(import.meta.dir, "leaks.ts"))} ${q(thread)} "$@"`,
    "",
  ].join("\n");
}

/** Write the folder's pre-push hook (over any there: the folder's own .git, made by Job Signal). */
export function installPushCheck(folder: string, thread: string, bun: string): void {
  const file = path.join(folder, ".git", "hooks", "pre-push");
  writeFileSync(file, hookScript(thread, bun));
  chmodSync(file, 0o755);
}

if (import.meta.main) {
  try {
    const [thread = "", remote = "origin"] = process.argv.slice(2);
    if (!/^[a-z0-9.-]+$/.test(thread)) throw new Error("no thread named");
    const cwd = process.cwd();
    const words = privateWords(thread);
    const found = scan(outgoing(await Bun.stdin.text(), remote, cwd), words, cwd);
    if (found.length) {
      console.error("Push refused by Job Signal's check: these would be published.\n");
      for (const f of found) console.error(`  ${f.commit}  ${f.where}: ${f.what}`);
      // A fix in a new commit leaves the leak in the history, which the push would still publish.
      console.error(
        "\nRewrite the commits that hold them (git commit --amend for the last one, git rebase -i for\n" +
          "older ones), then push again. A fix in a new commit isn't enough: the history still holds it.",
      );
      process.exit(1);
    }
  } catch (err) {
    console.error(`Push refused: Job Signal's check couldn't run (${(err as Error).message}).`);
    process.exit(1);
  }
}
