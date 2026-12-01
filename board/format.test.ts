import { expect, test } from "bun:test";
import { framed, roleHref, rowWord, safeHref } from "./format.ts";

test("only http(s) links are clickable", () => {
  expect(safeHref("https://quillmark.dev/docs/")).toBe("https://quillmark.dev/docs/");
  expect(safeHref("javascript:alert(1)")).toBeUndefined();
  expect(safeHref("data:text/html,<script>alert(1)</script>")).toBeUndefined();
  expect(safeHref("not a url")).toBeUndefined();
  expect(safeHref("file:///etc/passwd")).toBeUndefined();
  expect(safeHref("mailto:jobs@quillmark.dev")).toBeUndefined();
  expect(safeHref(undefined)).toBeUndefined();
});

test("a role's link may also be a mail link, and nothing else", () => {
  expect(roleHref("https://jobs.lever.co/acme/1")).toBe("https://jobs.lever.co/acme/1");
  expect(roleHref("http://acme.dev/careers/1")).toBe("http://acme.dev/careers/1");
  expect(roleHref("mailto:jobs@acme.dev?subject=Engineer")).toBe("mailto:jobs@acme.dev?subject=Engineer");
  expect(roleHref("javascript:alert(1)")).toBeUndefined();
  expect(roleHref("file:///etc/passwd")).toBeUndefined();
  expect(roleHref("vscode://file/x")).toBeUndefined();
  expect(roleHref("not a url")).toBeUndefined();
  expect(roleHref("")).toBeUndefined();
});

test("the board won't run inside another page's frame", () => {
  const own = { top: null as unknown, self: null as unknown };
  own.top = own.self = own;
  expect(framed(own)).toBe(false);
  expect(framed({ top: {}, self: own })).toBe(true);
});

test("the Threads list shows the furthest proof stage, unless the conversation says more", () => {
  const at = { statusSince: new Date().toISOString(), closeReason: null, ran: null };
  expect(rowWord({ ...at, status: "person found", stage: null })).toEqual({
    word: "person found",
    context: null,
  });
  expect(rowWord({ ...at, status: "person found", stage: "brief" })).toEqual({
    word: "brief",
    context: "person found",
  });
  expect(rowWord({ ...at, status: null, ran: "no person found", stage: "brief" })).toEqual({
    word: "brief",
    context: "no person found",
  });
  expect(rowWord({ ...at, status: "person found", stage: "narrowed" })).toEqual({
    word: "narrowed",
    context: null,
  });
  expect(rowWord({ ...at, status: null, stage: "folder" }).word).toBe("folder ready");
  expect(rowWord({ ...at, status: null, stage: "drafted" }).word).toBe("drafted");
  expect(rowWord({ ...at, status: "sent", stage: "drafted" }).word).toMatch(/^sent · /);
  expect(rowWord({ ...at, status: "researching", stage: "folder" }).word).toBe("researching");
});
