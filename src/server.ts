import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createReadStream, existsSync, readFileSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { parseEnv } from "node:util";
import { changeAction, changeStep, log, readStyle, redraw, run } from "./agent.ts";
import { readPull } from "./github.ts";
import { connectSheet, readFollowers, sheetState, syncSheet } from "./sheets.ts";
import { COLOURS, isFont, isHex, setStyle, styleOf } from "./style.ts";
import { accounts, connect, connections, siteId } from "./connect.ts";
import { addFollowers, mergeFollowers, pullBusiness } from "./metrics.ts";
import { approve, autopilotMayPass, brief, create, currentWeek, DATA_DIR, fileFor, isDemo, list, load, nextStep, setBrief, slugify, update, type Row } from "./store.ts";

// This file wins over the shell, which node --env-file does not do: a stale key there would break every run.
if (existsSync(".env.local")) Object.assign(process.env, parseEnv(readFileSync(".env.local", "utf8")));

const PORT = Number(process.env.PORT ?? 4321);
const jobs = new Map<string, { busy: boolean; error: string }>();

const json = (res: ServerResponse, data: unknown, status = 200) =>
  void res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(data));

async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  let s = "";
  for await (const chunk of req) if ((s += chunk).length > 100_000) throw new Error("Request is too large");
  return s ? JSON.parse(s) : {};
}

const busy = (slug: string) => Boolean(jobs.get(slug)?.busy);
const free = (slug: string) => {
  if (busy(slug)) throw new Error("The team is still working. Try again in a moment.");
};
function start(slug: string, work: () => Promise<void>) {
  free(slug);
  const job = { busy: true, error: "" };
  jobs.set(slug, job);
  work()
    .catch((e) => {
      console.error(e);
      job.error = e instanceof Error ? e.message : String(e);
    })
    .finally(() => {
      job.busy = false;
      void syncSheet(slug);
    });
}

async function api(req: IncomingMessage, res: ServerResponse, [slug, action]: string[]) {
  if (req.method === "GET") {
    if (!slug) {
      const campaigns = await Promise.all((await list()).map(async (s) => ({ slug: s, name: brief(await load(s)).name })));
      return json(res, { campaigns, demo: campaigns.find((c) => c.slug === process.env.DEMO_CAMPAIGN) });
    }
    const c = await load(slug);
    return json(res, { sheets: c, next: nextStep(c), week: currentWeek(c), job: jobs.get(slug) ?? { busy: false, error: "" }, connections: connections(brief(c).website), sheet: sheetState(slug, c) });
  }
  if (req.method !== "POST") return json(res, { error: "Not allowed" }, 405);
  // A JSON body forces a CORS preflight, so other websites cannot post here.
  if (!req.headers["content-type"]?.startsWith("application/json")) return json(res, { error: "Send JSON" }, 415);
  const b = await body(req);
  const text = (k: string) => String(b[k] ?? "").trim();

  if (!slug) {
    const id = slugify(text("name"));
    if (!id) throw new Error("Enter a business name");
    const site = new URL(/^https?:\/\//i.test(text("website")) ? text("website") : `https://${text("website")}`);
    if (!site.hostname.includes(".")) throw new Error("Enter a website address");
    let free = id;
    for (let n = 2, used = await list(); used.includes(free); n++) free = `${id}-${n}`;
    await create(free, {
      name: text("name"), website: site.toString(), location: text("location"), goal: text("goal"),
      autopilot: b.autopilot === true ? "on" : "off", mode: b.demo === true ? "demo" : "live",
    });
    if (b.demo !== true) await keepFollowers(free, site.toString());
    if (text("style")) await update(free, (c) => setStyle(c, { notes: text("style").slice(0, 5000) }));
    start(free, () => run(free));
    return json(res, { slug: free });
  }

  switch (action) {
    case "run": start(slug, () => run(slug)); break;
    case "approve":
      free(slug);
      await update(slug, (c) => approve(c, nextStep(c), "Owner"));
      start(slug, () => run(slug));
      break;
    case "change":
      if (!text("text")) throw new Error("Say what to change");
      start(slug, () => changeStep(slug, text("text")));
      break;
    case "revise":
      if (!text("text")) throw new Error("Say what to change");
      start(slug, () => changeAction(slug, text("id"), text("text")));
      break;
    case "done": {
      const c = await update(slug, (x) => {
        const a = x.Actions.find((r) => r.id === text("id") && r.status === "yours");
        if (!a) throw new Error("That action is not waiting for you");
        a.status = "done";
      });
      await log(slug, nextStep(c), "You", `Finished: ${c.Actions.find((a) => a.id === text("id"))!.action}`);
      break;
    }
    case "connections": {
      const { website } = brief(await load(slug));
      await connect(website, text("source"), { key: text("key"), property: text("property"), file: text("file") });
      await refresh(website);
      if (text("source") === "followers") await refreshFollowers();
      return json(res, { ok: true, connections: connections(website) });
    }
    case "sheet":
      free(slug);
      await connectSheet(slug, text("url"));
      break;
    case "redraw": start(slug, () => redraw(slug)); break;
    case "style": {
      free(slug);
      const at = nextStep(await load(slug));
      if (!Object.keys(b).length) {
        start(slug, async () => {
          await readStyle(slug, at);
          await redraw(slug);
        });
        break;
      }
      for (const k of COLOURS) if (!isHex(text(k))) throw new Error(`Enter the ${k} colour like #1a2b3c`);
      if (text("font") && !isFont(text("font"))) throw new Error("Enter a font name, such as Open Sans");
      const look = Object.fromEntries([...COLOURS, "font"].map((k) => [k, text(k)]));
      await update(slug, (c) => setStyle(c, { ...look, ...(COLOURS.some((k) => styleOf(c)[k] !== look[k]) ? { look: "" } : {}), voice: text("voice").slice(0, 1000), notes: text("notes").slice(0, 5000), source: styleOf(c).source?.startsWith("website") ? "website and owner" : "owner" }));
      start(slug, () => redraw(slug));
      break;
    }
    case "autopilot":
      await update(slug, (c) => setBrief(c, "autopilot", b.on === true ? "on" : "off"));
      if (b.on === true && !busy(slug)) start(slug, () => run(slug));
      break;
    default: return json(res, { error: "Not found" }, 404);
  }
  json(res, { ok: true });
}

const TYPES: Record<string, string> = { ".mp4": "video/mp4", ".jpg": "image/jpeg", ".png": "image/png" };
async function media(req: IncomingMessage, res: ServerResponse, [slug, file]: string[]) {
  if (!/^[a-z0-9-]+$/.test(slug ?? "") || !/^[a-z0-9-]+\.(mp4|jpg|png)$/.test(file ?? "")) return void res.writeHead(404).end();
  const full = path.join(DATA_DIR, "media", slug, file);
  const { size } = await stat(full);
  const type = TYPES[path.extname(file)];
  const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? ""); // Safari plays video only with ranges
  if (!range) {
    res.writeHead(200, { "content-type": type, "content-length": size, "accept-ranges": "bytes", "cache-control": "no-cache" });
    return void createReadStream(full).pipe(res);
  }
  const from = Number(range[1]);
  const to = Math.min(range[2] ? Number(range[2]) : size - 1, size - 1);
  if (from > to) return void res.writeHead(416, { "content-range": `bytes */${size}` }).end();
  res.writeHead(206, { "content-type": type, "content-length": to - from + 1, "content-range": `bytes ${from}-${to}/${size}`, "accept-ranges": "bytes" });
  createReadStream(full, { start: from, end: to }).pipe(res);
}

createServer(async (req, res) => {
  try {
    // Checking the host name stops other websites from reaching this server through DNS tricks.
    if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? "")) return void res.writeHead(404).end("Not found");
    const [root, ...parts] = new URL(req.url ?? "/", "http://localhost").pathname.split("/").filter(Boolean).map(decodeURIComponent);
    if (root === "api") return await api(req, res, parts);
    if (root === "media") return await media(req, res, parts);
    if (root === "sheet") {
      const data = await readFile(fileFor(parts[0] ?? ""));
      return void res.writeHead(200, {
        "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "content-disposition": `attachment; filename="${parts[0]}.xlsx"`,
      }).end(data);
    }
    if (!root) return void res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(await readFile("public/index.html"));
    res.writeHead(404).end("Not found");
  } catch (e) {
    if (!res.headersSent) json(res, { error: e instanceof Error ? e.message : "Something went wrong" }, 400);
  }
}).listen(PORT, "127.0.0.1", () => console.log(`Hire Barker: http://localhost:${PORT}`));

/** Follow each pull request until it is closed, and record what Muse reported. */
async function followPulls(slug: string) {
  const c = await load(slug);
  const settled = new Set(c.PullRequests.filter((p) => p.state !== "open").map((p) => p.url));
  const urls = new Set(c.Actions.filter((a) => a.pr && !settled.has(a.pr)).map((a) => String(a.pr)));
  for (const url of urls) {
    const pull = await readPull(url);
    const news: [string, string, number][] = [];
    await update(slug, (x) => {
      const mine = x.Actions.filter((a) => a.pr === url);
      const week = Number(mine[0]?.week);
      const row = { number: pull.number, week, state: pull.state, title: pull.title, reports: pull.reports.length, url, checkedAt: new Date().toISOString() };
      const old = x.PullRequests.find((p) => p.url === url);
      if (old && old.state !== pull.state) news.push(["GitHub", `Pull request #${pull.number} was ${pull.state}`, week]);
      if (old) Object.assign(old, row);
      else x.PullRequests.push(row);
      for (const a of mine) {
        if (a.status !== "sent") continue;
        const r = pull.reports.find((y) => y.id === a.id && y.platform === "instagram");
        if (r?.status === "done") {
          Object.assign(a, { status: "done", result: Math.min(r.count ?? 0, Number(a.target)), resultSource: "Meta Muse" });
          news.push(["Meta Muse", `Finished ${r.count}: ${a.action}`, week]);
        } else if (r?.status === "published") {
          Object.assign(a, { status: "done", postUrl: r.url });
          news.push(["Meta Muse", `Posted: ${a.title}`, week]);
        } else if (r?.status === "failed" || pull.state !== "open") {
          Object.assign(a, { status: "held", check: r ? "Meta Muse could not post this" : "The pull request was closed without a report on this" });
          news.push(["Meta Muse", `Not done: ${a.title}`, week]);
        }
      }
      const n = pull.numbers;
      const seen = x.PullRequests.find((p) => p.url === url)!;
      if (n && n.at !== seen.numbersAt && !isDemo(x)) {
        seen.numbersAt = n.at;
        addFollowers(x, n.at, n.followers);
        for (const a of mine) if (a.unit === "views" && n.views[String(a.id)] !== undefined) Object.assign(a, { result: n.views[String(a.id)], resultSource: "Meta Muse" });
        news.push(["Meta Muse", `Reported ${n.followers} followers and the views on ${Object.keys(n.views).length} posts`, week]);
      }
      for (const [who, message, w] of news) x.Log.push({ time: new Date().toISOString(), step: "do", week: w, who, message });
    });
  }
}

/** Follow pull requests, and let Autopilot pass gates that open with time. */
let ticking = false;
async function tick() {
  if (ticking) return;
  ticking = true;
  for (const slug of await list()) {
    if (busy(slug)) continue;
    void syncSheet(slug);
    try {
      if (process.env.GITHUB_REPO) await followPulls(slug);
      const c = await load(slug);
      if (!busy(slug) && autopilotMayPass(c, nextStep(c))) start(slug, () => run(slug));
    } catch (e) {
      console.error(`${slug}:`, e instanceof Error ? e.message : e);
    }
  }
  ticking = false;
}
setInterval(tick, 20_000);
void tick();

/** Meta Muse keeps the follower count in a Google Sheet. Read each Sheet once and share it with that business's campaigns. */
async function refreshFollowers() {
  const sheets = new Map<string, ReturnType<typeof readFollowers>>();
  for (const slug of await list()) {
    try {
      const c = await load(slug), id = accounts(brief(c).website).followersSheet;
      if (!id || isDemo(c)) continue;
      if (!sheets.has(id)) sheets.set(id, readFollowers(id));
      const counts = await sheets.get(id)!;
      if (counts.length) await update(slug, (x) => mergeFollowers(x, counts));
    } catch (e) {
      console.error(`${slug} followers:`, e instanceof Error ? e.message : e);
    }
  }
}

/** A business that starts over keeps the follower counts from its earlier campaigns. */
async function keepFollowers(slug: string, website: string) {
  const counts: Row[] = [];
  for (const other of await list()) {
    const c = await load(other);
    if (other !== slug && !isDemo(c) && siteId(brief(c).website) === siteId(website)) counts.push(...c.Business.filter((b) => b.metric === "followers" && b.value !== ""));
  }
  const rows = [...new Map(counts.map((b) => [b.weekEnding, b])).values()].sort((a, b) => String(a.weekEnding).localeCompare(String(b.weekEnding)));
  if (rows.length) await update(slug, (c) => void c.Business.push(...rows));
}

async function refresh(website = "") {
  for (const slug of await list()) if (!website || siteId(brief(await load(slug)).website) === siteId(website)) await pullBusiness(slug).catch((e) => console.error(`${slug}:`, e instanceof Error ? e.message : e));
}
setInterval(() => void refresh().then(refreshFollowers), 60 * 60_000);
void refresh().then(refreshFollowers);
