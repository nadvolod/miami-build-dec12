import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

const dir = mkdtempSync(path.join(tmpdir(), "cmo-media-"));
process.env.DATA_DIR = dir;
const { renderMedia, timing } = await import("../src/media.ts");

test("rejects unsafe names and empty text", async () => {
  await assert.rejects(renderMedia("../x", "a", ["hi"], "night", false), /Invalid/);
  await assert.rejects(renderMedia("x", "a/b", ["hi"], "night", false), /Invalid/);
  await assert.rejects(renderMedia("x", "a", [" "], "night", false), /lines/);
});

test("Reels always last 15 to 25 seconds", () => {
  for (const lines of [["Hi"], Array(10).fill("a line with quite a few words in it to read")]) {
    const { total, starts } = timing(lines);
    assert.ok(total >= 15 && total <= 25);
    assert.equal(starts[0], 0);
    assert.ok(starts.at(-1)! < total);
  }
});

test("slides are 1080 by 1350 PNG files", async () => {
  const names = await renderMedia("shop", "w1-post", ["One", "<b>Two</b>"], "teal", false);
  assert.deepEqual(names, ["w1-post-1.png", "w1-post-2.png"]);
  const png = readFileSync(path.join(dir, "media", "shop", names[0]));
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1080, 1350]);
});

test("a brand with bad values or missing files still renders", async () => {
  const brand = { background: "white", text: "#111111", accent: "#e11d48", secondary: "red", font: "x'); evil", logo: "/nope.png" };
  assert.equal((await renderMedia("shop", "brand", ["One"], "gold", false, brand)).length, 1);
  assert.equal((await renderMedia("shop", "brand", ["One"], "gold", false, { ...brand, accent: "" })).length, 1);
});
