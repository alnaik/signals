import { expect, test } from "bun:test";
import type { Detail } from "../core/derive.ts";
import { nextStep } from "./board.tsx";

test("the footer's first button is the proof's next step; none while researching or once sent", () => {
  const research = {} as Detail["research"];
  const at = (status: Detail["status"], stage: Detail["stage"], r: Detail["research"] = research) =>
    nextStep({ status, stage, research: r });
  expect(at(null, null, null)).toBe("work");
  expect(at("person found", "brief")).toBe("narrow");
  expect(at(null, "narrowed")).toBe("folder");
  expect(at(null, "folder")).toBe("draft");
  expect(at("person found", "drafted")).toBe("sent");
  expect(at("researching", "brief")).toBeNull();
  expect(at("sent", "drafted")).toBeNull();
  expect(at("replied", "drafted")).toBeNull();
  expect(at("closed", "brief")).toBeNull();
});

test("after focus changed since the brief, Work leads again", () => {
  const r = { focusChanged: true } as Detail["research"];
  expect(nextStep({ status: null, stage: "narrowed", research: r })).toBe("work");
});
