import assert from "node:assert/strict";
import test from "node:test";
import { blogPage, describe, fence, parseNumbers, parseReports, type QueueItem } from "../src/github.ts";

const report = (o: Record<string, string> = {}) => {
  const r = { post: "my-shop-w1-reel", platform: "instagram", status: "published", url: "https://www.instagram.com/reel/abc/", ...o };
  return Object.entries(r).map(([k, v]) => `${k}: ${v}`).join("\n");
};
const by = (body: string, login = "Owner", minute = 0) => ({ body, user: { login }, created_at: `2026-12-12T18:${String(minute).padStart(2, "0")}:00Z` });
const item = (id: string, caption = "Hello"): QueueItem => ({
  id, title: "T", platforms: ["instagram", "facebook"], type: "reel", caption, altText: "Alt", mediaUrls: ["https://x.github.io/r/a.mp4"], aiLabel: false,
});

test("reads a report in the fixed format, plain or fenced", () => {
  const want = [{ id: "w1-reel", platform: "instagram", status: "published", url: "https://www.instagram.com/reel/abc/" }];
  assert.deepEqual(parseReports([by(report())], "owner"), want);
  assert.deepEqual(parseReports([by("```\r\n" + report().replaceAll("\n", "\r\n") + "\r\n```")], "owner"), want);
});

test("ignores other authors, extra text, missing lines and bad values", () => {
  const bad = [
    by(report(), "stranger"),
    { ...by(report()), user: null },
    by(`Done!\n${report()}`),
    by(report().split("\n").slice(0, 3).join("\n")),
    by(report({ platform: "tiktok" })),
    by(report({ status: "scheduled" })),
  ];
  assert.deepEqual(parseReports(bad, "owner"), []);
});

test("ignores links that are not on the platform reported", () => {
  for (const url of [
    "https://evil.com/reel/abc", "http://www.instagram.com/reel/abc", "https://instagram.com.evil.com/reel/a",
    "https://instagram.com@evil.com/reel/a", "https://www.facebook.com/reel/1", "https://www.instagram.com/", "javascript:alert(1)",
  ]) assert.deepEqual(parseReports([by(report({ url }))], "owner"), [], url);
});

test("the latest report for each post and platform wins, whatever the order", () => {
  const got = parseReports(
    [by(report(), "owner", 9), by(report({ status: "failed", url: "none" }), "owner", 1), by(report({ platform: "facebook", status: "failed", url: "none" }), "owner", 2)],
    "owner",
  );
  assert.equal(got.length, 2);
  assert.equal(got.find((r) => r.platform === "instagram")?.status, "published");
  assert.deepEqual(got.find((r) => r.platform === "facebook"), { id: "w1-reel", platform: "facebook", status: "failed", url: "" });
});

test("a caption cannot break out of its fence", () => {
  const caption = "Nice\n```\n@someone look\n````\nend";
  const lines = fence(caption).split("\n");
  assert.equal(lines[0], "`````text");
  assert.equal(lines.at(-1), "`````");
  assert.ok(!lines.slice(1, -1).some((l) => /^`{5,}/.test(l)));
  assert.ok(describe(1, [item("a-w1-reel", caption)]).includes(fence(caption)));
});

test("the description mentions nobody outside fences", () => {
  const body = describe(1, [item("a-w1-reel", "@one")]);
  assert.ok(!body.replace(/(`{3,})text\n[\s\S]*?\n *\1/g, "").includes("@"));
  assert.ok(body.endsWith("🤖 Generated with [Claude Code](https://claude.com/claude-code)"));
});

test("blog text cannot run Liquid, add HTML or break the front matter", () => {
  const page = blogPage('Say "hi"\n---\nlayout: x', "Hi {{ site.x }} {% include a %} <script>x</script> [go](https://a.com)");
  assert.equal(page.split("\n")[1], 'title: "Say \\"hi\\" --- layout: x"');
  assert.equal(page.split("\n")[2], "---");
  assert.doesNotMatch(page, /\{\{|\{%|<script|<\/script/);
  assert.ok(page.includes("[go](https://a.com)"));
});

test("reads a finished follow or comment list from the owner only", () => {
  const body = "post: my-shop-w2-follow\nplatform: instagram\nstatus: done\ncount: 8";
  assert.deepEqual(parseReports([by(body)], "owner"), [{ id: "w2-follow", platform: "instagram", status: "done", url: "", count: 8 }]);
  for (const c of [by(body, "stranger"), by(body.replace("w2-follow", "w2-reel")), by(body.replace("8", "lots"))]) assert.deepEqual(parseReports([c], "owner"), []);
});

test("a comment in a task list cannot break out of its fence", () => {
  const comment = "Hi\n```\n@someone";
  const body = describe(1, [], [{ id: "a-w1-comment", title: "T", platforms: ["instagram"], type: "comment", targets: [{ url: "https://www.instagram.com/p/a/", comment }] }]);
  assert.ok(body.includes(fence(comment)));
});

test("the pull request tells Muse to report and then close without merging", () => {
  const body = describe(1, [item("a-w1-reel")]);
  assert.match(body, /## What to do/);
  assert.match(body, /Close it, do not merge it/);
  assert.ok(body.includes("post: <id>") && !body.includes("count: <"));
});

test("reads the newest account numbers from the owner only", () => {
  const text = (n: number) => `account: instagram\nfollowers: ${n}\nviews my-shop-w2-reel: 305\nviews my-shop-w2-post: 257`;
  assert.deepEqual(parseNumbers([by(text(120), "owner", 9), by(text(100), "owner", 1), by(text(999), "stranger", 10)], "owner"), {
    at: "2026-12-12T18:09:00Z", followers: 120, views: { "w2-reel": 305, "w2-post": 257 },
  });
  for (const bad of ["account: instagram\nfollowers: 1.2K", "account: instagram\nfollowers: 12\nGreat week!"]) assert.equal(parseNumbers([by(bad)], "owner"), undefined);
});
