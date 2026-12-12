import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";

test("keys, account IDs and campaign data can never be committed", () => {
  const mine = [".env.local", ".env.local.tmp", "data/accounts/shop.com.json", "data/accounts/shop.com.json.tmp", "data/shop.xlsx"];
  assert.equal(execFileSync("git", ["check-ignore", ...mine], { encoding: "utf8" }).trim().split("\n").length, mine.length);
  assert.equal(execFileSync("git", ["ls-files", "data", ".env*"], { encoding: "utf8" }).trim(), "");
});
