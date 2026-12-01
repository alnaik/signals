// Narrow's version, checked in code: what each of its six fields may hold, which failures send it
// back to the model once (Make, Shows, First step) and which only leave a field out. The model
// writes the words; this file decides what the thread shows. Browser-safe: the board reads a
// thread's version with it too.
import type { Fact } from "../core/derive.ts";
import type { Entry } from "../core/log.ts";
import { bare, countWords, type Evidence } from "../draft/shape.ts";

/** The steer's format choice; none means the model picks. */
export const FORMATS = { code: "Code", motion: "Motion demo", visual: "Visual" } as const;
export type Format = keyof typeof FORMATS;
export const MAX_IDEA = 200;

/** How the person will see the proof: one of four. */
export const SEEN_AS = ["repo with one command", "short screen recording", "live link", "one image"] as const;

export const NO_STAKEHOLDER = "No stakeholder named yet: find one before drafting";
export const OUTSIDE_LEDGER =
  "The real spend is your own claude session in the proof folder, outside this ledger.";
export const NO_PROBLEM_FACTS =
  "Nothing narrowed: the brief's problem rests on no fact that still holds. Press Work again.";

export type Field = "make" | "shows" | "first_step" | "done_when" | "left_out";
export const FIELDS: Field[] = ["make", "shows", "first_step", "done_when", "left_out"];
/** A failure in one of these sends the whole version back once; any other field is left out. */
export const CORE: Field[] = ["make", "shows", "first_step"];
export const LABEL: Record<Field | "seen_as", string> = {
  make: "Make",
  shows: "Shows",
  seen_as: "Seen as",
  first_step: "First step",
  done_when: "Done when",
  left_out: "Left out",
};
/** Words at most, per field. */
export const CAPS: Record<Field, number> = {
  make: 30,
  shows: 40,
  first_step: 40,
  done_when: 50,
  left_out: 40,
};

/**
 * What was fetched for the folder (1B writes it there): a page saved as `file` (a hash of its
 * text, in the thread's material/ folder), or the reason it wasn't.
 */
export type Saved = {
  url: string;
  label: string;
  kind: "posting" | "issue" | "repo" | "page";
  file?: string;
  reason?: string;
  note?: string; // saved, with something to check yourself (an issue GitHub didn't say is still open)
};

/** The model's answer, as its schema allows it. */
type Said = { text: string; facts: number[]; sources: number[]; evidence: number[] };
export type Answer = Record<Field, Said> & { seen_as: string };

/** A field as the thread shows it: its words and what it rests on. */
export type Line = {
  text: string;
  facts: number[];
  evidence: Evidence[];
  sources: { url: string; file: string; label: string }[];
};
export type Version = Partial<Record<Field, Line>> & { seen_as?: string };

export type Context = {
  facts: Fact[]; // the thread's, numbered as in the prompt
  problemFacts: number[]; // the facts the brief's problem cites: Shows rests on one
  saved: Saved[]; // numbered from 1 in the prompt; those with a file only
  evidence: Evidence[]; // numbered from 1 in the prompt
};

export type Checked = { version: Version; missing: string[]; core: string[] };

const clean = (s: unknown) =>
  String(s ?? "")
    .replace(/\s+/g, " ")
    .trim();

/** Every link a text holds, as written: http(s), www., or a bare domain with a path. */
export function linksIn(text: string): string[] {
  const found = text.match(
    /(?:https?:\/\/|www\.)[^\s<>"'()[\]]+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)+\/[^\s<>"'()[\]]*/gi,
  );
  return (found ?? []).map((l) => l.replace(/[.,;:!?…]+$/, ""));
}
const fold = (url: string) => bare(url).toLowerCase();

/**
 * A line that speaks of the candidate's own past work ("you built", "your earlier project", "as you
 * did at…"): it must cite an evidence item.
 */
export function aboutYou(text: string): boolean {
  return /\b(you(?:'ve| have)? (?:already )?(?:built|made|shipped|did|done|wrote|written|led|ran|created|designed|launched|worked)|you already|as you did|like you did|your (?:past|previous|earlier|prior|own) (?:work|project|projects|experience|tool|repo)|your experience|your evidence)\b/i.test(
    text.replace(/[’]/g, "'"),
  );
}

/**
 * The checks, in code. A field that fails is left out and listed as missing; `core` holds the
 * failures of Make, Shows and First step, any of which rejects the whole version.
 */
export function check(a: Answer, c: Context): Checked {
  const byN = new Map(c.facts.filter((f) => !f.failed).map((f) => [f.n, f]));
  const files = c.saved.filter((s) => s.file);
  const allowed = new Set(
    [...byN.values()]
      .flatMap((f) => (f.source?.url ? [fold(f.source.url)] : []))
      .concat(files.map((s) => fold(s.url))),
  );
  const version: Version = {};
  const missing: string[] = [];
  const core: string[] = [];

  for (const field of FIELDS) {
    const said = a[field] ?? { text: "", facts: [], sources: [], evidence: [] };
    const text = clean(said.text);
    const facts = [...new Set(said.facts ?? [])].filter((n) => byN.has(n));
    const evidence = [...new Set(said.evidence ?? [])].filter((i) => c.evidence[i - 1]);
    const sources = [...new Set(said.sources ?? [])].filter((i) => files[i - 1]);
    const stray = linksIn(text).find((l) => !allowed.has(fold(l)));
    const why: string | null = !text
      ? "nothing written"
      : countWords(text) > CAPS[field]
        ? `over ${CAPS[field]} words`
        : stray
          ? `it had a link no fact holds (${stray.slice(0, 80)})`
          : aboutYou(text) && !evidence.length
            ? "it spoke of your past work and cited no evidence item"
            : field === "shows" && !facts.some((n) => c.problemFacts.includes(n))
              ? "it rests on none of the facts the brief's problem cites"
              : field === "first_step" && !facts.some((n) => byN.get(n)!.source?.url) && !sources.length
                ? "it names no fact's link and no saved file"
                : null;
    if (why) {
      const line = `${LABEL[field]} (${why})`;
      if (CORE.includes(field)) core.push(line);
      else missing.push(`missing: ${line}`);
      continue;
    }
    version[field] = {
      text,
      facts,
      evidence: evidence.map((i) => c.evidence[i - 1]!),
      sources: sources.map((i) => {
        const s = files[i - 1]!;
        return { url: s.url, file: s.file!, label: s.label };
      }),
    };
  }

  const seen = clean(a.seen_as).toLowerCase();
  if ((SEEN_AS as readonly string[]).includes(seen)) version.seen_as = seen;
  else missing.push(`missing: ${LABEL.seen_as} (not one of the four ways to see it)`);
  return { version, missing, core };
}

/** The data a Narrow press writes on the thread. */
export type VersionData = {
  step: "version";
  text: string;
  opening: string | null; // the no-stakeholder line, when the brief names no one
  version: Version;
  missing: string[];
  steer: { format?: Format; idea?: string };
  saved: Saved[];
  usd: number;
  notional_usd: number;
  calls: number;
};
export type NarrowData =
  | VersionData
  | {
      step: "failed";
      text: string;
      reasons: string[];
      saved: Saved[];
      usd: number;
      notional_usd: number;
      calls: number;
    }
  | { step: "taken"; text: string; issues: { url: string; flags: string[] }[] }
  | { step: "none"; text: string };

/** The thread's latest Narrow outcome and its latest version. */
export function narrowState(entries: Entry[]): { last: NarrowData | null; version: VersionData | null } {
  let last: NarrowData | null = null;
  let version: VersionData | null = null;
  for (const e of entries) {
    if (e.kind !== "narrow") continue;
    last = e.data as NarrowData;
    if (last.step === "version") version = last;
  }
  return { last, version };
}

/** A cost as the ledger has it: the subscription's notional price beside its zero. */
export function costLine(d: { usd: number; notional_usd: number; calls: number }): string {
  const calls = `${d.calls} call${d.calls === 1 ? "" : "s"}`;
  if (d.usd > 0 || d.notional_usd === 0) return `This press: $${d.usd.toFixed(2)} · ${calls}`;
  return `This press: $0.00 on your Claude subscription (about $${d.notional_usd.toFixed(2)} at API prices) · ${calls}`;
}
