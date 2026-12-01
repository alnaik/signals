import { afterAll, expect, test } from "bun:test";
import { append } from "../core/log.ts";
import { tempData } from "../core/testing.ts";
import { prompt } from "./run.ts";

const data = tempData();
afterAll(data.cleanup);

test("Work's prompt names only the roles in focus and leaves out their facts; company-wide facts stay", () => {
  const id = "contoso.example";
  const A = "https://jobs.example.com/contoso/1";
  const B = "https://jobs.example.com/contoso/2";
  for (const [url, title] of [
    [A, "Data Engineer"],
    [B, "Frontend Engineer"],
  ])
    append(id, {
      actor: "ats",
      kind: "signal",
      data: { company: "Contoso", kind: "posting", title },
      source: { type: "page", url },
    });
  const fact = (text: string, url: string, group = "hiring") =>
    append(id, {
      actor: "gather",
      kind: "fact",
      data: { text, group },
      source: { type: "page", url, quote: text },
    });
  fact("Posting: Data Engineer", A);
  fact("Posting: Frontend Engineer", B);
  fact("Open issue: Faster exports", "https://github.com/contoso/app/issues/7", "product");
  append(id, { actor: "board", kind: "decision", data: { action: "focus", url: A, only: true } });
  const p = prompt(id);
  expect(p).toContain("Roles: Data Engineer.");
  expect(p).toContain("Posting: Data Engineer");
  expect(p).toContain("Open issue: Faster exports");
  expect(p).not.toContain("Frontend Engineer");
});
