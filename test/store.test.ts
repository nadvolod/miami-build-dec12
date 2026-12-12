import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "cmo-"));
const s = await import("../src/store.ts");

test("workbook survives parallel writes, and a blank result stays blank", async () => {
  await s.create("shop", { name: "Shop" });
  await Promise.all(Array.from({ length: 8 }, (_, i) => s.update("shop", (c) => void c.Log.push({ time: "t", message: `m${i}` }))));
  await s.update("shop", (c) => void c.Actions.push({ id: "a", week: 1, result: "" }, { id: "b", week: 1, result: 0 }));
  const c = await s.load("shop");
  assert.equal(c.Log.length, 8);
  assert.equal(c.Actions[0].result, "");
  assert.equal(c.Actions[1].result, 0);
  await assert.rejects(s.create("shop", {}), /already exists/);
});

test("names cannot escape the data folder", () => assert.throws(() => s.fileFor("../x")));

function atPlanGate(mode: string, status = "prepared") {
  const c = s.emptyCampaign();
  s.setBrief(c, "mode", mode);
  c.Facts.push({ fact: "f" });
  c.Strategy.push({ version: 1 });
  s.approve(c, s.nextStep(c), "Owner");
  c.Actions.push({ id: "w1-reel", week: 1, status });
  return c;
}

test("steps follow the workbook through a week and into the next", () => {
  const c = s.emptyCampaign();
  const at = (step: string, kind: string) => assert.deepEqual([s.nextStep(c).step, s.nextStep(c).kind], [step, kind]);
  at("research", "work"); c.Facts.push({ fact: "f" });
  at("branding", "work"); c.Style.push({ key: "source", value: "website" });
  at("strategy", "work"); c.Strategy.push({ version: 1 });
  at("strategy", "gate"); s.approve(c, s.nextStep(c), "Owner");
  at("plan", "work"); c.Actions.push({ id: "w1-reel", week: 1, status: "planned" });
  at("plan", "work"); c.Actions[0].status = "prepared";
  at("plan", "gate"); s.approve(c, s.nextStep(c), "Owner");
  at("do", "work"); c.Actions[0].status = "done";
  at("do", "gate"); s.approve(c, s.nextStep(c), "Owner");
  at("review", "work"); c.Learnings.push({ week: 1 });
  at("plan", "work");
  assert.equal(s.nextStep(c).week, 2);
  assert.throws(() => s.approve(c, s.nextStep(c), "Owner"), /Nothing is waiting/);
});

test("Autopilot waits when it is off, when a fact check failed, and until the week is over", () => {
  const c = atPlanGate("live");
  assert.equal(s.autopilotMayPass(c, s.nextStep(c)), false);
  s.setBrief(c, "autopilot", "on");
  assert.equal(s.autopilotMayPass(c, s.nextStep(c)), true);
  c.Actions[0].status = "flagged";
  assert.equal(s.autopilotMayPass(c, s.nextStep(c)), false);
  s.approve(c, s.nextStep(c), "Owner");
  c.Actions[0].status = "done";
  assert.equal(s.autopilotMayPass(c, s.nextStep(c)), false);
  assert.equal(s.autopilotMayPass(c, s.nextStep(c), Date.now() + 8 * 864e5), true);
});

test("a demo stops after two weeks", () => {
  const c = atPlanGate("demo");
  c.Learnings.push({ week: 2 });
  assert.equal(s.nextStep(c).kind, "end");
});
