// A cited GitHub repo, cloned into a proof folder's sources/repo/. Only a repo whose owner is the
// company's own GitHub org (the one gather resolves, providers/github.ts orgFor) is cloned without
// asking; any other is shown on the thread with a Clone it press. The address is rebuilt from a
// strict owner/repo, never the fact's link as given. GitHub's API says first how big it is (200 MB
// at most) and whether it is archived (never cloned). The clone is shallow, with no submodules, no
// symlinks, no hooks, no file:// transport, no fsmonitor and no LFS download, and stops after 120
// seconds. Then its push address is made invalid, and every file an AI coding tool reads as
// instructions (CLAUDE.md, AGENTS.md, .claude/, .mcp.json, .cursor*…) is renamed *.inert, at any
// depth: Claude Code loads a nested CLAUDE.md when it reads into a folder. Job Signal never
// installs or runs anything in the clone.
import { existsSync, lstatSync, readdirSync, renameSync } from "node:fs";
import path from "node:path";
import type { Detail } from "../core/derive.ts";
import { citedFacts, githubParts } from "../narrow/material.ts";
import { gh } from "../providers/github.ts";

export const MAX_REPO_MB = 200;
export const CLONE_TIMEOUT_MS = 120_000;
const OWNER_REPO = /^[\w.-]+\/[\w.-]+$/;

/** What became of the clone, as the folder's record holds it. */
export type Clone = {
  repo: string; // owner/repo
  status: "cloned" | "ask" | "refused" | "failed";
  reason?: string; // why it wasn't cloned, or why it asks
  inert?: string[]; // paths renamed *.inert, inside sources/repo/
};

/** The GitHub repos the brief's cited facts link, the problem's first, as owner/repo. */
export function citedRepos(d: Detail): string[] {
  const r = d.research;
  if (!r) return [];
  const problem = new Set(r.problem.facts);
  const facts = citedFacts(d).sort((a, b) => Number(problem.has(b.n)) - Number(problem.has(a.n)));
  const out: string[] = [];
  for (const f of facts) {
    const g = f.source?.url ? githubParts(f.source.url) : null;
    if (!g) continue;
    const name = `${g.owner}/${g.repo}`;
    if (!OWNER_REPO.test(name) || /^\.+$/.test(g.owner) || /^\.+$/.test(g.repo)) continue;
    if (!out.some((x) => x.toLowerCase() === name.toLowerCase())) out.push(name);
  }
  return out;
}

/** The repo to clone and whether it may go without asking: the first whose owner is the company's org. */
export function pickRepo(repos: string[], org: string | null): Clone | null {
  if (!repos.length) return null;
  const own = org ? repos.find((x) => x.split("/")[0]!.toLowerCase() === org.toLowerCase()) : undefined;
  if (own) return { repo: own, status: "cloned" };
  return {
    repo: repos[0]!,
    status: "ask",
    reason: org
      ? `its owner isn't ${org}, the company's GitHub org`
      : "the company's GitHub org wasn't found, so it isn't known to be theirs",
  };
}

/** Files an AI coding tool reads as instructions or settings: renamed *.inert in the clone. */
export function isInstructions(name: string, dir: string): boolean {
  const n = name.toLowerCase();
  return (
    ["claude.md", "claude.local.md", "agents.md", "gemini.md", ".claude", ".mcp.json"].includes(n) ||
    n.startsWith(".cursor") ||
    n.startsWith(".windsurf") ||
    (n === "copilot-instructions.md" && path.basename(dir).toLowerCase() === ".github")
  );
}

/** Rename every instructions file at any depth, never inside .git or through a link; returns their paths. */
export function makeInert(root: string): string[] {
  const done: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = path.join(dir, name);
      const st = lstatSync(p);
      if (dir === root && name === ".git") continue;
      if (isInstructions(name, dir)) {
        let to = `${p}.inert`;
        for (let i = 2; existsSync(to); i++) to = `${p}.inert${i}`;
        renameSync(p, to);
        done.push(path.relative(root, p));
        continue;
      }
      if (st.isDirectory() && !st.isSymbolicLink()) walk(p);
    }
  };
  walk(root);
  return done;
}

/** One git command: its exit code and what it said on stderr. Tests swap it. */
export type Git = (
  args: string[],
  o: { cwd: string; env: Record<string, string>; timeoutMs: number },
) => Promise<{
  code: number;
  stderr: string;
}>;

export const runGit: Git = async (args, o) => {
  const p = Bun.spawn(["git", ...args], {
    cwd: o.cwd,
    env: { ...process.env, ...o.env },
    stdin: "ignore",
    stdout: "ignore",
    stderr: "pipe",
    timeout: o.timeoutMs,
    killSignal: "SIGKILL",
  });
  const [code, stderr] = await Promise.all([p.exited, new Response(p.stderr).text()]);
  return {
    code: p.signalCode ? -1 : code,
    stderr: p.signalCode ? `stopped after ${o.timeoutMs / 1000} s` : stderr,
  };
};

const ENV = { GIT_LFS_SKIP_SMUDGE: "1", GIT_TERMINAL_PROMPT: "0" };
const SAFE = [
  "core.symlinks=false",
  "core.hooksPath=/dev/null",
  "protocol.file.allow=never",
  "core.fsmonitor=false",
];

/** Clone owner/repo into <folder>/sources/repo under the rules above. Never throws: the outcome says. */
export async function cloneRepo(folder: string, repo: string, git: Git = runGit): Promise<Clone> {
  if (!OWNER_REPO.test(repo)) return { repo, status: "refused", reason: "not an owner/repo name" };
  const dest = path.join(folder, "sources", "repo");
  if (existsSync(dest)) return { repo, status: "refused", reason: "sources/repo is there already" };
  let info: { size?: number; archived?: boolean; private?: boolean };
  try {
    info = await gh(`/repos/${repo}`);
  } catch (err) {
    return {
      repo,
      status: "failed",
      reason: `GitHub didn't say how big it is (${(err as Error).message.slice(0, 120)})`,
    };
  }
  if (info.archived) return { repo, status: "refused", reason: "it is archived: never cloned" };
  if (info.private) return { repo, status: "refused", reason: "it is private" };
  const mb = (Number(info.size) || 0) / 1024;
  if (!Number.isFinite(mb) || mb > MAX_REPO_MB)
    return { repo, status: "refused", reason: `it is ${Math.round(mb)} MB, over ${MAX_REPO_MB} MB` };

  const url = `https://github.com/${repo}.git`;
  const clone = await git(
    [
      ...SAFE.flatMap((c) => ["-c", c]),
      "clone",
      "--depth",
      "1",
      "--single-branch",
      "--no-recurse-submodules",
      ...SAFE.filter((c) => !c.startsWith("protocol.")).flatMap((c) => ["--config", c]),
      "--",
      url,
      dest,
    ],
    { cwd: folder, env: ENV, timeoutMs: CLONE_TIMEOUT_MS },
  );
  if (clone.code !== 0)
    return {
      repo,
      status: "failed",
      reason: `git clone failed: ${clone.stderr.trim().slice(-200) || `exit ${clone.code}`}`,
    };
  // No push from the clone, whatever runs in it later.
  const push = await git(["remote", "set-url", "--push", "origin", "DISABLED"], {
    cwd: dest,
    env: ENV,
    timeoutMs: 20_000,
  });
  const inert = makeInert(dest);
  if (push.code !== 0)
    return {
      repo,
      status: "cloned",
      inert,
      reason: `its push address couldn't be disabled: ${push.stderr.trim().slice(0, 160)}`,
    };
  return { repo, status: "cloned", inert };
}
