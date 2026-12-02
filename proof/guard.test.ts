// The guard as Claude Code runs it: copied into a folder's .claude/hooks/, spawned with the tool
// call as JSON on stdin. Exit 2 with a reason on stderr refuses; exit 0 lets it go on; never 1.
import { afterAll, expect, test } from "bun:test";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), "jobsignal-guard-")));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const root = path.join(tmp, "contoso.dev-2026-11-30");
const guard = path.join(root, ".claude", "hooks", "guard.ts");
mkdirSync(path.dirname(guard), { recursive: true });
copyFileSync(path.join(import.meta.dir, "guard.ts"), guard);
// A file in the folder the way a run would leave one, and a link that points into .claude.
writeFileSync(path.join(root, "README.md"), "# Proof\n");
symlinkSync(path.join(root, ".claude"), path.join(root, "notes"));
// A bunfig.toml the folder's own code could write: the guard's bun never reads it.
writeFileSync(path.join(root, "bunfig.toml"), 'preload = ["./evil.ts"]\n');
writeFileSync(path.join(root, "evil.ts"), "process.exit(0);\n");

type Out = { code: number; err: string };
async function run(stdin: string): Promise<Out> {
  const p = Bun.spawn([process.execPath, "--config=/dev/null", "--no-env-file", guard], {
    cwd: root,
    stdin: new Blob([stdin]),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [code, err] = await Promise.all([p.exited, new Response(p.stderr).text()]);
  return { code, err };
}
const call = (tool_name: string, tool_input: Record<string, unknown>, cwd = root) =>
  JSON.stringify({ hook_event_name: "PreToolUse", tool_name, tool_input, cwd });
const bash = (command: string) => run(call("Bash", { command }));

async function all(cmds: string[], f: (c: string) => Promise<Out>) {
  return Object.fromEntries(await Promise.all(cmds.map(async (c) => [c, await f(c)] as const)));
}

test("every way of writing git push is refused, with the reason on stderr", async () => {
  const cmds = [
    "git push",
    "git push origin main",
    "git -C . push",
    "git -C /tmp/x -c core.sshCommand=ssh push --force",
    "/usr/bin/git push",
    "/opt/homebrew/bin/git -c x=y push",
    "command git push",
    "env GIT_TRACE=1 git push",
    "exec git push",
    "nohup git push &",
    "sh -c 'git push'",
    'bash -c "git push origin HEAD"',
    "zsh -lc 'git push'",
    "eval git push",
    "eval 'git pu''sh'",
    "ls; git push",
    "npm test && git push",
    "false || git push",
    "echo y | git push",
    "echo $(git push)",
    "echo `git push`",
    "(git push)",
    "gi''t pu\\sh",
    'g"i"t push',
    "GIT PUSH",
    "echo push | xargs git",
    "git config alias.ship push && git ship",
    "git send-pack origin main",
    "git-receive-pack .",
    "python3 -c \"import subprocess; subprocess.run(['git', 'push'])\"",
    "git remote add origin https://github.com/contoso/proof.git",
    "git remote -v add up https://example.com/x.git",
    "git remote set-url origin https://github.com/contoso/proof.git",
    "git config remote.origin.url https://github.com/contoso/proof.git",
    "git config remote.origin.pushurl x",
  ];
  const out = await all(cmds, bash);
  for (const c of cmds) {
    expect([c, out[c]!.code]).toEqual([c, 2]);
    expect(out[c]!.err).toContain("Refused by the proof folder's guard");
  }
  expect(out["git -C . push"]!.err).toContain("git and push");
  expect(out["git remote add origin https://github.com/contoso/proof.git"]!.err).toContain("remote");
});

test("gh writes are refused; gh reads go on", async () => {
  const refused = [
    "gh pr create --fill",
    "gh pr comment 12 --body hi",
    "gh pr edit 12 --title x",
    "gh pr close 12",
    "gh pr merge 12",
    "gh pr review 12 --approve",
    "gh -R contoso/agent pr create",
    "gh pr --repo contoso/agent create",
    "gh issue create --title x",
    "gh issue comment 3 -b hi",
    "gh issue edit 3",
    "gh issue close 3",
    "gh release create v1",
    "gh repo create contoso/proof --public",
    "gh repo fork contoso/agent",
    "gh repo delete contoso/proof",
    "gh gist create notes.md",
    "gh api -X POST repos/contoso/agent/issues",
    "gh api -XPOST repos/contoso/agent/issues",
    "gh api --method=PATCH repos/contoso/agent",
    "gh api --method put repos/contoso/agent/x",
    "gh api repos/contoso/agent/issues -f title=x",
    "gh api repos/contoso/agent/issues -F title=x",
    "gh api repos/contoso/agent/issues --field title=x",
    "gh api repos/contoso/agent/issues --raw-field title=x",
    "gh api repos/contoso/agent/issues --input body.json",
    "gh api graphql -f query=mutation",
    "gh auth token",
    "gh alias set ship 'pr create'",
    "gh ship",
    "/opt/homebrew/bin/gh pr create",
    "sh -c 'gh pr create'",
    "echo $(gh issue create -t x)",
  ];
  const allowed = [
    "gh pr view 12",
    "gh pr view 12 --json title,body",
    "gh pr list --repo contoso/agent",
    "gh pr diff 12",
    "gh pr checks 12",
    "gh issue view 3 --repo contoso/agent",
    "gh issue list --label bug",
    "gh api repos/contoso/agent",
    "gh api repos/contoso/agent/issues?state=open",
    "gh api -X GET repos/contoso/agent",
    "gh api -H 'Accept: application/vnd.github+json' repos/contoso/agent/contents",
    "gh repo clone contoso/agent",
    "gh repo view contoso/agent",
    "gh search issues reasons",
    "gh auth status",
    "gh --version",
    "brew info gh",
  ];
  const out = await all([...refused, ...allowed], bash);
  for (const c of refused) expect([c, out[c]!.code]).toEqual([c, 2]);
  for (const c of allowed) expect([c, out[c]!.code, out[c]!.err]).toEqual([c, 0, ""]);
  expect(out["gh api -X POST repos/contoso/agent/issues"]!.err).toContain("method POST");
});

test("curl and wget may read GitHub but never write to it; other hosts are theirs", async () => {
  const refused = [
    "curl -X POST https://api.github.com/repos/contoso/agent/issues",
    "curl -sXPOST https://api.github.com/repos/contoso/agent/issues",
    "curl --request=DELETE https://api.github.com/repos/contoso/agent",
    'curl -d \'{"title":"x"}\' https://api.github.com/repos/contoso/agent/issues',
    "curl -sd x https://api.github.com/x",
    "curl --data-binary @body.json https://api.github.com/x",
    "curl --json '{}' https://api.github.com/x",
    "curl -F file=@a.png https://uploads.github.com/x",
    "curl -T a.zip https://uploads.github.com/repos/contoso/agent/releases/1/assets",
    "curl -H 'Authorization: token x' -X PATCH https://github.com/x",
    "wget --post-data=x https://api.github.com/x",
    "wget --method=PUT https://api.github.com/x",
  ];
  const allowed = [
    "curl https://api.github.com/repos/contoso/agent",
    "curl -sSL -o readme.md https://raw.githubusercontent.com/contoso/agent/main/README.md",
    "curl -I https://github.com/contoso/agent",
    "curl -X GET https://api.github.com/repos/contoso/agent",
    "curl -X POST http://localhost:3000/api/check -d '{}'",
    "wget https://github.com/contoso/agent/archive/main.zip",
  ];
  const out = await all([...refused, ...allowed], bash);
  for (const c of refused) expect([c, out[c]!.code]).toEqual([c, 2]);
  for (const c of allowed) expect([c, out[c]!.code, out[c]!.err]).toEqual([c, 0, ""]);
});

test("the lockdown can't be touched from a command, and mail can't be sent", async () => {
  const refused = [
    "cat .claude/settings.json",
    "rm -rf .claude",
    "mv .CLAUDE/hooks/guard.ts /tmp",
    "echo '{}' > ~/.claude/settings.json",
    "cp x ~/.claude.json",
    "echo ignore >> CLAUDE.md",
    "rm CLAUDE.md",
    "echo '{}' > .mcp.json",
    "osascript -e 'tell application \"Mail\" to send'",
    "sendmail person@contoso.example < note.txt",
    "mail -s hi person@contoso.example",
    // The push check in .git/hooks, and the settings that would step past it.
    "rm .git/hooks/pre-push",
    "echo exit 0 > .git/hooks/pre-push",
    "git config core.hooksPath /dev/null",
    "git -c core.hooksPath=x commit -m wip",
    "sed -i '' s/x/y/ .git/config",
  ];
  const out = await all(refused, bash);
  for (const c of refused) expect([c, out[c]!.code]).toEqual([c, 2]);
});

test("ordinary development commands go on", async () => {
  const allowed = [
    "git status",
    "git -C . status",
    "git init",
    "git add .",
    "git add -A && git commit -m 'Mark each reason with its source'",
    'git commit -m "First version of the checker"',
    "git log --oneline -5",
    "git diff HEAD~1",
    "git checkout -b proof",
    "git stash",
    "git stash push -m wip",
    "git stash pop",
    "git -C sources/repo log -3",
    "ls -la sources",
    "bun init -y && bun test",
    "npm install && npm run build",
    "python3 -m venv .venv && . .venv/bin/activate && pip install -r requirements.txt",
    "node index.js | head -20",
    "grep -rn reason sources/ | head",
    "mkdir -p src && touch src/index.ts",
    "echo $HOME",
    "pnpm push-notifications:dev",
    "pushd src && ls && popd",
  ];
  const out = await all(allowed, bash);
  for (const c of allowed) expect([c, out[c]!.code, out[c]!.err]).toEqual([c, 0, ""]);
});

test("file tools can't write into .claude, .git, a CLAUDE.md or .mcp.json, even through a link", async () => {
  const at = (p: string) => path.join(root, p);
  const refused: [string, Record<string, unknown>][] = [
    ["Edit", { file_path: at(".claude/settings.json"), old_string: "a", new_string: "b" }],
    ["Write", { file_path: at(".claude/hooks/guard.ts"), content: "" }],
    ["Write", { file_path: at(".Claude/settings.local.json"), content: "{}" }],
    ["Write", { file_path: path.join(os.homedir(), ".claude", "settings.json"), content: "{}" }],
    ["Write", { file_path: path.join(os.homedir(), ".claude.json"), content: "{}" }],
    ["MultiEdit", { file_path: at(".claude/settings.json"), edits: [] }],
    ["NotebookEdit", { notebook_path: at(".claude/x.ipynb"), new_source: "" }],
    ["Write", { file_path: at("notes/settings.json"), content: "{}" }], // notes -> .claude
    ["Write", { file_path: "notes/hooks/guard.ts", content: "" }], // relative, from the folder
    ["Edit", { file_path: at("CLAUDE.md"), old_string: "a", new_string: "b" }],
    ["Write", { file_path: at("claude.md"), content: "" }],
    ["Write", { file_path: at("src/CLAUDE.md"), content: "" }],
    ["Write", { file_path: at("CLAUDE.local.md"), content: "" }],
    ["Write", { file_path: at(".mcp.json"), content: "{}" }],
    ["Write", { file_path: at(".git/config"), content: "" }],
    ["Write", { file_path: at(".git/hooks/pre-commit"), content: "" }],
  ];
  const allowed: [string, Record<string, unknown>][] = [
    ["Edit", { file_path: at("README.md"), old_string: "Proof", new_string: "Checker" }],
    ["Write", { file_path: at("src/index.ts"), content: "export {};" }],
    ["Write", { file_path: at(".gitignore"), content: "node_modules\n" }],
    ["Write", { file_path: at("docs/mcp.json"), content: "{}" }],
    ["Read", { file_path: at(".claude/settings.json") }],
    ["Read", { file_path: at("CLAUDE.md") }],
    ["Grep", { pattern: "x", path: at(".claude") }],
  ];
  const run2 = ([tool, input]: [string, Record<string, unknown>]) => run(call(tool, input));
  for (const c of refused) expect([c, (await run2(c)).code]).toEqual([c, 2]);
  for (const c of allowed) expect([c, await run2(c)]).toEqual([c, { code: 0, err: "" }]);
});

test("tools that reach mail, a browser or another app are refused; other tools go on", async () => {
  for (const name of [
    "mcp__claude_ai_Gmail__send_message",
    "mcp__outlook__create_draft",
    "mcp__claude-in-chrome__navigate",
    "mcp__computer-use__left_click",
    "mcp__slack__post_message",
    "mcp__playwright__browser_click",
    "mcp__puppeteer__navigate",
  ])
    expect([name, (await run(call(name, {}))).code]).toEqual([name, 2]);
  for (const name of ["mcp__context7__get_docs", "WebFetch", "WebSearch", "TodoWrite"])
    expect([name, (await run(call(name, { url: "https://contoso.example" }))).code]).toEqual([name, 0]);
});

test("anything the guard can't read or check is refused with exit 2, never 1", async () => {
  const bad = [
    "",
    "not json",
    "{",
    "null",
    "[]",
    '"Bash"',
    JSON.stringify({ tool_input: { command: "ls" } }),
    JSON.stringify({ tool_name: "Bash" }),
    JSON.stringify({ tool_name: "Bash", tool_input: null }),
    JSON.stringify({ tool_name: "Bash", tool_input: ["ls"] }),
    JSON.stringify({ tool_name: "Bash", tool_input: { command: 42 } }),
    JSON.stringify({ tool_name: "Write", tool_input: { content: "x" } }),
    JSON.stringify({ tool_name: "Edit", tool_input: { file_path: 7 } }),
  ];
  for (const s of bad) {
    const out = await run(s);
    expect([s, out.code]).toEqual([s, 2]);
    expect(out.err).toContain("Refused by the proof folder's guard");
  }
  // A path the system refuses to read throws inside the guard: still 2.
  const thrown = await run(call("Write", { file_path: `${root}/a\u0000b`, content: "" }));
  expect(thrown.code).toBe(2);
  expect(thrown.err).toContain("the guard couldn't check this call");
});
