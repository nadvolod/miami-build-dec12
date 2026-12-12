import assert from "node:assert/strict";
import test from "node:test";
import { align, narrate } from "../src/voice.ts";
import { spokenTiming } from "../src/media.ts";

const say = (text: string) => text.split(" ").map((word, i) => ({ word, start: i * 0.3, end: i * 0.3 + 0.25 }));

test("each line starts when its first word is spoken", () => {
  assert.deepEqual(align(["You split the bill.", "Again, evenly.", "It's Note My Life."], say("You split the bill again evenly its Note My Life"))?.map((s) => Math.round(s * 10) / 10), [0, 1.2, 1.8]);
});

test("a take that says something else, or drops a line, is refused", () => {
  assert.equal(align(["You split the bill.", "Note My Life."], say("You split the bill")), undefined);
  assert.equal(align(["You split the bill.", "Note My Life."], say("You split the bill NoteMyLife")), undefined);
  assert.equal(align(["You split the bill."], say("You split the bill and then a lot more was said")), undefined);
  assert.equal(align(["Hello there."], []), undefined);
});

test("the Reel ends after the last word, and the bold one on a beat", () => {
  assert.equal(spokenTiming({ starts: [0, 2], end: 10 }, false).total, 11.2);
  const beats = spokenTiming({ starts: [0, 2], end: 10 }, true).total / (11 / 24);
  assert.ok(Math.abs(beats - Math.round(beats)) < 1e-9 && beats * (11 / 24) >= 11.2);
});

test("without a key there is no narrator", async () => {
  delete process.env.OPENAI_API_KEY;
  assert.equal(await narrate(["Hi"], "Shop"), undefined);
});
