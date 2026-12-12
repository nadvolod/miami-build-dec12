import assert from "node:assert/strict";
import test from "node:test";
import { addFollowers, mergeFollowers, mrrAt, saveGrowth } from "../src/metrics.ts";
import { emptyCampaign } from "../src/store.ts";

const at = (d: string) => Date.parse(d) / 1000;
const sub = (o: object = {}, interval = "month", unit_amount = 1499) => ({
  currency: "usd", status: "active", start_date: at("2026-11-01"), trial_end: null, ended_at: null,
  items: { data: [{ quantity: 1, price: { unit_amount, recurring: { interval, interval_count: 1 } } }] }, ...o,
});
const now = Date.parse("2026-12-12");

test("MRR counts paying subscriptions, with yearly plans spread over 12 months", () => {
  assert.equal(mrrAt([sub(), sub({}, "year", 11988)], now), 24.98);
});
test("MRR leaves out trials, ended subscriptions and unpaid ones", () => {
  assert.equal(mrrAt([sub({ status: "trialing", trial_end: at("2026-12-30") }), sub({ status: "canceled", ended_at: at("2026-12-01") }), sub({ status: "unpaid" })], now), 0);
});
test("MRR in the past includes a subscription that ended later", () => {
  assert.equal(mrrAt([sub({ status: "canceled", ended_at: at("2026-12-01") })], Date.parse("2026-11-20")), 14.99);
});

test("Muse's follower counts build one point a week", () => {
  const c = emptyCampaign();
  c.Business.push({ weekEnding: "2026-12-12", metric: "followers", value: "", note: "not connected" }, { weekEnding: "2026-12-12", metric: "visits", value: 5 });
  for (const [at, n] of [["2026-12-12T15:00:00Z", 100], ["2026-12-14T15:00:00Z", 104], ["2026-12-21T15:00:00Z", 110]] as const) addFollowers(c, at, n);
  assert.deepEqual(c.Business.filter((b) => b.metric === "followers").map((b) => [b.weekEnding, b.value]), [["2026-12-14", 104], ["2026-12-21", 110]]);
  assert.equal(c.Business.length, 3);
});

test("a reviewed week keeps its own growth, and missing numbers stay empty", () => {
  const c = emptyCampaign();
  const visits = (...v: number[]) => (c.Business = v.map((value, i) => ({ weekEnding: `2026-12-0${i + 1}`, metric: "visits", value, note: "" })));
  visits(100, 80);
  saveGrowth(c, 1);
  visits(100, 80, 120);
  saveGrowth(c, 2);
  saveGrowth(c, 2);
  assert.deepEqual(c.Growth.filter((g) => g.metric === "visits").map((g) => [g.week, g.previous, g.value]), [[1, 100, 80], [2, 80, 120]]);
  assert.equal(c.Growth.find((g) => g.metric === "mrr")!.value, "");
});

test("counts from the Sheet never replace a newer one", () => {
  const c = emptyCampaign();
  addFollowers(c, "2026-12-12", 9, "You");
  mergeFollowers(c, [{ at: "2026-12-10", value: 7 }, { at: "2026-12-19", value: 14 }]);
  assert.deepEqual(c.Business.map((b) => [b.weekEnding, b.value, b.source]), [["2026-12-12", 9, "You"], ["2026-12-19", 14, "Meta Muse"]]);
});
