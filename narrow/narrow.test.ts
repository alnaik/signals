import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { derive } from "../core/derive.ts";
import * as index from "../core/index-db.ts";
import { setSecret } from "../core/keychain.ts";
import { entries } from "../core/ledger.ts";
import { append, read } from "../core/log.ts";
import { paths } from "../core/paths.ts";
import { tempData } from "../core/testing.ts";
import { materialDir, notFetched } from "./material.ts";
import {
  type Answer,
  aboutYou,
  type Context,
  check,
  doneLines,
  linksIn,
  NO_STAKEHOLDER,
  narrowState,
  OUTSIDE_LEDGER,
  type Saved,
  type VersionData,
} from "./shape.ts";
import { EFFORT, fenceUrl, press, sourceBlocks } from "./write.ts";

// Invented company, people, issue and pages only. The model and the network are mocked.
const data = tempData();
afterAll(data.cleanup);
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});
beforeEach(() => {
  setSecret("anthropic", "sk-test");
  writeFileSync(
    paths.config(),
    '[runner]\nmode = "claude-code-api-key"\n[caps]\nmonth_usd = 100\n[polling]\nper_host_rps = 1000\n',
  );
  writeFileSync(
    paths.me("evidence.jsonl"),
    `${JSON.stringify({ claim: "Built a claim checker for AI answers", url: "https://example.com/claim" })}\n`,
  );
});

const ISSUE = "https://github.com/contoso-labs/agent/issues/42";
const PAGE = "https://blog.contoso.example/why-reasons";

let n = 0;
/** A thread with Work's brief citing: the posting (1), an issue (2), a blog post (3), an x.com post (4), a LinkedIn post (5), crt.sh (6). */
function thread(o: { person?: boolean; problem?: number[] } = {}): string {
  const id = `contoso${++n}.dev`;
  const fact = (text: string, url: string, quote: string, provider?: string) =>
    append(id, {
      actor: "gather",
      kind: "fact",
      data: { group: "product", text },
      source: { type: "page", url, quote, ...(provider ? { provider } : {}) },
    });
  append(id, {
    actor: "ats",
    kind: "signal",
    data: { company: "Contoso", kind: "posting", title: "Software Engineer", source_tag: "greenhouse" },
    source: { type: "page", url: `https://${id}/jobs/1` },
  });
  append(id, { actor: "board", kind: "decision", data: { action: "apply", url: `https://${id}/jobs/1` } });
  append(id, { actor: "board", kind: "decision", data: { action: "work" } });
  fact(
    "Posting: Software Engineer",
    `https://${id}/jobs/1`,
    "Trust in the reasons our agents give is the hard part.",
  );
  fact("Open issue: reasons drift from sources", ISSUE, "Reasons drift from sources");
  fact("Blog: why reasons matter", PAGE, "We need reasons people can check.");
  fact("A post about the agents", "https://x.com/someone/status/1", "agents ship soon");
  fact("A post on LinkedIn", "https://www.linkedin.com/posts/someone_1", "hiring");
  fact("New subdomains", `https://crt.sh/?q=%25.${id}`, "evals.contoso", "crt.sh");
  append(id, {
    actor: "worker",
    kind: "research",
    data: {
      problem: { text: "Agents' reasons drift from their sources", facts: o.problem ?? [1, 2] },
      person:
        o.person === false
          ? { name: "", role: "", text: "no person found", facts: [] }
          : { name: "Priya Example", role: "Head of Engineering", text: "owns the agents", facts: [1] },
      proof: {
        text: "a checker that ties each reason to its source",
        budget: "a weekend",
        facts: [2, 3, 4, 5, 6],
      },
    },
  });
  append(id, { actor: "worker", kind: "note", data: { event: "run_done" } });
  index.reindex(id);
  return id;
}

const said = (text: string, more: Partial<Answer["make"]> = {}) => ({
  text,
  facts: [],
  sources: [],
  evidence: [],
  ...more,
});
const GOOD: Answer = {
  make: said("A small CLI that marks each agent reason with the source line it rests on"),
  shows: said("Reasons drift from their sources, the issue's own complaint", { facts: [2] }),
  seen_as: "repo with one command",
  first_step: said(`Open ${ISSUE} and copy its failing example into a test`, { facts: [2] }),
  done_when: said("Before: a reason with no source. After: each reason marked. The difference: drift shows"),
  left_out: said("The dashboard and the shortlist integration"),
};

type Web = { asked: string[]; model: { effort?: string; system: string; max_tokens?: number }[] };
/** The web and the model, mocked: GitHub's API, the pages, then the model's answers in turn. */
function mockWeb(
  o: { answers?: unknown[]; assigned?: boolean; archived?: boolean; stop?: string; raw?: string } = {},
): Web {
  const web: Web = { asked: [], model: [] };
  const answers = [...(o.answers ?? [GOOD])];
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    web.asked.push(url);
    if (url.includes("api.anthropic.com")) {
      const body = JSON.parse(String(init?.body));
      web.model.push({
        effort: body.output_config?.effort,
        system: body.system,
        max_tokens: body.max_tokens,
      });
      const a = answers.length > 1 ? answers.shift() : answers[0];
      return Response.json({
        id: "m",
        type: "message",
        role: "assistant",
        model: body.model,
        stop_reason: o.stop ?? "end_turn",
        content: [{ type: "text", text: o.raw ?? JSON.stringify(a) }],
        usage: { input_tokens: 9000, output_tokens: 600 },
      });
    }
    if (url.endsWith("/repos/contoso-labs/agent"))
      return Response.json({ archived: !!o.archived, pushed_at: "2024-03-05T10:00:00Z" });
    if (url.endsWith("/issues/42"))
      return Response.json({
        title: "Reasons drift from sources",
        body: "Steps: ask the agent why; the reason cites nothing.",
        state: "open",
        comments: 2,
        assignees: o.assigned ? [{ login: "someone" }] : [],
      });
    if (url.includes("/issues/42/timeline")) return Response.json([]);
    if (url.includes("/issues/42/comments"))
      return Response.json([
        {
          body: "Same here.",
          user: { login: "a-user" },
          created_at: "2026-01-01",
          reactions: { total_count: 9 },
        },
        { body: "bot noise", user: { login: "ci", type: "Bot" }, created_at: "2026-01-02" },
      ]);
    if (url.endsWith("/robots.txt")) return new Response("", { status: 404 });
    if (url.startsWith("https://blog.contoso.example/") || url.includes("/jobs/1"))
      return new Response(
        `<html><body><p>${"We need reasons people can check, every one of them, line by line. ".repeat(4)}</p></body></html>`,
      );
    throw new Error(`no network in tests: ${url}`);
  }) as unknown as typeof fetch;
  return web;
}

const last = (id: string) => narrowState(read(id)).last;

test("the pages that won't snapshot are never fetched", () => {
  const boards = new Set(["boards.greenhouse.io/contoso"]);
  expect(notFetched("https://www.linkedin.com/posts/x_1", undefined, boards)).toBe("LinkedIn is never read");
  expect(notFetched("https://x.com/a/status/1", undefined, boards)).toMatch(/x\.com/);
  expect(notFetched("https://twitter.com/a/status/1", undefined, boards)).toMatch(/x\.com/);
  expect(notFetched("https://crt.sh/?q=%25.contoso.dev", "crt.sh", boards)).toMatch(/certificate/);
  expect(notFetched("https://github.com/contoso-labs/agent/tree/main/src", undefined, boards)).toMatch(
    /folder/,
  );
  expect(notFetched("https://boards.greenhouse.io/contoso", undefined, new Set())).toMatch(/board listing/);
  expect(notFetched("https://contoso.dev/careers", "board reads", new Set())).toMatch(/board listing/);
  expect(notFetched("https://www.boards.greenhouse.io/contoso/", undefined, boards)).toMatch(/board listing/);
  // A posting on a board, an issue, a repo and a page are read.
  expect(notFetched("https://boards.greenhouse.io/contoso/jobs/123", undefined, boards)).toBeNull();
  expect(notFetched(ISSUE, undefined, boards)).toBeNull();
  expect(notFetched("https://github.com/contoso-labs/agent", undefined, boards)).toBeNull();
  expect(notFetched(PAGE, undefined, boards)).toBeNull();
});

function ctx(id: string, saved: Saved[] = []): Context {
  const d = derive(read(id));
  return {
    facts: d.facts,
    problemFacts: [1, 2],
    cited: [1, 2, 3, 4, 5, 6],
    domain: id,
    saved,
    evidence: [{ claim: "Built a claim checker for AI answers", url: "https://example.com/claim" }],
  };
}

test("the checks: a good version passes whole", () => {
  const r = check(GOOD, ctx(thread()));
  expect(r.core).toEqual([]);
  expect(r.missing).toEqual([]);
  expect(Object.keys(r.version).sort()).toEqual(
    ["done_when", "first_step", "left_out", "make", "seen_as", "shows"].sort(),
  );
});

test("the checks: Make, Shows or First step failing rejects the version; the others are left out", () => {
  const c = ctx(thread());
  const r = check(
    {
      make: said(Array(31).fill("word").join(" ")),
      shows: said("Something else entirely", { facts: [3] }),
      seen_as: "a slide deck",
      first_step: said("Think about it for a while"),
      done_when: said("Done when it is at https://evil.example/page live"),
      left_out: said("Everything you already built at your last job"),
    },
    c,
  );
  expect(r.core).toEqual([
    "Make (over 30 words)",
    "Shows (it rests on none of the facts the brief's problem cites)",
    "First step (it names no cited fact's link and no saved file)",
  ]);
  expect(r.missing).toEqual([
    "missing: Done when (it had a link no fact holds (https://evil.example/page))",
    "missing: Left out (it spoke of your past work and cited no evidence item)",
    "missing: Seen as (not one of the four ways to see it)",
  ]);
  // A saved file is a first step too, and a line about you that cites your evidence stands.
  const saved: Saved[] = [{ url: PAGE, label: "Blog", kind: "page", file: "0123456789abcdef.txt" }];
  const ok = check(
    {
      ...GOOD,
      first_step: said("Read the saved blog post's three examples", { sources: [1] }),
      left_out: said("The dashboard; you already built the checker core", { evidence: [1] }),
    },
    { ...c, saved },
  );
  expect(ok.core).toEqual([]);
  expect(ok.version.first_step?.sources).toEqual([
    { url: PAGE, file: "0123456789abcdef.txt", label: "Blog" },
  ]);
  expect(ok.version.left_out?.evidence).toHaveLength(1);
});

test("links and lines about you are found as written", () => {
  expect(linksIn(`see ${ISSUE}, and www.contoso.dev/x. or contoso.dev/docs/a)`)).toEqual([
    ISSUE,
    "www.contoso.dev/x",
    "contoso.dev/docs/a",
  ]);
  expect(linksIn("before/after, v1.2 and README.md")).toEqual([]);
  // A bare domain, with no path, is a link too; file names and versions are not.
  expect(linksIn("Post it on evil.example.com, or contoso.dev's blog.")).toEqual([
    "evil.example.com",
    "contoso.dev",
  ]);
  expect(linksIn("Edit index.ts, main.py, setup.sh and Node.js, e.g. v2.1.3")).toEqual([]);
  expect(aboutYou("Reuse the checker you built last year")).toBe(true);
  expect(aboutYou("You’ve shipped this before")).toBe(true);
  expect(aboutYou("Open your terminal and clone the repo")).toBe(false);
});

test("Narrow reads the cited pages first, keeps them by hash, lists what it won't fetch, at high effort", async () => {
  const id = thread();
  const web = mockWeb();
  const toast = await press(id, { format: "code", idea: "  a tiny CLI \n first " });
  expect(toast).toBe("Narrowed · all six fields");
  // Never asked of the web: LinkedIn, x.com, crt.sh.
  expect(web.asked.some((u) => /linkedin|x\.com|crt\.sh/.test(u))).toBe(false);
  const v = last(id) as VersionData;
  expect(v.step).toBe("version");
  expect(v.opening).toBeNull();
  expect(v.steer).toEqual({ format: "code", idea: "a tiny CLI first" });
  const byUrl = new Map(v.saved.map((s) => [s.url, s]));
  expect(byUrl.get("https://x.com/someone/status/1")?.reason).toMatch(/x\.com/);
  expect(byUrl.get("https://www.linkedin.com/posts/someone_1")?.reason).toBe("LinkedIn is never read");
  expect(byUrl.get(`https://crt.sh/?q=%25.${id}`)?.reason).toMatch(/certificate/);
  for (const url of [ISSUE, PAGE, `https://${id}/jobs/1`]) {
    const file = byUrl.get(url)?.file;
    expect(file).toMatch(/^[0-9a-f]{16}\.txt$/);
    expect(existsSync(materialDir(id, file!))).toBe(true);
  }
  const issue = readFileSync(materialDir(id, byUrl.get(ISSUE)!.file!), "utf8");
  expect(issue).toContain("the reason cites nothing");
  expect(issue).toContain("Same here.");
  expect(issue).not.toContain("bot noise");
  // One call, at the step's own effort, its cost on the thread as the ledger has it.
  expect(web.model.map((m) => m.effort)).toEqual([EFFORT]);
  expect(EFFORT).not.toBe("low");
  const line = entries().findLast((e) => e.thread === id)!;
  expect(line).toMatchObject({ station: "narrow", model: "claude-sonnet-5-5", pressed: true });
  expect(v.usd).toBe(line.usd);
  expect(v.calls).toBe(1);
  expect(OUTSIDE_LEDGER).toMatch(/your own Claude Code session/);
});

test("a taken issue is said on the thread and nothing runs", async () => {
  const id = thread();
  const web = mockWeb({ assigned: true });
  const toast = await press(id, {});
  expect(toast).toContain(`${ISSUE} is taken (assigned to someone)`);
  expect(last(id)).toMatchObject({ step: "taken", issues: [{ url: ISSUE, flags: ["assigned to someone"] }] });
  expect(web.model).toEqual([]);
  expect(web.asked.some((u) => u.includes("blog.contoso"))).toBe(false);
});

test("a rejected version is asked for once more; a second rejection is a failure, never a partial version", async () => {
  const bad = { ...GOOD, shows: said("Not their problem", { facts: [3] }) };
  const id = thread();
  let web = mockWeb({ answers: [bad, GOOD] });
  await press(id, {});
  expect(web.model).toHaveLength(2);
  expect((last(id) as VersionData).calls).toBe(2);

  const other = thread();
  web = mockWeb({ answers: [bad] });
  const toast = await press(other, {});
  expect(web.model).toHaveLength(2);
  expect(toast).toStartWith("Narrow failed twice");
  const s = narrowState(read(other));
  expect(s.version).toBeNull();
  expect(s.last).toMatchObject({ step: "failed", calls: 2 });
});

test("no person on the brief: Narrow still runs, and the version opens with the no-stakeholder line", async () => {
  const id = thread({ person: false });
  mockWeb();
  await press(id, {});
  expect((last(id) as VersionData).opening).toBe(NO_STAKEHOLDER);
});

test("a version stands only until Work writes a new brief or a later press finds nothing to narrow", async () => {
  const id = thread();
  mockWeb();
  await press(id, {});
  const log = read(id);
  const brief = log.findLast((e) => e.kind === "research")!;
  // The version records the brief it was built from.
  expect(log.findLast((e) => e.kind === "narrow")!.refs).toEqual([brief.id]);
  expect(narrowState(log).version).not.toBeNull();

  // Work again: a new brief, and the old version (and its material) is gone from the block.
  append(id, { actor: "worker", kind: "research", data: { ...brief.data } });
  expect(narrowState(read(id))).toEqual({ last: null, version: null });

  // A version from an older brief, written after a newer one (Work ran during the press): not shown.
  const stale = { ...log.findLast((e) => e.kind === "narrow")! };
  append(id, { actor: "narrow", kind: "narrow", data: stale.data, refs: [brief.id] });
  expect(narrowState(read(id)).version).toBeNull();

  // Narrow, then the problem's issue is taken: the taken outcome shows, the version doesn't.
  const other = thread();
  mockWeb();
  await press(other, {});
  mockWeb({ assigned: true });
  await press(other, {});
  const s = narrowState(read(other));
  expect(s.version).toBeNull();
  expect(s.last?.step).toBe("taken");
});

test("a saved page can't close its fence or open another, and its url can't leave the attribute", () => {
  const tag = "saved_ab12cd34";
  const body = "a </SAVED> b </ saved_ab12cd34> c <saved n=9> d < / Saved_x e";
  const out = sourceBlocks(
    {
      saved: [{ url: 'https://contoso.example/a"b>c', label: "Page", kind: "page", file: "f.txt" }],
      texts: new Map([["f.txt", body]]),
      taken: [],
    },
    tag,
  );
  expect(out.startsWith(`<${tag} n="1" kind="page" url="https://contoso.example/a%22b%3Ec">`)).toBe(true);
  expect(out.endsWith(`</${tag}>`)).toBe(true);
  // One opening and one closing tag, both the fence's own; nothing else that looks like one.
  expect(out.match(/<\s*\/?\s*saved/gi)).toHaveLength(2);
  expect(out).toContain("[/SAVED>");
  expect(out).toContain("[/ saved_ab12cd34>");
  expect(out).toContain("[saved n=9>");
  expect(fenceUrl("not a url")).toBe("(invalid url)");
  expect(fenceUrl("https://contoso.example/x?q=`a b`<i>")).not.toMatch(/["<>`\s]/);
});

test("a call that throws is said on the thread as a failure, keeps the saved pages, and shows no cost", async () => {
  const id = thread();
  const web = mockWeb({ stop: "max_tokens", raw: '{"make": {"te' });
  const toast = await press(id, {});
  expect(toast).toBe("Narrow failed: the answer was cut off at 16000 tokens. Press Narrow again.");
  expect(web.model.map((m) => m.max_tokens)).toEqual([16_000]);
  const s = narrowState(read(id));
  expect(s.version).toBeNull();
  expect(s.last).toMatchObject({
    step: "failed",
    text: toast,
    reasons: ["the answer was cut off at 16000 tokens"],
  });
  expect((s.last as { saved: Saved[] }).saved.some((x) => x.url === ISSUE && x.file)).toBe(true);
  expect(toast).not.toMatch(/\$|usd/i);

  // Not JSON: asked once more, then said as a failure.
  const other = thread();
  const again = mockWeb({ raw: "not json" });
  expect(await press(other, {})).toBe("Narrow failed: the answer wasn't valid JSON. Press Narrow again.");
  expect(again.model).toHaveLength(2);
});

test("a taken issue cited only under the proof is still read, with a note; only the problem's own stops Narrow", async () => {
  // The problem rests on the posting and the blog post; the issue is cited under the proof only.
  const id = thread({ problem: [1, 3] });
  const web = mockWeb({
    assigned: true,
    answers: [{ ...GOOD, shows: said("Reasons people can check", { facts: [3] }) }],
  });
  expect(await press(id, {})).toBe("Narrowed · all six fields");
  expect(web.model).toHaveLength(1);
  const v = last(id) as VersionData;
  const issue = v.saved.find((x) => x.url === ISSUE)!;
  expect(issue.file).toMatch(/^[0-9a-f]{16}\.txt$/);
  expect(issue.note).toBe("taken: assigned to someone");
});

test("an archived repo's issue stops Narrow when it is the problem's own, and is a note when cited only under the proof", async () => {
  const id = thread();
  let web = mockWeb({ archived: true });
  const toast = await press(id, {});
  expect(toast).toContain(`${ISSUE} is taken (repo is archived (last push 2024))`);
  expect(last(id)).toMatchObject({
    step: "taken",
    issues: [{ url: ISSUE, flags: ["repo is archived (last push 2024)"] }],
  });
  expect(web.model).toEqual([]);

  const other = thread({ problem: [1, 3] });
  web = mockWeb({
    archived: true,
    answers: [{ ...GOOD, shows: said("Reasons people can check", { facts: [3] }) }],
  });
  expect(await press(other, {})).toBe("Narrowed · all six fields");
  expect(web.model).toHaveLength(1);
  const issue = (last(other) as VersionData).saved.find((x) => x.url === ISSUE)!;
  expect(issue.file).toMatch(/^[0-9a-f]{16}\.txt$/);
  expect(issue.note).toBe("taken: repo is archived (last push 2024)");
});

test("only the brief's cited facts and the saved pages may be linked; First step starts from one of them", () => {
  const id = thread();
  // Fact 7: on the thread, but the brief cites it nowhere.
  append(id, {
    actor: "gather",
    kind: "fact",
    data: { group: "product", text: "A forum thread" },
    source: { type: "page", url: "https://forum.contoso.example/t/9", quote: "slow reasons" },
  });
  const c = ctx(id);
  const r = check(
    {
      ...GOOD,
      first_step: said("Open the forum thread and copy its example", { facts: [7] }),
      done_when: said("Done when it is posted at https://forum.contoso.example/t/9"),
      left_out: said("Posting it on evil.example.com"),
    },
    c,
  );
  expect(r.core).toEqual(["First step (it names no cited fact's link and no saved file)"]);
  expect(r.missing).toEqual([
    "missing: Done when (it had a link no fact holds (https://forum.contoso.example/t/9))",
    "missing: Left out (it had a link no fact holds (evil.example.com))",
  ]);
  // A bare domain that is the thread's own, or a cited page's host, is no stray link.
  const ok = check(
    { ...GOOD, make: said(`A checker for ${id} agents`), left_out: said("A page on blog.contoso.example") },
    c,
  );
  expect(ok.core).toEqual([]);
  expect(ok.missing).toEqual([]);
});

test("Done when shows as before, after and difference when it is written that way", () => {
  expect(
    doneLines("Before: a reason with no source. After: each reason marked. The difference: drift shows"),
  ).toEqual([
    "Before: a reason with no source.",
    "After: each reason marked.",
    "The difference: drift shows",
  ]);
  expect(doneLines("before: slow; after: fast; difference: 3x")).toEqual([
    "before: slow;",
    "after: fast;",
    "difference: 3x",
  ]);
  expect(doneLines("Before: slow. After: fast.")).toEqual(["Before: slow. After: fast."]);
  expect(doneLines("It runs in one command and shows the difference")).toEqual([
    "It runs in one command and shows the difference",
  ]);
});
