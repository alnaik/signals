import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { append } from "../core/log.ts";
import { paths } from "../core/paths.ts";
import { tempData } from "../core/testing.ts";
import {
  hookScript,
  installPushCheck,
  lineProblem,
  outgoing,
  privateWords,
  scan,
  type Words,
} from "./leaks.ts";

// Invented people, numbers and addresses only.
const data = tempData();
const repo = realpathSync(mkdtempSync(path.join(os.tmpdir(), "jobsignal-push-")));
afterAll(() => {
  data.cleanup();
  rmSync(repo, { recursive: true, force: true });
});

const words: Words = {
  text: ["Dana Contoso", "me@example.com"],
  phones: ["5550104477"],
  emails: ["me@example.com"],
};

test("the profile's email and phone and everyone saved on the thread are private; noreply isn't", () => {
  writeFileSync(
    paths.me("profile.json"),
    JSON.stringify({ full_name: "Sam Person", email: "Me@Example.com", phone: "(555) 010-4477" }),
  );
  append("contoso.example", {
    actor: "gather",
    kind: "contact",
    data: {
      name: "Dana Contoso",
      role: "Engineering Manager",
      confidence: "pattern",
      channels: [
        { channel: "email", value: "dana@contoso.example", confidence: "verified" },
        { channel: "email", value: "12+bot@users.noreply.github.com", confidence: "verified" },
      ],
    },
  });
  append("contoso.example", {
    actor: "board",
    kind: "contact",
    data: { name: "Lee", confidence: "pattern" },
  });
  const w = privateWords("contoso.example");
  expect(w.emails.sort()).toEqual(["dana@contoso.example", "me@example.com"]);
  expect(w.phones).toEqual(["5550104477"]);
  // A first name alone ("Lee") would match ordinary words: only full names are kept.
  expect(w.text).toContain("Dana Contoso");
  expect(w.text).not.toContain("Lee");
  // Your own name is yours to publish: it is on every commit as the author already.
  expect(w.text).not.toContain("Sam Person");
});

test("a line is refused for a person, a number, a path on this Mac or a private file", () => {
  expect(lineProblem("Thanks to dana contoso for the intro", words)).toContain("Dana Contoso");
  expect(lineProblem("contact: ME@example.com", words)).toContain("me@example.com");
  expect(lineProblem("call 555-010-4477", words)).toBe("holds your phone number");
  expect(lineProblem('const DATA = "/Users/sam/dev/sandbox/x"', words)).toContain("/Users/sam");
  expect(lineProblem("cd ~/dev/proofs/contoso", words)).toContain("~/dev");
  expect(lineProblem("see sources/0123456789abcdef.txt", words)).toContain("sources/");
  expect(lineProblem("as BRIEF.md says", words)).toContain("BRIEF.md");
  for (const ok of [
    "def pay(invoice_id, amount):",
    "Docs: docs.example.com/guide",
    "port 4317",
    "~/.config/app",
  ])
    expect(lineProblem(ok, words)).toBeNull();
});

function git(...args: string[]) {
  const r = Bun.spawnSync(["git", ...args], { cwd: repo, stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  return r.stdout.toString().trim();
}
const commit = (file: string, text: string, email = "1+sam@users.noreply.github.com", force = false) => {
  writeFileSync(path.join(repo, file), text);
  git("add", ...(force ? ["-f"] : []), file);
  git("-c", `user.email=${email}`, "-c", "user.name=Sam", "commit", "-qm", `add ${file}`);
  return git("rev-parse", "HEAD");
};

test("every commit going out is read, history included; a clean push goes", () => {
  git("init", "-q");
  const clean = commit("gateway.py", "def pay(invoice):\n    return invoice\n");
  const z = "0".repeat(40);
  // A first push: no remote refs yet, so every commit is going out.
  const first = outgoing(`refs/heads/main ${clean} refs/heads/main ${z}\n`, "origin", repo);
  expect(first).toEqual([clean]);
  expect(scan(first, words, repo)).toEqual([]);

  const leak = commit("notes.md", "Intro via Dana Contoso\npath /Users/sam/dev/proofs\n");
  const fixed = commit("notes.md", "Intro\n");
  const brief = commit("BRIEF.md", "the brief\n", undefined, true);
  const mine = commit("x.py", "x = 1\n", "me@example.com");
  const sent = outgoing(`refs/heads/main ${mine} refs/heads/main ${clean}\n`, "origin", repo);
  expect(sent.sort()).toEqual([leak, fixed, brief, mine].sort());
  const found = scan(sent, words, repo);
  const said = found.map((f) => `${f.commit} ${f.where}: ${f.what}`).join("\n");
  // The leak was removed in a later commit, but the history still holds it.
  expect(said).toContain(`${leak.slice(0, 8)} notes.md:1: names "Dana Contoso"`);
  expect(said).toContain(`${leak.slice(0, 8)} notes.md:2: points at a path on this Mac (/Users/sam)`);
  expect(said).toContain(`${brief.slice(0, 8)} BRIEF.md: is one of the proof folder's private files`);
  expect(said).toContain(`${mine.slice(0, 8)} author: is your email (me@example.com)`);
});

test("the hook runs this check with the app's bun, the data folder and the thread, and refuses on any error", () => {
  const h = hookScript("contoso.example", "/opt/homebrew/bin/bun", "/data dir");
  expect(h).toContain(
    "JOBSIGNAL_DATA='/data dir' exec '/opt/homebrew/bin/bun' --config=/dev/null --no-env-file",
  );
  expect(h).toContain(`'${path.join(import.meta.dir, "leaks.ts")}' 'contoso.example' "$@"`);
  expect(() => hookScript("contoso.example", "/opt/it's/bun", "/d")).toThrow("quote");
  installPushCheck(repo, "contoso.example", process.execPath);
  const file = path.join(repo, ".git", "hooks", "pre-push");
  expect(statSync(file).mode & 0o111).toBeTruthy();
  expect(readFileSync(file, "utf8")).toStartWith("#!/bin/sh");
});
