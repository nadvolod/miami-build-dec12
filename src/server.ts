import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createReadStream, existsSync, readFileSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { parseEnv } from "node:util";
import { changeAction, changeStep, log, run } from "./agent.ts";
import { readMuseReports } from "./github.ts";
import { connections, pullBusiness } from "./metrics.ts";
import { approve, autopilotMayPass, brief, create, currentWeek, DATA_DIR, fileFor, list, load, nextStep, setBrief, slugify, update } from "./store.ts";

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
    .finally(() => (job.busy = false));
}

async function api(req: IncomingMessage, res: ServerResponse, [slug, action]: string[]) {
  if (req.method === "GET") {
    if (!slug) return json(res, { campaigns: await Promise.all((await list()).map(async (s) => ({ slug: s, name: brief(await load(s)).name }))) });
    const c = await load(slug);
    return json(res, { sheets: c, next: nextStep(c), week: currentWeek(c), job: jobs.get(slug) ?? { busy: false, error: "" }, connections: connections() });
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
}).listen(PORT, "127.0.0.1", () => console.log(`Main Street CMO: http://localhost:${PORT}`));

/** Read what Muse reported, and let Autopilot pass gates that open with time. */
async function tick() {
  for (const slug of await list()) {
    if (busy(slug)) continue;
    try {
      const c = await load(slug);
      const waiting = c.Actions.filter((a) => a.status === "sent" && a.pr);
      for (const pr of new Set(waiting.map((a) => String(a.pr)))) {
        for (const r of await readMuseReports(pr)) {
          const a = waiting.find((x) => x.id === r.id && x.pr === pr);
          if (!a || r.platform !== "instagram") continue;
          const at = { step: "do" as const, week: Number(a.week) };
          if (r.status === "done") await update(slug, (x) => void Object.assign(x.Actions.find((y) => y.id === r.id)!, { status: "done", result: Math.min(r.count ?? 0, Number(a.target)), resultSource: "Meta Muse" }));
          else if (r.status === "published") await update(slug, (x) => void Object.assign(x.Actions.find((y) => y.id === r.id)!, { status: "done", postUrl: r.url }));
          else await update(slug, (x) => void Object.assign(x.Actions.find((y) => y.id === r.id)!, { status: "held", check: "Meta Muse could not post this" }));
          await log(slug, at, "Meta Muse", r.status === "done" ? `Finished ${r.count}: ${a.action}` : r.status === "published" ? `Posted: ${a.title}` : `Could not post: ${a.title}`);
        }
      }
      if (!busy(slug) && autopilotMayPass(c, nextStep(c))) start(slug, () => run(slug));
    } catch (e) {
      console.error(`${slug}:`, e instanceof Error ? e.message : e);
    }
  }
}
setInterval(tick, 60_000);

async function refresh() {
  for (const slug of await list()) if (!busy(slug)) await pullBusiness(slug).catch((e) => console.error(`${slug}:`, e instanceof Error ? e.message : e));
}
setInterval(refresh, 60 * 60_000);
void refresh();
