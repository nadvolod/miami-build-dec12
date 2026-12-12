import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

const dir = mkdtempSync(path.join(tmpdir(), "sheets-"));
process.env.DATA_DIR = dir;
process.env.PATH = `${dir}:${process.env.PATH}`;
process.env.ANTHROPIC_API_KEY = "must-not-reach-claude";
const store = await import("../src/store.ts");
const { connectSheet, sheetId, sheetState, tabsOf } = await import("../src/sheets.ts");
const link = "https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit#gid=0";
/** Stand in for the claude command, printing these messages. */
const claude = (...lines: object[]) => {
  writeFileSync(path.join(dir, "claude"), `#!/bin/sh\ncat > "${dir}/prompt"\nenv > "${dir}/env"\ncat <<'X'\n${lines.map((l) => JSON.stringify(l)).join("\n")}\nX\n`);
  chmodSync(path.join(dir, "claude"), 0o755);
};
const call = (id: string, range: string, is_error = false) => [
  { type: "assistant", message: { content: [{ type: "tool_use", id, name: "mcp__claude_ai_Google_Sheets__update_values", input: { range } }] } },
  { type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, is_error, content: "x" }] } },
];
const all = ["Plan", "Growth", "Strategy", "Learnings"];

test("only a Google Sheet link is accepted", () => {
  assert.equal(sheetId(link), "1AbCdEfGhIjKlMnOpQrStUvWxYz");
  assert.equal(sheetId("https://evil.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz"), undefined);
});

test("text that looks like a formula stays text", () => {
  const c = store.emptyCampaign();
  c.Learnings.push({ week: 1, type: "keep", insight: "=HYPERLINK(1)", action: "More\nof it" });
  assert.deepEqual(tabsOf(c).Learnings[1], [1, "keep", "'=HYPERLINK(1)", "More of it"]);
});

test("a Sheet is saved only when every tab was written", async () => {
  await store.create("shop", { name: "Shop" });
  const url = async () => sheetState("shop", await store.load("shop")).url;
  claude({ type: "result", result: "done" });
  await assert.rejects(connectSheet("shop", link), /no Google Sheets connector/);
  claude(...all.flatMap((t, i) => call(`${i}`, `'${t}'!A1`, t === "Growth")), { type: "result", result: "done" });
  await assert.rejects(connectSheet("shop", link), /could not write/);
  assert.equal(await url(), "");
  claude(...all.flatMap((t, i) => call(`${i}`, `'${t}'!A1`)));
  await connectSheet("shop", link);
  assert.match(await url(), /1AbCdEfGhIjKlMnOpQrStUvWxYz/);
  const { readFileSync } = await import("node:fs");
  assert.ok(!readFileSync(path.join(dir, "env"), "utf8").includes("must-not-reach-claude"));
});

test("reads only rows with a date and a count from the follower Sheet", async () => {
  const { parseFollowers } = await import("../src/sheets.ts");
  const text = "### Sheet Name: Sheet1\n```\nDate,Followers\n2026-12-05,8\n2026-11-28,7,\nlast week,900\n2026-12-05,about 12\n2999-01-01,5\n```";
  assert.deepEqual(parseFollowers(text), [{ at: "2026-11-28", value: 7 }, { at: "2026-12-05", value: 8 }]);
});
