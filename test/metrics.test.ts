import assert from "node:assert/strict";
import test from "node:test";
import { mrrAt } from "../src/metrics.ts";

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
