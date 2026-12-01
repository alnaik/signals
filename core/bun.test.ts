import { expect, test } from "bun:test";
import { bunNow, bunPath } from "./bun.ts";

const CELLAR = "/opt/homebrew/Cellar/bun/1.0.0/bin/bun";
const LINK = "/opt/homebrew/bin/bun";

test("a spawn runs this bun while it is there, the one on PATH once an upgrade took it", () => {
  const there = () => true;
  const gone = () => false;
  const link = () => LINK;
  expect(bunNow(CELLAR, link, there)).toBe(CELLAR);
  expect(bunNow(CELLAR, link, gone)).toBe(LINK);
  expect(bunNow(CELLAR, () => null, gone)).toBe(CELLAR);
  expect(bunNow()).toBe(process.execPath);
});

test("launchd gets the PATH link over a Cellar folder", () => {
  expect(bunPath(CELLAR, LINK)).toBe(LINK);
  expect(bunPath("/usr/local/bin/bun", LINK)).toBe("/usr/local/bin/bun");
  expect(bunPath(CELLAR, null)).toBe(CELLAR);
});
