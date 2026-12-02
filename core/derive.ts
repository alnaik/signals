// A thread's roles, its status word and everything the board shows are pure functions of
// its log. This is what lets the index be rebuilt from folders.
import type { Entry } from "./log.ts";
import { isRunNote, type RoleStatus, type ThreadStatus } from "./vocab.ts";

export type Channel = {
  channel: string;
  value: string;
  confidence: "verified" | "pattern" | "guessed";
  source?: string;
  url?: string;
};

// One person saved to the thread: a contact entry, by Work's gather or Look up. A thread keeps
// every one of them; `main` marks the one the thread is about (see mainContact).
export type Contact = {
  id: string; // the contact entry's id: Remove names it
  name: string;
  role: string;
  channels: Channel[];
  actor: string;
  ts: string;
  main: boolean;
};

export type Fact = {
  id: string;
  n: number;
  group: string;
  text: string;
  source?: Entry["source"];
  ts: string;
  actor: string;
  used: boolean;
  failed: boolean;
  late: boolean; // new: from a watched search, or added by a provider after the run
};

// One line of the research block, with the fact numbers it rests on. A line with no fact,
// or resting on a fact whose link broke, is uncited and shown greyed.
export type Cited = { text: string; facts: number[]; uncited: boolean };
export type Research = {
  id: string; // the research entry's id: what a later step (Narrow) was built from
  ts: string;
  problem: Cited;
  person: Cited & { name: string; role: string };
  proof: Cited & { budget: string };
  uncited: number;
  focusChanged: boolean; // a role's focus was turned since this brief: Work again aims it anew
};

export type Role = {
  key: string; // the posting's url, or its title when it has none
  title: string;
  location: string;
  url?: string;
  sourceTag: string;
  status: RoleStatus;
  since: string;
  reposted?: string;
  focus: boolean; // in what Work, Narrow and the proof folder aim at (off until you turn it on; none on = every role)
};

export type Summary = {
  id: string;
  company: string;
  status: ThreadStatus | null;
  statusSince: string;
  closeReason: string | null;
  tonight: boolean; // researching, next in line behind a run going (the log's word: "tonight")
  needsYou: boolean;
  finished: boolean; // applied, never worked and nothing else going on: shown under Applied
  dropped: boolean; // every role dismissed or gone, one dismissed, never worked, nothing else going on: shown under Dismissed
  ran: "no person found" | "researched" | "run stopped" | "no website found" | null; // how the last Work run ended, shown when there's no status
  roles: Role[];
  lastTs: string;
  contact: { name: string; role: string } | null;
  problem: string | null; // the research block's Problem line
  stage: Stage | null; // how far the proof got under the current brief
};

/**
 * How far the proof got under the thread's current brief: Work's brief, a Narrow version built
 * from it, a proof folder made from that version, a draft written since the brief. Only steps
 * taken for the current brief count: a new brief starts again at "brief". Mirrors
 * narrow/shape.ts narrowState and proof/shape.ts currentVersion, which the thread's blocks use.
 */
export const STAGES = ["brief", "narrowed", "folder", "drafted"] as const;
export type Stage = (typeof STAGES)[number];

export type Detail = Summary & {
  facts: Fact[];
  channels: Channel[]; // the main person's
  contacts: Contact[]; // everyone saved, oldest first, removed ones gone
  research: Research | null;
  entries: Entry[];
  proofsFolder?: string; // where Make proof folder saves, as Settings has it (added by the server)
};

// Closes written before the redesign; they still close the thread they're in.
const OLD_CLOSES: Record<string, string> = { hired: "hired", close_gone_quiet: "gone quiet" };

/** A url with its host as threads name it: lowercase, no www. */
function bareUrl(url: string): string {
  try {
    const u = new URL(url);
    u.hostname = u.hostname.replace(/^www\./, "");
    return u.href;
  } catch {
    return url;
  }
}

// A contact the free gather wrote (worker/gather.ts) carries the person's confidence word, and
// its name comes from a fact it added. Contacts from before the redesign have no confidence:
// the old model run wrote the name from recall, sometimes "Unknown".
export function isGathered(d: Record<string, unknown>): boolean {
  const name = String(d.name ?? "").trim();
  return (
    ["verified", "pattern", "guessed"].includes(String(d.confidence)) &&
    !!name &&
    name.toLowerCase() !== "unknown"
  );
}

// Contacts Work wrote: the gather's, and the worker's before the redesign. Anyone else's (Look up)
// was saved by you.
const byWork = (actor: string) => actor === "gather" || actor === "worker";

/** The thread's person: the one Work's research names, else the latest Work found, else the latest
 * saved. Never just the last entry: a person saved later sits beside them, it doesn't replace them. */
function mainContact(contacts: Contact[], named: string): Contact | undefined {
  const fold = (x: string) => x.trim().toLowerCase();
  return (
    (named.trim() ? contacts.findLast((c) => fold(c.name) === fold(named)) : undefined) ??
    contacts.findLast((c) => byWork(c.actor)) ??
    contacts.at(-1)
  );
}

export function derive(log: Entry[], now = new Date()): Detail {
  const first = log[0];
  const start = first?.ts ?? now.toISOString();
  const s: Detail = {
    id: "",
    company: "",
    status: null,
    statusSince: start,
    closeReason: null,
    tonight: false,
    needsYou: false,
    finished: false,
    dropped: false,
    ran: null,
    roles: [],
    lastTs: start,
    contact: null,
    problem: null,
    stage: null,
    facts: [],
    channels: [],
    contacts: [],
    research: null,
    entries: log,
  };

  // Where the conversation is: nothing yet, you wrote, they replied, or it's over.
  let phase: { word: "sent" | "replied" | "closed"; ts: string } | null = null;
  let researching: string | null = null; // Work pressed and no run has finished since
  let worked = false; // Work was pressed or a run ended, whoever it found: the thread stays in the list
  let lastRun: "done" | "stopped" | "no website" | null = null; // how the last worker run ended
  let stopped = 0; // runs that stopped early since; the second one leaves it to you
  const removed = new Set<string>(); // contact entries a Remove took back
  let workerDoneAt: string | null = null;
  const roles = new Map<string, Role>();
  const failed = new Set<string>();
  let block: Entry | null = null;
  // The proof's steps under the latest brief (see Stage).
  let version: string | null = null; // the Narrow version built from it, while it is the latest outcome
  let folder = false;
  let drafted = false;
  // The roles in focus when the brief was written, to tell a focus changed since. A role that
  // arrives later comes in out of focus, so it changes nothing here.
  const focusNow = () =>
    [...roles.values()]
      .filter((r) => r.focus)
      .map((r) => r.key)
      .sort()
      .join("\n");
  let focusAtBrief = "";

  // A key from another read may name the posting's host with www. (Weave's gone notes on 2026-10-28).
  const role = (key: string | undefined) =>
    key
      ? (roles.get(key) ?? [...roles.values()].find((r) => r.url && bareUrl(r.url) === bareUrl(key)))
      : undefined;
  const setRole = (key: string | undefined, status: RoleStatus, ts: string) => {
    const r = role(key);
    if (r && r.status !== status) Object.assign(r, { status, since: ts });
  };
  const close = (reason: string, ts: string) => {
    phase = { word: "closed", ts };
    s.closeReason = reason;
  };

  for (const e of log) {
    s.lastTs = e.ts;
    const d = e.data ?? {};
    switch (e.kind) {
      case "signal": {
        if (d.company && !s.company) s.company = d.company;
        const title = d.title ?? "";
        if (d.kind !== "posting" && !title) break; // a post or bookmark: in the timeline only
        const key = e.source?.url ?? title.toLowerCase();
        if (!key || roles.has(key)) break;
        const location = d.location ?? (e.source?.quote ?? "").split(" · ").slice(2).join(" · ");
        roles.set(key, {
          key,
          title: title || "a role",
          location,
          ...(e.source?.url ? { url: e.source.url } : {}),
          sourceTag: d.source_tag ?? d.source ?? "",
          status: "apply",
          since: e.ts,
          ...(d.reposted ? { reposted: d.reposted } : {}),
          focus: false,
        });
        break;
      }
      case "decision":
        switch (d.action) {
          case "apply":
            setRole(d.url, "apply", e.ts);
            if (phase?.word === "closed") {
              phase = null; // choosing a role at a closed company opens the thread again
              s.closeReason = null;
            }
            break;
          case "applied":
            setRole(d.url, "applied", e.ts);
            break;
          case "focus": {
            const r = role(d.url);
            // "only" (one role on, every other off) is no longer offered; older logs hold it.
            if (r && d.only) for (const x of roles.values()) x.focus = x === r;
            else if (r) r.focus = !!d.on;
            break;
          }
          case "drop":
            if (d.url) setRole(d.url, "dismissed", e.ts);
            else close([d.reason, d.text].filter(Boolean).join(": ") || "dropped", e.ts);
            break;
          case "work":
            worked = true;
            researching = e.ts;
            stopped = 0;
            s.tonight = !!d.tonight;
            break;
          case "mark_sent":
            if (phase?.word !== "closed") phase = { word: "sent", ts: e.ts };
            break;
          case "got_reply":
            if (phase?.word !== "closed") phase = { word: "replied", ts: e.ts };
            break;
          case "remove_contact":
            removed.add(String(d.entry));
            break;
          case "close":
            close(String(d.reason ?? "").trim() || "closed", e.ts);
            break;
          case "no":
            close([d.reason, d.text].filter(Boolean).join(": ") || "no", e.ts);
            break;
          default:
            if (OLD_CLOSES[d.action]) close(OLD_CLOSES[d.action]!, e.ts);
        }
        break;
      case "note":
        // A final stop (it never got going) or the second stop leaves it to you.
        if (isRunNote(e, "run_done") || (isRunNote(e, "run_incomplete") && (d.final || ++stopped >= 2)))
          researching = null;
        if (isRunNote(e, "run_done")) workerDoneAt = e.ts;
        if (isRunNote(e, "run_done") || isRunNote(e, "run_incomplete")) {
          worked = true;
          lastRun = isRunNote(e, "run_done")
            ? "done"
            : d.text === "no website found"
              ? "no website"
              : "stopped";
        }
        if (d.event === "gone") setRole(d.url, "gone", e.ts);
        if (d.event === "linkcheck" && d.fact) {
          if (d.result === "failed") failed.add(d.fact);
          else failed.delete(d.fact);
        }
        break;
      case "sent":
        // A past application (imported) is an applied role, not a message.
        if (d.channel === "application") for (const r of roles.values()) setRole(r.key, "applied", e.ts);
        else if (phase?.word !== "closed") phase = { word: "sent", ts: e.ts };
        break;
      case "reply":
        if (phase?.word !== "closed") phase = { word: "replied", ts: e.ts };
        break;
      case "contact":
        if (!isGathered(d)) break; // from before the redesign: a Timeline line only
        s.contacts.push({
          id: e.id,
          name: String(d.name).trim(),
          role: d.role ?? "",
          channels: d.channels ?? [],
          actor: e.actor,
          ts: e.ts,
          main: false,
        });
        break;
      case "fact":
        s.facts.push({
          id: e.id,
          n: s.facts.length + 1,
          group: d.group ?? "product",
          text: d.text,
          source: e.source,
          ts: e.ts,
          actor: e.actor,
          used: false,
          failed: false,
          late: !!d.new || (workerDoneAt !== null && e.actor !== "worker" && e.actor !== "you"),
        });
        break;
      case "research":
        if (d.problem) {
          block = e; // a research entry from before the redesign is a timeline line
          [version, folder, drafted] = [null, false, false];
          focusAtBrief = focusNow();
        }
        break;
      case "narrow":
        version = block && d.step === "version" && e.refs?.[0] === block.id ? e.id : null;
        folder = false;
        break;
      case "proof_folder":
        if (version && d.narrow === version) folder = true;
        break;
      case "draft":
        if (block && d.step === "draft") drafted = true;
        break;
      // Hypotheses, talking points, proof plans and problem tags from before the redesign
      // stay in the log and show only in the Timeline.
    }
  }

  // Who the thread is about, and everyone else saved beside them.
  s.contacts = s.contacts.filter((c) => !removed.has(c.id));
  const main = mainContact(s.contacts, String(block?.data.person?.name ?? ""));
  if (main) {
    main.main = true;
    s.contact = { name: main.name, role: main.role };
    s.channels = main.channels;
  }
  const contactAt = s.contacts.at(-1)?.ts ?? start;

  // The status word: the conversation first, then the research, then who it found.
  const p = phase as { word: "sent" | "replied" | "closed"; ts: string } | null;
  if (p) [s.status, s.statusSince] = [p.word, p.ts];
  else if (researching) [s.status, s.statusSince] = ["researching", researching];
  else if (s.contact?.name) [s.status, s.statusSince] = ["person found", contactAt];
  if (s.status !== "closed") s.closeReason = null;
  if (s.status !== "researching") s.tonight = false;
  s.roles = [...roles.values()];
  s.needsYou =
    s.status !== "closed" &&
    (s.roles.some((r) => r.status === "apply") || s.status === "person found" || s.status === "replied");
  // Finished: applied, every other role dismissed or gone, and no Work run, conversation or person.
  // A Work run that found no one still keeps it in the list. Choosing another role brings it back.
  s.finished =
    s.status === null &&
    !worked &&
    s.roles.some((r) => r.status === "applied") &&
    s.roles.every((r) => r.status !== "apply");
  // Dropped: no role applied or waiting, at least one dismissed, and no Work run, conversation or person.
  s.dropped =
    s.status === null &&
    !worked &&
    s.roles.some((r) => r.status === "dismissed") &&
    s.roles.every((r) => r.status === "dismissed" || r.status === "gone");

  // Facts: which are failed, which the research block cites.
  for (const f of s.facts) f.failed = failed.has(f.id) || !f.source;
  if (block) {
    const byN = new Map(s.facts.map((f) => [f.n, f]));
    const cite = (l: { text?: string; facts?: number[] } | undefined): Cited => {
      const facts = (l?.facts ?? []).filter((n) => byN.has(n));
      for (const n of facts) byN.get(n)!.used = true;
      return { text: l?.text ?? "", facts, uncited: !facts.length || facts.some((n) => byN.get(n)!.failed) };
    };
    const d = block.data;
    s.research = {
      id: block.id,
      ts: block.ts,
      problem: cite(d.problem),
      person: { ...cite(d.person), name: d.person?.name ?? "", role: d.person?.role ?? "" },
      proof: { ...cite(d.proof), budget: d.proof?.budget ?? "" },
      uncited: 0,
      focusChanged: focusNow() !== focusAtBrief,
    };
    s.research.uncited = [s.research.problem, s.research.person, s.research.proof].filter(
      (l) => l.uncited,
    ).length;
    s.problem = s.research.problem.text || null;
    s.stage = drafted ? "drafted" : folder ? "folder" : version ? "narrowed" : "brief";
  }
  // With no status word, how the last run ended. A contact nothing verified (old runs: "Unknown",
  // or a name from the model's recall) counts as no one; a research block naming someone the
  // gather didn't confirm (a commit author) is shown in the Drawer, so the word doesn't deny it.
  if (s.status === null && lastRun)
    s.ran =
      lastRun === "no website"
        ? "no website found"
        : lastRun === "stopped"
          ? "run stopped"
          : s.research?.person.name
            ? "researched"
            : "no person found";
  return s;
}

export function summarize(id: string, log: Entry[], now = new Date()): Summary {
  const d = derive(log, now);
  const { facts, channels, contacts, research, entries, ...summary } = d;
  return { ...summary, id, company: summary.company || id };
}

export function detail(id: string, log: Entry[], now = new Date()): Detail {
  const d = derive(log, now);
  return { ...d, id, company: d.company || id };
}

/**
 * The roles a thread aims at: not dismissed, and in focus. With none in focus (every role starts
 * out of focus), all the roles not dismissed, so a thread never aims at nothing. `open` keeps only the roles
 * still listed or applied to (apply, applied), as Narrow and the proof folder read them.
 */
export function focusOf(roles: Role[], open = false): Role[] {
  const live = roles.filter((r) =>
    open ? r.status === "apply" || r.status === "applied" : r.status !== "dismissed",
  );
  const focused = live.filter((r) => r.focus);
  return focused.length ? focused : live;
}

/**
 * The roles a fact is about, or [] for a company-wide fact (GitHub, crt.sh, HN, money). Work
 * writes three kinds about one role: the posting and what it says (its link is the role's),
 * the hiring-history line (it starts with the role's title), and who shared the posting (its
 * text names the title).
 */
export function rolesOfFact(f: Fact, roles: Role[]): Role[] {
  if (f.group !== "hiring") return [];
  const url = f.source?.url ? bareUrl(f.source.url) : "";
  const byUrl = url ? roles.filter((r) => r.url && bareUrl(r.url) === url) : [];
  if (byUrl.length) return byUrl;
  const title =
    /^Posting: (.+)$/.exec(f.text)?.[1] ??
    /^(.+?): on the board \d+ days/.exec(f.text)?.[1] ??
    /shared the (.+) posting$/.exec(f.text)?.[1] ??
    /^The posting says who the (.+) works for$/.exec(f.text)?.[1];
  return title ? roles.filter((r) => r.title === title) : [];
}

/** Whether a fact belongs in what Work and Narrow read: company-wide, or about a role in focus. */
export function factInFocus(f: Fact, roles: Role[], focused: Role[]): boolean {
  const about = rolesOfFact(f, roles);
  return !about.length || about.some((r) => focused.includes(r));
}
