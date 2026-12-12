import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

const dir = mkdtempSync(path.join(tmpdir(), "connect-"));
process.env.DATA_DIR = dir;
process.env.ENV_FILE = path.join(dir, "env");
writeFileSync(process.env.ENV_FILE, "# mine\nTAVILY_API_KEY=keep\n");
const { connect, connections, saveSettings } = await import("../src/connect.ts");
const file = () => readFileSync(process.env.ENV_FILE!, "utf8");
const calls: string[] = [];
const answer = (status: number, body: object = {}) => {
  globalThis.fetch = async (url) => (calls.push(String(url)), new Response(JSON.stringify(body), { status }));
};

test("a working Stripe key is saved, and other settings stay", async () => {
  answer(200, { data: [] });
  await connect("stripe", { key: "rk_test_abc123" });
  assert.equal(file(), "# mine\nTAVILY_API_KEY=keep\nSTRIPE_RESTRICTED_KEY=rk_test_abc123\n");
  assert.equal(statSync(process.env.ENV_FILE!).mode & 0o777, 0o600);
  assert.equal(connections().stripe, true);
  await saveSettings({ STRIPE_RESTRICTED_KEY: "" });
  assert.equal(file(), "# mine\nTAVILY_API_KEY=keep\n");
  assert.equal(connections().stripe, false);
});

test("a full secret key is never sent or saved", async () => {
  calls.length = 0;
  await assert.rejects(connect("stripe", { key: "sk_live_abc" }), /full secret key/);
  assert.equal(calls.length, 0);
  assert.ok(!file().includes("sk_live"));
});

test("a refused key is not saved", async () => {
  answer(401);
  await assert.rejects(connect("instagram", { key: "x".repeat(30) }), /refused this token/);
  assert.equal(connections().instagram, false);
});

test("Google Analytics needs a property number and a real key file", async () => {
  await assert.rejects(connect("analytics", { property: "G-ABC123", file: "{}" }), /property ID is a number/);
  await assert.rejects(connect("analytics", { property: "123456789", file: "{}" }), /not a service account key/);
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
  answer(200, { access_token: "t", rows: [] });
  await connect("analytics", { property: "123456789", file: JSON.stringify({ type: "service_account", client_email: "a@b.iam.gserviceaccount.com", private_key: privateKey }) });
  assert.equal(connections().analytics, true);
  assert.equal(statSync(path.join(dir, "google-key.json")).mode & 0o777, 0o600);
});
