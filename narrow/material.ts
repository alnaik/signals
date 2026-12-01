// What Narrow reads before its call, kept for the proof folder (1B copies it into sources/).
//
// Storage: <data>/threads/<id>/material/<hash>.txt, one file per page, named by the first 16 hex
// of its text's sha256 (so the same text is one file, and a page's title never names a file). The
// index is the Narrow entry itself: its `saved` list maps each url to its file, or to the reason it
// wasn't saved. The log is the source of truth, so a version and the material it was built from
// stay together, and no second index can go stale.
//
// What is read: the thread's open roles' posting text (those in focus) (role_text, else fetched and kept the way
// the Inbox's read does it, ats/detail.ts roleText); and every link the brief cites: a GitHub issue
// (body and top comments, after a fresh check it is still open, unassigned and has no open PR: the
// problem's own issue taken stops Narrow, any other is kept with a note), a
// GitHub repo (README and top-level files), any other public page (a text snapshot through
// politeGet). Board listings, crt.sh, x.com, LinkedIn and GitHub folder views are never fetched:
// they are listed as not saved.
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isLinkedIn } from "../apply/linkedin.ts";
import { roleText } from "../ats/detail.ts";
import { ATS_URL, boardRoot } from "../ats/reader.ts";
import { open } from "../core/db.ts";
import { type Detail, type Fact, focusOf } from "../core/derive.ts";
import { htmlToText, politeGet } from "../core/http.ts";
import { paths } from "../core/paths.ts";
import { bare } from "../draft/shape.ts";
import { companyOfThread } from "../intake/companies.ts";
import { gh } from "../providers/github.ts";
import { duplicateCheck } from "../providers/github-issues.ts";
import type { Saved } from "./shape.ts";

export const MAX_TEXT = 20_000; // a saved page's text, at most
const MAX_ROLES = 10;
const MAX_COMMENTS = 8;

export const materialDir = (thread: string, ...rest: string[]) =>
  path.join(paths.thread(thread), "material", ...rest);

export type Material = {
  saved: Saved[];
  texts: Map<string, string>; // file → its text, for the prompt
  taken: { url: string; flags: string[] }[]; // the problem's cited issues closed, assigned or with an open PR
};

/** The facts the brief cites (problem, person, proof) that still hold, in order. */
export function citedFacts(d: Detail): Fact[] {
  if (!d.research) return [];
  const ns = new Set([...d.research.problem.facts, ...d.research.proof.facts, ...d.research.person.facts]);
  return d.facts.filter((f) => ns.has(f.n) && !f.failed);
}

type Gh = { owner: string; repo: string; rest: string[] };
const RESERVED = new Set([
  "orgs",
  "settings",
  "marketplace",
  "sponsors",
  "topics",
  "features",
  "apps",
  "enterprise",
  "search",
  "collections",
  "about",
  "pricing",
]);
/** A github.com link as owner, repo and the path after them; null for any other page. */
export function githubParts(url: string): Gh | null {
  try {
    const u = new URL(url);
    if (!/^(www\.)?github\.com$/i.test(u.hostname)) return null;
    const [owner, repo, ...rest] = u.pathname.split("/").filter(Boolean);
    if (!owner || !repo || RESERVED.has(owner.toLowerCase())) return null;
    if (!/^[\w.-]+$/.test(owner) || !/^[\w.-]+$/.test(repo)) return null;
    return { owner, repo: repo.replace(/\.git$/, ""), rest };
  } catch {
    return null;
  }
}
export const issueOf = (url: string) => {
  const g = githubParts(url);
  return g && g.rest[0] === "issues" && /^\d+$/.test(g.rest[1] ?? "") && g.rest.length === 2
    ? { ...g, n: g.rest[1]! }
    : null;
};
const repoOf = (url: string) => {
  const g = githubParts(url);
  return g && g.rest.length === 0 ? g : null;
};

/**
 * Why a link is never fetched for the folder, or null. A board listing is a board's own page (the
 * hiring history's source, or a link that is its board's root); a posting on it is read as a role.
 */
export function notFetched(url: string, provider: string | undefined, boards: Set<string>): string | null {
  let host = "";
  try {
    host = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "not a web address";
  }
  if (isLinkedIn(url)) return "LinkedIn is never read";
  if (host === "x.com" || host === "twitter.com" || host.endsWith(".x.com") || host.endsWith(".twitter.com"))
    return "an x.com post: no snapshot";
  if (host === "crt.sh") return "a certificate log listing: no snapshot";
  if (githubParts(url)?.rest[0] === "tree") return "a GitHub folder view: no snapshot";
  const root = ATS_URL.test(url) ? boardRoot(url) : null;
  if (
    provider === "board reads" ||
    boards.has(bare(url).toLowerCase()) ||
    (root && bare(root).toLowerCase() === bare(url).toLowerCase())
  )
    return "a job board listing: no snapshot";
  return null;
}

/** A text as kept: whole when it fits, else cut at MAX_TEXT. */
const capped = (t: string) =>
  t.length > MAX_TEXT ? `${t.slice(0, MAX_TEXT)}\n[cut at ${MAX_TEXT} characters]` : t;

async function issueText(i: { owner: string; repo: string; n: string }): Promise<string> {
  type Reactions = { reactions?: { total_count?: number } };
  const issue = await gh<
    { title: string; body?: string | null; state: string; comments: number } & Reactions
  >(`/repos/${i.owner}/${i.repo}/issues/${i.n}`);
  const comments = await gh<
    ({ body?: string | null; user: { login: string; type?: string }; created_at: string } & Reactions)[]
  >(`/repos/${i.owner}/${i.repo}/issues/${i.n}/comments?per_page=100`).catch(() => []);
  // The most-reacted comments, kept in the order they were written.
  const top = comments
    .filter((c) => c.user?.type !== "Bot" && (c.body ?? "").trim())
    .map((c, at) => ({ c, at }))
    .sort((a, b) => (b.c.reactions?.total_count ?? 0) - (a.c.reactions?.total_count ?? 0) || a.at - b.at)
    .slice(0, MAX_COMMENTS)
    .sort((a, b) => a.at - b.at);
  return [
    `${issue.title}`,
    `${issue.state} · ${issue.comments} comments · ${issue.reactions?.total_count ?? 0} reactions`,
    "",
    (issue.body ?? "").trim() || "(no description)",
    ...top.map(
      ({ c }) =>
        `\n--- comment by ${c.user.login} (${c.reactions?.total_count ?? 0} reactions)\n${(c.body ?? "").trim()}`,
    ),
  ].join("\n");
}

async function repoText(r: { owner: string; repo: string }): Promise<string> {
  const [readme, files] = await Promise.all([
    gh<{ content?: string; encoding?: string }>(`/repos/${r.owner}/${r.repo}/readme`).catch(() => null),
    gh<{ name: string; type: string }[]>(`/repos/${r.owner}/${r.repo}/contents`).catch(() => null),
  ]);
  if (!readme && !files) throw new Error("GitHub gave neither its README nor its files");
  const text =
    readme?.content && readme.encoding === "base64"
      ? Buffer.from(readme.content, "base64").toString("utf8")
      : "";
  return [
    `${r.owner}/${r.repo}`,
    files
      ? `Top-level files: ${files.map((f) => (f.type === "dir" ? `${f.name}/` : f.name)).join(", ")}`
      : "",
    "",
    text.trim() ? `README:\n${text.trim()}` : "(no README)",
  ].join("\n");
}

async function pageText(url: string): Promise<string> {
  const r = await politeGet(url, { accept: "text/html,text/plain;q=0.9,*/*;q=0.5", maxBytes: 2_000_000 });
  const head = r.text.slice(0, 1024);
  if (head.startsWith("%PDF") || head.includes("\0")) throw new Error("not a text page");
  const text = htmlToText(r.text);
  if (text.length < 80) throw new Error("no readable text");
  return text;
}

const why = (err: unknown) => {
  const e = err as { robots?: boolean; status?: number; message?: string };
  if (e.robots) return "its robots.txt refuses us";
  if (e.status === 404) return "not found";
  return `couldn't read it: ${String(e.message ?? err).slice(0, 100)}`;
};

/** The open roles' postings, by role: the stored text, else fetched now and kept. */
function roleIds(thread: string): Map<string, number> {
  const company = companyOfThread(thread);
  if (!company) return new Map();
  const rows = open()
    .query("SELECT id, url FROM roles WHERE company_id = ? ORDER BY closed_at IS NULL DESC, id DESC")
    .all(company.id) as { id: number; url: string }[];
  const out = new Map<string, number>();
  for (const r of rows) if (!out.has(r.url)) out.set(r.url, r.id);
  return out;
}

function boardsOf(thread: string): Set<string> {
  const company = companyOfThread(thread);
  if (!company) return new Set();
  const rows = open().query("SELECT url FROM boards WHERE company_id = ?").all(company.id) as {
    url: string;
  }[];
  return new Set(rows.map((r) => bare(r.url).toLowerCase()));
}

/**
 * Read and keep the material for one thread. A cited issue that is closed, assigned, in an archived
 * repo or has an open PR stops it before anything else is read only when it is the problem itself (the source of one of
 * the problem's facts): `taken` says which. Cited only under the person or the proof, a taken issue
 * is still read and kept, with a note that says it is taken.
 */
export async function gather(thread: string, d: Detail): Promise<Material> {
  const cited = citedFacts(d);
  const urls = [...new Map(cited.filter((f) => f.source?.url).map((f) => [f.source!.url!, f])).values()];
  const problem = new Set(d.research?.problem.facts ?? []);
  const problemUrls = new Set(
    d.facts.filter((f) => problem.has(f.n) && !f.failed && f.source?.url).map((f) => f.source!.url!),
  );
  const saved: Saved[] = [];
  const texts = new Map<string, string>();
  const taken: Material["taken"] = [];

  // First, the fresh check on every cited issue: the problem's own issue taken, and nothing else is read.
  const checked = new Map<string, string>(); // url → what to check yourself
  for (const f of urls) {
    const url = f.source!.url!;
    if (!issueOf(url)) continue;
    try {
      const flags = await duplicateCheck(url);
      if (!flags.length) continue;
      if (problemUrls.has(url)) taken.push({ url, flags });
      else checked.set(url, `taken: ${flags.join("; ")}`);
    } catch (err) {
      checked.set(url, `GitHub didn't say whether it is still open (${why(err)}): check it yourself`);
    }
  }
  if (taken.length) return { saved, texts, taken };

  const keep = (url: string, label: string, kind: Saved["kind"], text: string) => {
    const body = capped(text.trim());
    const file = `${createHash("sha256").update(body).digest("hex").slice(0, 16)}.txt`;
    mkdirSync(materialDir(thread), { recursive: true });
    writeFileSync(materialDir(thread, file), body);
    texts.set(file, body);
    const s: Saved = { url, label, kind, file };
    saved.push(s);
    return s;
  };
  const skip = (url: string, label: string, kind: Saved["kind"], reason: string) =>
    saved.push({ url, label, kind, reason });
  const done = new Set<string>();

  // The postings of the open roles.
  const ids = roleIds(thread);
  const roles = focusOf(d.roles, true).filter((r) => r.url); // the open roles in focus
  for (const r of roles.slice(0, MAX_ROLES)) {
    const url = r.url!;
    done.add(url);
    const label = `Posting: ${r.title}`;
    if (isLinkedIn(url)) {
      skip(url, label, "posting", "LinkedIn is never read");
      continue;
    }
    try {
      const id = ids.get(url);
      const text = id !== undefined ? await roleText(id) : await pageText(url);
      if (!text?.trim()) skip(url, label, "posting", "no readable text");
      else keep(url, label, "posting", htmlToText(text));
    } catch (err) {
      skip(url, label, "posting", why(err));
    }
  }

  // The links the brief cites.
  const boards = boardsOf(thread);
  for (const f of urls) {
    const url = f.source!.url!;
    if (done.has(url)) continue;
    done.add(url);
    const label = f.text.slice(0, 120);
    const no = notFetched(url, f.source?.provider, boards);
    const issue = issueOf(url);
    const repo = repoOf(url);
    const kind: Saved["kind"] = issue ? "issue" : repo ? "repo" : "page";
    if (no) {
      skip(url, label, kind, no);
      continue;
    }
    try {
      const text = issue ? await issueText(issue) : repo ? await repoText(repo) : await pageText(url);
      const s = keep(url, label, kind, text);
      const unsure = checked.get(url);
      if (unsure) s.note = unsure;
    } catch (err) {
      const unsure = checked.get(url);
      if (unsure?.startsWith("taken: ")) saved.push({ url, label, kind, reason: why(err), note: unsure });
      else skip(url, label, kind, unsure ?? why(err));
    }
  }
  return { saved, texts, taken };
}
