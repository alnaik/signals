// The proof folder's guard: a PreToolUse hook that Claude Code runs before every tool call in a
// folder Job Signal made. proof/folder.ts copies this file, unchanged, into the folder's
// .claude/hooks/; the folder is two levels up from wherever it sits. It reads the tool call as JSON
// on stdin and exits 2, with the reason on stderr, to refuse it (Claude sees the reason); exit 0
// lets the call go on. Any error, and any input it doesn't understand, exits 2 too: it fails
// closed. It never exits 1, which Claude Code would read as "go ahead".
//
// It imports nothing but Node's built-ins, so it runs on its own, with nothing from Job Signal.
//
// What it refuses:
// - a command that mentions git together with push (or send-pack, receive-pack, send-email), in
//   any form: after -C or -c, a full path to git, inside sh -c, eval, $(…) or backticks, after ;,
//   && or |, quotes or backslashes inside the words, any case. `git stash push` is the exception.
// - git remote add or set-url, and git config of a remote's url;
// - gh, except the commands that only read (pr view, issue list, api without a write…);
// - curl or wget to github.com with a method other than GET or HEAD, or a body or upload;
// - osascript and sendmail anywhere, mail or mailx as a command;
// - any command that mentions .claude, CLAUDE.md or .mcp.json, or git's hooks, config or hooksPath;
// - a file tool's write to a path inside any .claude or .git folder, to ~/.claude.json, to any
//   CLAUDE.md, or to the folder's .mcp.json, read through links;
// - any tool whose name says mail, Outlook, browser, Chrome, computer use, Slack, Playwright or
//   Puppeteer.
// Everything else exits 0.
//
// A seatbelt, not a sandbox: it reads the command's text, so a script written to a file and then
// run can still do what the text never says. The other layers: the folder has no remote, a clone's
// push URL is disabled, Claude Code asks before every command, and CLAUDE.md.
import { readFileSync, realpathSync, writeSync } from "node:fs";
import path from "node:path";

const KEEP_OUT =
  "Job Signal's proof folder never publishes or contacts anyone: the user pushes, opens any pull request and sends any message by hand.";

// gh commands that only read: the group, then its verbs ("*": any).
const GH_READS: Record<string, string[] | "*"> = {
  pr: ["view", "list", "status", "diff", "checks"],
  issue: ["view", "list", "status"],
  release: ["view", "list", "download"],
  repo: ["view", "list", "clone"],
  gist: ["view", "list", "clone"],
  run: ["view", "list", "watch", "download"],
  workflow: ["view", "list"],
  label: ["list"],
  search: "*",
  status: "*",
  help: "*",
  version: "*",
  auth: ["status"],
};
const GH_VALUE_FLAGS = new Set(["-R", "--repo", "--hostname"]);

// curl's short options that take a value: the rest of the word, or the next word, is that value.
const CURL_VALUED = new Set("AbcCDeEHmoPQrtuUwxyYz".split(""));
const READ_METHODS = new Set(["GET", "HEAD"]);

const NAME_REFUSED = /mail|outlook|browser|chrome|computer|slack|playwright|puppeteer/i;
// Tools that only read files: they may name any path.
const READERS = new Set(["Read", "Glob", "Grep", "LS", "NotebookRead"]);
const WRITERS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);

type Input = { tool_name: string; tool_input: Record<string, unknown>; cwd?: unknown };

/** The command's text with quotes and backslashes taken out: `gi''t pu\sh` reads `git push`. */
const plain = (cmd: string) => cmd.replace(/[\\'"]/g, "");

const base = (word: string) => word.slice(word.lastIndexOf("/") + 1).toLowerCase();

/**
 * The command's words, by command: split at ; & | and newlines, and at spaces, brackets, commas,
 * $ and backticks, so a command inside $(…), backticks, sh -c '…' or a script's list
 * (["gh","pr","create"]) has its words in a row too.
 */
function segments(text: string): string[][] {
  return text
    .split(/[;&|\n\r]+/)
    .map((s) => s.split(/[\s()[\]{},`$<>]+/).filter(Boolean))
    .filter((w) => w.length);
}

function ghRefusal(args: string[]): string | null {
  let i = 0;
  const next = () => {
    while (i < args.length && args[i]!.startsWith("-")) i += GH_VALUE_FLAGS.has(args[i]!) ? 2 : 1;
    return args[i++];
  };
  const group = next()?.toLowerCase();
  if (!group) return null; // gh, gh --version, gh --help
  if (group === "api") {
    for (let j = i; j < args.length; j++) {
      const a = args[j]!;
      const name = a.split("=")[0]!;
      if (["-f", "-F", "--field", "--raw-field", "--input"].includes(name) || /^-[fF]./.test(a))
        return "gh api with -f, -F or --input sends a body, which makes it a write";
      if (name === "-X" || name === "--method" || /^-X./.test(a)) {
        const method =
          (a.includes("=")
            ? a.split("=")[1]
            : a.startsWith("-X") && a.length > 2
              ? a.slice(2)
              : args[j + 1]) ?? "";
        if (!READ_METHODS.has(method.toUpperCase()))
          return `gh api with method ${method || "(none)"} is a write`;
      }
    }
    return null;
  }
  const verbs = GH_READS[group];
  if (!verbs) return `gh ${group} is not one of the gh commands that only read`;
  if (verbs === "*") return null;
  const verb = next()?.toLowerCase();
  if (!verb || verbs.includes(verb)) return null;
  return `gh ${group} ${verb} is not one of the gh commands that only read`;
}

function curlRefusal(args: string[]): string | null {
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a.startsWith("--")) {
      const name = a.split("=")[0]!.toLowerCase();
      if (/^--(data|json|form|upload-file|config)/.test(name)) return `curl ${name} sends a body`;
      if (name === "--request") {
        const method = (a.includes("=") ? a.split("=")[1] : args[i + 1]) ?? "";
        if (!READ_METHODS.has(method.toUpperCase())) return `curl with method ${method} is a write`;
      }
    } else if (a.startsWith("-") && a.length > 1) {
      const letters = a.slice(1);
      for (let j = 0; j < letters.length; j++) {
        const c = letters[j]!;
        if ("dFTK".includes(c)) return `curl -${c} sends a body`;
        if (c === "X") {
          const method = letters.slice(j + 1) || args[i + 1] || "";
          if (!READ_METHODS.has(method.toUpperCase())) return `curl with method ${method} is a write`;
          break;
        }
        if (CURL_VALUED.has(c)) break;
      }
    }
  }
  return null;
}

function wgetRefusal(args: string[]): string | null {
  for (let i = 0; i < args.length; i++) {
    const name = args[i]!.split("=")[0]!.toLowerCase();
    if (/^--(post|body)-(data|file)$/.test(name)) return `wget ${name} sends a body`;
    if (name === "--method") {
      const method = (args[i]!.includes("=") ? args[i]!.split("=")[1] : args[i + 1]) ?? "";
      if (!READ_METHODS.has(method.toUpperCase())) return `wget with method ${method} is a write`;
    }
  }
  return null;
}

/** Why a shell command is refused, or null. */
export function commandRefusal(cmd: string): string | null {
  const text = plain(cmd);
  if (/\.claude\b/i.test(text))
    return "it mentions .claude, the folder's lockdown, which nothing here may touch";
  if (/\bclaude(\.local)?\.md\b/i.test(text)) return "it mentions CLAUDE.md, which nothing here may change";
  if (/\.mcp\.json\b/i.test(text)) return "it mentions .mcp.json, which nothing here may change";
  // The push check lives in .git/hooks; hooksPath would point git past it.
  if (/\.git\/(hooks|config)\b|hookspath/i.test(text))
    return "it touches git's hooks or config, where the push check lives, which nothing here may change";

  const git = /(?<![\w-])git(?!\w)/i.test(text);
  const pushless = text.replace(/\bstash\s+push\b/gi, "stash");
  if (git && (/(?<![\w-])push(?![\w-])/i.test(pushless) || /send-pack|receive-pack|send-email/i.test(text)))
    return "it mentions git and push. If push is only a word in a commit message, write the message without it";
  if (git && /\bremote\s+(?:-\S+\s+)*(add|set-url)\b/i.test(text)) return "it adds or changes a git remote";
  if (git && /\bremote\.\S*\.(push)?url\b|\burl\.\S*\.(push)?insteadof\b/i.test(text))
    return "it sets a git remote's address";

  for (const words of segments(text)) {
    if (/^(mail|mailx)$/i.test(base(words[0]!))) return "it sends mail";
    for (let i = 0; i < words.length; i++) {
      const prog = base(words[i]!);
      const args = words.slice(i + 1);
      if (prog === "osascript") return "osascript can send mail or messages and drive other apps";
      if (prog === "sendmail") return "it sends mail";
      if (prog === "gh") {
        const why = ghRefusal(args);
        if (why) return why;
      }
      if ((prog === "curl" || prog === "wget") && args.some((a) => /github\.com/i.test(a))) {
        const why = prog === "curl" ? curlRefusal(args) : wgetRefusal(args);
        if (why) return `${why} to GitHub`;
      }
    }
  }
  return null;
}

/** A path with the links on its way read: the nearest part that exists, resolved, then the rest. */
function real(p: string): string {
  let dir = p;
  const rest: string[] = [];
  for (;;) {
    try {
      return path.join(realpathSync(dir), ...rest);
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code !== "ENOENT" && code !== "ENOTDIR") throw err;
      const up = path.dirname(dir);
      if (up === dir) return p;
      rest.unshift(path.basename(dir));
      dir = up;
    }
  }
}

/** Why a file tool may not write this path, or null. */
export function pathRefusal(file: string, cwd: string, root: string): string | null {
  const p = path.resolve(cwd, file);
  const roots = [root, real(root)].map((r) => r.toLowerCase());
  for (const c of [p, real(p)]) {
    const lower = c.toLowerCase();
    const parts = lower.split(path.sep);
    if (parts.some((x) => x.startsWith(".claude")))
      return "it is inside a .claude folder, the lockdown, which nothing here may touch";
    if (parts.includes(".git")) return "it is inside .git, which only git itself may change";
    const name = parts.at(-1) ?? "";
    if (name === "claude.md" || name === "claude.local.md") return "CLAUDE.md files are not changed here";
    if (roots.some((r) => path.relative(r, lower) === ".mcp.json"))
      return "the folder's .mcp.json is not changed here";
  }
  return null;
}

/** The reason a tool call is refused, or null when it may go on. Throws on input it doesn't understand. */
export function decide(input: unknown, root: string): string | null {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new Error("the input is not a JSON object");
  const { tool_name: name, tool_input: args, cwd } = input as Input;
  if (typeof name !== "string" || !name) throw new Error("the input names no tool");
  if (!args || typeof args !== "object" || Array.isArray(args))
    throw new Error("the tool's input is not an object");
  if (NAME_REFUSED.test(name)) return `the tool ${name} can contact people or act in a browser or app`;

  // Bash, and any other tool that runs a command (Monitor).
  if (name === "Bash" && typeof args.command !== "string") throw new Error("the command is not text");
  if (typeof args.command === "string") {
    const why = commandRefusal(args.command);
    if (why) return why;
  }
  if (!READERS.has(name)) {
    const file = args.file_path ?? args.notebook_path;
    if (WRITERS.has(name) && (typeof file !== "string" || !file))
      throw new Error("the file tool names no path");
    if (file !== undefined) {
      if (typeof file !== "string") throw new Error("the path is not text");
      const why = pathRefusal(file, typeof cwd === "string" && cwd ? cwd : root, root);
      if (why) return why;
    }
  }
  return null;
}

function refuse(why: string): never {
  try {
    writeSync(2, `Refused by the proof folder's guard: ${why}. ${KEEP_OUT}\n`);
  } finally {
    process.exit(2);
  }
}

if (import.meta.main) {
  process.on("uncaughtException", (err) => refuse(`the guard failed (${String(err?.message ?? err)})`));
  let input: unknown;
  try {
    input = JSON.parse(readFileSync(0, "utf8"));
  } catch (err) {
    refuse(`the tool call couldn't be read (${(err as Error).message})`);
  }
  let why: string | null;
  try {
    why = decide(input, path.resolve(import.meta.dir, "..", ".."));
  } catch (err) {
    refuse(`the guard couldn't check this call (${(err as Error).message})`);
  }
  if (why) refuse(why);
  process.exit(0);
}
