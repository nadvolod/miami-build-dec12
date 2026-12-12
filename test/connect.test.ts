import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

const dir = mkdtempSync(path.join(tmpdir(), "connect-"));
process.env.DATA_DIR = dir;
process.env.GITHUB_REPO = "o/r";
const { accounts, connect, connections, signupEventIn, siteId } = await import("../src/connect.ts");
const site = "https://www.shop.com/", other = "https://cafe.com/";
const calls: string[] = [];
const answer = (status: number, body: object = {}) => {
  globalThis.fetch = async (url) => (calls.push(String(url)), new Response(JSON.stringify(body), { status }));
};

test("a connection belongs to one website, and every campaign for it shares it", async () => {
  answer(200, { data: [] });
  await connect(site, "stripe", { key: "rk_test_abc123" });
  assert.equal(connections("https://shop.com").stripe, true);
  assert.equal(connections(other).stripe, false);
  assert.ok(!JSON.stringify(connections(site)).includes("rk_test"));
  assert.equal(statSync(path.join(dir, "accounts", "shop.com.json")).mode & 0o777, 0o600);
});

test("businesses that share a host stay apart", () => {
  const ids = ["https://facebook.com/one", "https://facebook.com/two", "https://facebook.com/p.php?id=1", "https://facebook.com/p.php?id=2", "https://facebook.com/a/b", "https://facebook.com/a-b"].map(siteId);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.ok(!id.includes("/"));
});

test("publishing is off until it is turned on for that business", async () => {
  assert.equal(connections(site).publishing, false);
  await connect(site, "publishing", {});
  assert.equal(connections(site).publishing, true);
  assert.equal(connections(site).stripe, true);
  assert.equal(connections(other).publishing, false);
});

test("a full secret key is never sent or saved", async () => {
  calls.length = 0;
  await assert.rejects(connect(other, "stripe", { key: "sk_live_abc" }), /full secret key/);
  assert.equal(calls.length, 0);
  assert.deepEqual(accounts(other), {});
});

test("a refused key is not saved", async () => {
  answer(401);
  await assert.rejects(connect(other, "stripe", { key: "rk_test_bad" }), /refused this key/);
  assert.equal(connections(other).stripe, false);
});

test("Google Analytics needs a property number and a real key, as a file or as base64 text", async () => {
  await assert.rejects(connect(other, "analytics", { property: "G-ABC123", file: "{}" }), /property ID is a number/);
  await assert.rejects(connect(other, "analytics", { property: "123456789", file: "{}" }), /not a service account key/);
  await assert.rejects(connect(other, "analytics", { property: "123456789" }), /Choose your Google key file/);
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
  const file = JSON.stringify({ type: "service_account", client_email: "a@b.iam.gserviceaccount.com", private_key: privateKey });
  answer(200, { access_token: "t", rows: [{ dimensionValues: [{ value: "signup_completed" }], metricValues: [{ value: "3" }] }] });
  for (const f of [file, Buffer.from(file).toString("base64")]) {
    await connect(other, "analytics", { property: "123456789", file: f });
    assert.equal(connections(other).analytics, true);
    assert.equal(accounts(other).signupEvent, "signup_completed");
  }
});

test("only a finished signup counts as one", () => {
  assert.equal(signupEventIn(["page_view", "signup_started", "signup_completed"]), "signup_completed");
  assert.equal(signupEventIn(["signup_started"]), "");
});
