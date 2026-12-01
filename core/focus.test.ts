import { describe, expect, test } from "bun:test";
import { derive, factInFocus, focusOf, rolesOfFact } from "./derive.ts";
import type { Entry, Kind } from "./log.ts";

let n = 0;
// biome-ignore lint/suspicious/noExplicitAny: test payloads
function e(kind: Kind, data: Record<string, any> = {}, extra: Partial<Entry> = {}): Entry {
  n++;
  return {
    id: `F${String(n).padStart(4, "0")}`,
    ts: `2026-10-${String(1 + Math.floor(n / 24)).padStart(2, "0")}T${String(n % 24).padStart(2, "0")}:00:00Z`,
    actor: "test",
    kind,
    data,
    refs: [],
    ...extra,
  };
}
const A = "https://jobs.example.com/contoso/1";
const B = "https://jobs.example.com/contoso/2";
const C = "https://jobs.example.com/contoso/3";
const posting = (url: string, title: string) =>
  e("signal", { company: "Contoso", kind: "posting", title }, { source: { type: "page", url } });
const dec = (action: string, data = {}) => e("decision", { action, ...data });
const fact = (text: string, url: string, group = "hiring") =>
  e("fact", { text, group }, { source: { type: "page", url, quote: text }, actor: "gather" });
const research = () =>
  e("research", {
    problem: { text: "p", facts: [1] },
    person: { text: "", facts: [] },
    proof: { text: "x", facts: [1] },
  });
const roles = () => [posting(A, "Data Engineer"), posting(B, "Frontend Engineer"), posting(C, "Designer")];

describe("focus roles", () => {
  test("every role starts out of focus, which aims at all of them; one can be turned on and off again", () => {
    const log = roles();
    expect(derive(log).roles.map((r) => r.focus)).toEqual([false, false, false]);
    expect(focusOf(derive(log).roles)).toHaveLength(3);
    log.push(dec("focus", { url: B, on: true }), dec("focus", { url: C, on: true }));
    expect(derive(log).roles.map((r) => r.focus)).toEqual([false, true, true]);
    expect(focusOf(derive(log).roles).map((r) => r.title)).toEqual(["Frontend Engineer", "Designer"]);
    log.push(dec("focus", { url: B, on: false }));
    expect(focusOf(derive(log).roles).map((r) => r.title)).toEqual(["Designer"]);
  });

  test("a role that arrives later comes in out of focus", () => {
    const log = [
      posting(A, "Data Engineer"),
      dec("focus", { url: A, on: true }),
      posting(B, "Frontend Engineer"),
    ];
    expect(focusOf(derive(log).roles).map((r) => r.title)).toEqual(["Data Engineer"]);
  });

  test("an older log's Only this still turns every other role off", () => {
    const log = [...roles(), dec("focus", { url: C, only: true })];
    expect(focusOf(derive(log).roles).map((r) => r.title)).toEqual(["Designer"]);
  });

  test("a dismissed role is never aimed at; none in focus falls back to every role not dismissed", () => {
    const log = [...roles(), dec("focus", { url: A, only: true }), dec("drop", { url: A })];
    expect(focusOf(derive(log).roles).map((r) => r.title)).toEqual(["Frontend Engineer", "Designer"]);
  });

  test("open keeps only roles still listed or applied to", () => {
    const log = [...roles(), dec("applied", { url: A })];
    const d = derive(log);
    d.roles.find((r) => r.url === C)!.status = "gone"; // taken down from the board
    expect(focusOf(d.roles, true).map((r) => r.title)).toEqual(["Data Engineer", "Frontend Engineer"]);
  });

  test("focus changed: only when a role's focus moved after the brief, in either order", () => {
    const before = [
      ...roles(),
      dec("focus", { url: B, on: true }),
      fact("Posting: Data Engineer", A),
      research(),
    ];
    expect(derive(before).research?.focusChanged).toBe(false);
    const after = [
      ...roles(),
      fact("Posting: Data Engineer", A),
      research(),
      dec("focus", { url: B, on: true }),
    ];
    expect(derive(after).research?.focusChanged).toBe(true);
    // Turned back as it was: nothing changed.
    after.push(dec("focus", { url: B, on: false }));
    expect(derive(after).research?.focusChanged).toBe(false);
    // A role arriving after the brief isn't a focus change.
    after.push(posting("https://jobs.example.com/contoso/4", "Analyst"));
    expect(derive(after).research?.focusChanged).toBe(false);
  });

  test("a fact is tied to its role by the posting's link or by the title it leads with", () => {
    const log = [
      ...roles(),
      fact("Posting: Data Engineer", A),
      fact("The posting says who the Frontend Engineer works for", B),
      fact("Designer: on the board 12 days (first seen 2026-10-01)", "https://jobs.example.com/contoso"),
      fact("@someone shared the Frontend Engineer posting", "https://news.example.com/item/9"),
      fact("Open issue, 40 reactions: Faster exports", "https://github.com/contoso/app/issues/7", "product"),
      fact("Applies by email: jobs@contoso.example", "https://contoso.example/careers"),
    ];
    const d = derive(log);
    expect(d.facts.map((f) => rolesOfFact(f, d.roles).map((r) => r.title))).toEqual([
      ["Data Engineer"],
      ["Frontend Engineer"],
      ["Designer"],
      ["Frontend Engineer"],
      [],
      [],
    ]);
  });

  test("facts about roles out of focus are left out; company-wide facts stay", () => {
    const log = [
      ...roles(),
      fact("Posting: Data Engineer", A),
      fact("Posting: Frontend Engineer", B),
      fact("Open issue: Faster exports", "https://github.com/contoso/app/issues/7", "product"),
      dec("focus", { url: A, only: true }),
    ];
    const d = derive(log);
    const focused = focusOf(d.roles);
    expect(d.facts.filter((f) => factInFocus(f, d.roles, focused)).map((f) => f.text)).toEqual([
      "Posting: Data Engineer",
      "Open issue: Faster exports",
    ]);
  });
});
