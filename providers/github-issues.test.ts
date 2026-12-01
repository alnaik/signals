import { afterAll, afterEach, expect, test } from "bun:test";
import { tempData } from "../core/testing.ts";
import { duplicateCheck } from "./github-issues.ts";

// An invented org and repo only. The network is mocked.
const data = tempData();
afterAll(data.cleanup);
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const ISSUE = "https://github.com/example-org/widget/issues/9";

/** GitHub's API, mocked: the issue (assigned), the repo (or a failure), and a timeline with one open PR. */
function mockGitHub(repo: { archived?: boolean; pushed_at?: string } | "fails"): string[] {
  const asked: string[] = [];
  globalThis.fetch = (async (input: string | URL) => {
    const url = String(input);
    asked.push(url);
    if (url.endsWith("/repos/example-org/widget"))
      return repo === "fails" ? new Response("boom", { status: 502 }) : Response.json(repo);
    if (url.endsWith("/issues/9"))
      return Response.json({ html_url: ISSUE, state: "open", assignees: [{ login: "someone" }] });
    if (url.includes("/issues/9/timeline"))
      return Response.json([
        {
          event: "cross-referenced",
          source: {
            issue: {
              html_url: "https://github.com/example-org/widget/pull/10",
              state: "open",
              pull_request: {},
            },
          },
        },
      ]);
    throw new Error(`no network in tests: ${url}`);
  }) as unknown as typeof fetch;
  return asked;
}

const OTHERS = ["assigned to someone", "open PR: https://github.com/example-org/widget/pull/10"];

test("an archived repo is flagged, with the year of its last push", async () => {
  const asked = mockGitHub({ archived: true, pushed_at: "2024-06-01T12:00:00Z" });
  expect(await duplicateCheck(ISSUE)).toEqual(["repo is archived (last push 2024)", ...OTHERS]);
  expect(asked).toContain("https://api.github.com/repos/example-org/widget");
});

test("a live repo is not flagged", async () => {
  mockGitHub({ archived: false, pushed_at: "2026-11-01T12:00:00Z" });
  expect(await duplicateCheck(ISSUE)).toEqual(OTHERS);
});

test("a repo read that fails leaves the other flags as before", async () => {
  mockGitHub("fails");
  expect(await duplicateCheck(ISSUE)).toEqual(OTHERS);
});

test("an issue read that fails still throws", async () => {
  globalThis.fetch = (async (input: string | URL) =>
    String(input).endsWith("/repos/example-org/widget")
      ? Response.json({ archived: true })
      : new Response("gone", { status: 404 })) as unknown as typeof fetch;
  await expect(duplicateCheck(ISSUE)).rejects.toThrow(/HTTP 404/);
});
