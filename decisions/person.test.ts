import { afterAll, afterEach, expect, test } from "bun:test";
import { derive } from "../core/derive.ts";
import { entries } from "../core/ledger.ts";
import { append, read } from "../core/log.ts";
import { tempData } from "../core/testing.ts";
import { setPerson } from "./person.ts";

// Invented company and people. Nothing may reach the network.
const data = tempData();
afterAll(data.cleanup);
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function thread(id: string) {
  append(id, {
    actor: "ats",
    kind: "signal",
    data: { company: "Contoso", kind: "posting", title: "Backend Engineer" },
    source: { type: "page", url: `https://${id}/jobs/1` },
  });
}

test("a person set by hand is a verified contact with their link, free and never fetched", () => {
  const asked: string[] = [];
  globalThis.fetch = (async (u: string) => {
    asked.push(String(u));
    throw new Error("no network");
  }) as unknown as typeof fetch;
  thread("contoso.dev");
  expect(
    setPerson("contoso.dev", {
      name: "  Priya   Example ",
      link: "https://www.linkedin.com/in/priya-example",
    }),
  ).toEqual({
    ok: true,
    toast: "Saved Priya Example to Contoso",
  });
  let d = derive(read("contoso.dev"));
  expect(d.status).toBe("person found");
  expect(d.contact).toEqual({ name: "Priya Example", role: "" });
  expect(d.channels).toEqual([
    {
      channel: "linkedin",
      value: "https://www.linkedin.com/in/priya-example",
      url: "https://www.linkedin.com/in/priya-example",
      confidence: "verified",
      source: "you",
    },
  ]);
  // Another, with a plain link, beside the first; a name alone is enough.
  expect(setPerson("contoso.dev", { name: "Sam Sample", link: "https://sam.example/about" }).ok).toBe(true);
  expect(setPerson("contoso.dev", { name: "Lee Placeholder" })).toMatchObject({
    ok: true,
    toast: "Saved Lee Placeholder to Contoso, beside Sam Sample",
  });
  d = derive(read("contoso.dev"));
  expect(d.contacts.map((c) => [c.name, c.channels.map((x) => x.channel)])).toEqual([
    ["Priya Example", ["linkedin"]],
    ["Sam Sample", ["link"]],
    ["Lee Placeholder", []],
  ]);
  expect(asked).toEqual([]);
  expect(entries().filter((e) => e.thread === "contoso.dev")).toEqual([]);
});

test("a person set by hand needs a name, and any link is http(s)", () => {
  thread("contoso.io");
  const no = (body: Record<string, unknown>) => setPerson("contoso.io", body);
  expect(no({ name: " " })).toMatchObject({ ok: false, toast: "Give the person's name" });
  expect(no({ name: "A".repeat(101) })).toMatchObject({ ok: false, status: 400 });
  for (const link of ["javascript:alert(1)", "file:///etc/passwd", "contoso.io/people", "ftp://contoso.io"])
    expect(no({ name: "Priya Example", link })).toMatchObject({
      ok: false,
      toast: "A link starts with https://",
    });
  expect(no({ name: "Priya Example" }).ok).toBe(true);
  expect(no({ name: "priya example" })).toMatchObject({
    ok: false,
    toast: "priya example is already on this thread",
  });
  expect(setPerson("nobody.dev", { name: "X" })).toMatchObject({ ok: false, status: 404 });
});
