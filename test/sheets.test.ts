import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "sheets-"));
const store = await import("../src/store.ts");
const { connectSheet, sheetId, sheetState } = await import("../src/sheets.ts");
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
const key = JSON.stringify({ type: "service_account", client_email: "a@b.iam.gserviceaccount.com", private_key: privateKey });
const link = "https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit#gid=0";

test("only a Google Sheet link is accepted", () => {
  assert.equal(sheetId(link), "1AbCdEfGhIjKlMnOpQrStUvWxYz");
  assert.equal(sheetId("https://evil.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz"), undefined);
});

test("a campaign is written to its own tabs as plain text", async () => {
  await store.create("shop", { name: "=HYPERLINK(1)" });
  const sent: { url: string; body: any }[] = [];
  globalThis.fetch = async (url, init) => {
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    sent.push({ url: String(url), body });
    const reply = String(url).includes("oauth2") ? { access_token: "t" }
      : String(url).includes("fields=") ? { sheets: [{ properties: { title: "My own tab" } }] }
      : { replies: (body.requests ?? []).map(() => ({ addSheet: { properties: { sheetId: 1 } } })) };
    return new Response(JSON.stringify(reply));
  };
  await connectSheet("shop", link, key);
  const write = sent.find((s) => s.url.endsWith("values:batchUpdate"))!;
  assert.equal(write.body.valueInputOption, "RAW");
  assert.deepEqual(write.body.data[0].values, [["key", "value"], ["name", "=HYPERLINK(1)"]]);
  assert.ok(!JSON.stringify(sent.filter((s) => s.body).map((s) => s.body)).includes("My own tab"));
  assert.match(sheetState("shop", await store.load("shop")).url, /1AbCdEfGhIjKlMnOpQrStUvWxYz/);
});

test("a sheet that is not shared is not saved", async () => {
  await store.create("two", { name: "Two" });
  globalThis.fetch = async (url) => (String(url).includes("oauth2") ? new Response('{"access_token":"t"}') : new Response("{}", { status: 403 }));
  await assert.rejects(connectSheet("two", link, key), /shared with a@b\.iam\.gserviceaccount\.com as an Editor/);
  assert.equal(sheetState("two", await store.load("two")).url, "");
});
