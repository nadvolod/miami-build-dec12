import assert from "node:assert/strict";
import test from "node:test";
import { ACTIONS, actionByName, isReel } from "../src/actions.ts";

test("every week has the four styles to compare, and older weeks still open", () => {
  const names = ACTIONS.map((a) => a.name);
  for (const n of ["Funny Reel", "Value Reel", "Trending Topic Reel", "Crazy Viral Content"]) assert.ok(names.includes(n));
  assert.ok(!names.includes("Instagram Reel"));
  assert.equal(actionByName("Instagram Reel").unit, "views");
  for (const a of ACTIONS) assert.match(a.key, /^[a-z0-9]+$/); // Muse's reports are matched on this
});

test("the wild one can be a Reel or a carousel", () => {
  assert.equal(isReel("Crazy Viral Content", { format: "reel" }), true);
  assert.equal(isReel("Crazy Viral Content", { format: "carousel" }), false);
  assert.equal(isReel("Funny Reel", {}), true);
  assert.equal(isReel("Instagram Reel", {}), true);
  assert.equal(isReel("Instagram Post", {}), false);
});
