import assert from "node:assert/strict";
import test from "node:test";
import { parseTotals, readTotals } from "../src/totals.ts";

test("reads the totals, and says nothing when they are missing", () => {
  const log = "job\tstep\t2026-12-12T14:45:49Z info | New users | 1,206 in the last 7 days (0 the week before)\njob\tstep\t2026-12-12T14:45:49Z info | MRR | $1,014.99 from 70 paying subscribers";
  assert.deepEqual(parseTotals(log), { signups: [0, 1206], mrr: 1014.99 });
  assert.equal(parseTotals("unknown | New users | Unavailable\nunknown | MRR | Unavailable"), undefined);
});

test("refuses anything that is not a repository and a workflow file", async () => {
  await assert.rejects(readTotals({ repo: "a/b/../c", workflow: "x.yml" }), /owner\/name/);
  await assert.rejects(readTotals({ repo: "a/b", workflow: "x.yml/../y" }), /file name/);
});
