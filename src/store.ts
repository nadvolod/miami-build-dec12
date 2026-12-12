// The campaign workbook is the database. Every step re-reads it, so edits made in Excel count.
import ExcelJS from "exceljs";
import { existsSync } from "node:fs";
import { mkdir, readdir, rename } from "node:fs/promises";
import path from "node:path";

export const DATA_DIR = process.env.DATA_DIR ?? path.resolve("data");

export const SHEETS = {
  Brief: ["key", "value"],
  Style: ["key", "value"],
  Facts: ["fact", "source"],
  Sources: ["week", "kind", "query", "title", "url", "date", "snippet"],
  Trends: ["week", "name", "url", "date", "fit", "decision", "why"],
  Strategy: ["version", "section", "item", "detail"],
  Objectives: ["week", "objective", "targetViews", "targetSignups"],
  Actions: ["id", "week", "action", "title", "why", "idea", "hypothesis", "inspiredBy", "target", "unit", "doneBy", "status", "result", "resultSource", "text", "link", "media", "check", "postUrl", "pr", "data"],
  PullRequests: ["number", "week", "state", "title", "reports", "url", "checkedAt", "numbersAt"],
  Metrics: ["week", "source", "metric", "value", "note", "pulledAt"],
  Business: ["weekEnding", "metric", "source", "value", "note"],
  Growth: ["week", "metric", "value", "previous", "note"],
  Learnings: ["week", "type", "insight", "evidence", "action"],
  Approvals: ["time", "step", "week", "by"],
  Log: ["time", "step", "week", "who", "message"],
} as const;

export type SheetName = keyof typeof SHEETS;
export type Row = Record<string, string | number>;
export type Campaign = Record<SheetName, Row[]>;

const WIDE = new Set(["value", "fact", "snippet", "detail", "why", "hypothesis", "text", "check", "insight", "evidence", "message", "objective"]);
const NUMERIC = new Set(["version", "week", "number", "reports", "target", "targetViews", "targetSignups"]);
// Blank means "no data"; it must never turn into a zero.
const OPTIONAL_NUMBER = new Set(["result"]);

export const emptyCampaign = () =>
  Object.fromEntries(Object.keys(SHEETS).map((s) => [s, []])) as unknown as Campaign;

export function slugify(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
}

export function fileFor(slug: string) {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) throw new Error("Invalid campaign name");
  return path.join(DATA_DIR, `${slug}.xlsx`);
}

function cellValue(v: ExcelJS.CellValue): string | number {
  if (v === null || v === undefined) return "";
  if (typeof v === "number" || typeof v === "string") return v;
  if (v instanceof Date) return v.toISOString();
  if (typeof v === "object") {
    if ("result" in v) return cellValue(v.result as ExcelJS.CellValue);
    if ("richText" in v) return v.richText.map((t) => t.text).join("");
    if ("text" in v) return cellValue(v.text as ExcelJS.CellValue);
    return "";
  }
  return String(v);
}

export async function load(slug: string): Promise<Campaign> {
  const file = fileFor(slug);
  if (!existsSync(file)) throw new Error("Campaign not found");
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  const c = emptyCampaign();
  for (const name of Object.keys(SHEETS) as SheetName[]) {
    const ws = wb.getWorksheet(name);
    if (!ws) continue;
    // Match by header, so reordering columns in Excel is harmless.
    const at = new Map<string, number>();
    ws.getRow(1).eachCell((cell, col) => at.set(String(cellValue(cell.value)), col));
    for (let r = 2; r <= ws.rowCount; r++) {
      const row: Row = {};
      for (const key of SHEETS[name]) {
        const col = at.get(key);
        const v = col ? cellValue(ws.getRow(r).getCell(col).value) : "";
        row[key] = NUMERIC.has(key) ? Number(v) || 0 : OPTIONAL_NUMBER.has(key) && v !== "" ? Number(v) : v;
      }
      if (SHEETS[name].some((k) => row[k] !== "" && row[k] !== 0)) c[name].push(row);
    }
  }
  return c;
}

async function save(slug: string, c: Campaign) {
  await mkdir(DATA_DIR, { recursive: true });
  const wb = new ExcelJS.Workbook();
  for (const name of Object.keys(SHEETS) as SheetName[]) {
    const keys = SHEETS[name] as readonly string[];
    const ws = wb.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
    ws.columns = keys.map((key) => ({ header: key, key, width: WIDE.has(key) ? 60 : 18 }));
    for (const row of c[name]) ws.addRow(row).alignment = { vertical: "top", wrapText: true };
    const head = ws.getRow(1);
    head.font = { bold: true, color: { argb: "FFFFFFFF" } };
    head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF14532D" } };
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: keys.length } };
  }
  const tmp = fileFor(slug) + ".tmp";
  await wb.xlsx.writeFile(tmp);
  await rename(tmp, fileFor(slug)); // never leave a half-written workbook
}

let queue: Promise<unknown> = Promise.resolve();
function locked<T>(fn: () => Promise<T>): Promise<T> {
  const next = queue.then(fn, fn);
  queue = next.catch(() => {});
  return next;
}

/** Read, change and write the workbook as one step. */
export const update = (slug: string, fn: (c: Campaign) => void) =>
  locked(async () => {
    const c = await load(slug);
    fn(c);
    await save(slug, c);
    return c;
  });

export const create = (slug: string, brief: Record<string, string>) =>
  locked(async () => {
    if (existsSync(fileFor(slug))) throw new Error("A campaign with that name already exists");
    const c = emptyCampaign();
    c.Brief = Object.entries(brief).map(([key, value]) => ({ key, value }));
    await save(slug, c);
  });

export async function list() {
  if (!existsSync(DATA_DIR)) return [];
  return (await readdir(DATA_DIR)).filter((f) => /^[a-z0-9][a-z0-9-]*\.xlsx$/.test(f)).map((f) => f.slice(0, -5)).sort();
}

export const brief = (c: Campaign) =>
  Object.fromEntries(c.Brief.map((r) => [r.key, String(r.value)])) as Record<string, string>;

/** A week is finished once its learnings are written. */
export const currentWeek = (c: Campaign) => Math.max(0, ...c.Learnings.map((r) => Number(r.week))) + 1;
export const latestStrategy = (c: Campaign) => {
  const v = Math.max(0, ...c.Strategy.map((r) => Number(r.version)));
  return c.Strategy.filter((r) => r.version === v);
};

export type StepName = "research" | "branding" | "strategy" | "plan" | "do" | "review";
export type Next = { step: StepName; week: number; kind: "work" | "gate" | "end" };
export const DEMO_WEEKS = 2;
export const isDemo = (c: Campaign) => brief(c).mode === "demo";
export const onAutopilot = (c: Campaign) => brief(c).autopilot === "on";
export const approvalOf = (c: Campaign, step: StepName, week: number) => c.Approvals.find((a) => a.step === step && a.week === week);

export function setBrief(c: Campaign, key: string, value: string) {
  const row = c.Brief.find((r) => r.key === key);
  if (row) row.value = value;
  else c.Brief.push({ key, value });
}

/** What happens next follows from what the workbook holds; nothing else tracks progress. */
export function nextStep(c: Campaign): Next {
  if (!c.Facts.length) return { step: "research", week: 0, kind: "work" };
  // Campaigns from before branding existed already have a strategy, and are not sent back.
  if (!c.Strategy.length && !c.Style.some((r) => r.key === "source" && r.value)) return { step: "branding", week: 0, kind: "work" };
  if (!c.Strategy.length) return { step: "strategy", week: 0, kind: "work" };
  if (!approvalOf(c, "strategy", 0)) return { step: "strategy", week: 0, kind: "gate" };
  const week = currentWeek(c);
  // A demo reviews straight away, so without a limit Autopilot would loop and spend forever.
  if (isDemo(c) && week > DEMO_WEEKS) return { step: "review", week: week - 1, kind: "end" };
  const actions = c.Actions.filter((a) => a.week === week);
  if (!actions.length || actions.some((a) => a.status === "planned")) return { step: "plan", week, kind: "work" };
  if (!approvalOf(c, "plan", week)) return { step: "plan", week, kind: "gate" };
  if (actions.some((a) => a.status === "approved")) return { step: "do", week, kind: "work" };
  if (!approvalOf(c, "do", week)) return { step: "do", week, kind: "gate" };
  return { step: "review", week, kind: "work" };
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
/** May Autopilot pass this gate by itself? */
export function autopilotMayPass(c: Campaign, n: Next, now = Date.now()) {
  if (n.kind !== "gate" || !onAutopilot(c)) return false;
  if (n.step === "plan") return !c.Actions.some((a) => a.week === n.week && a.status === "flagged");
  if (n.step === "do" && !isDemo(c)) return now - Date.parse(String(approvalOf(c, "plan", n.week)?.time)) >= WEEK_MS;
  return true;
}

export function approve(c: Campaign, n: Next, by: "Owner" | "Autopilot") {
  if (n.kind !== "gate") throw new Error("Nothing is waiting for approval");
  c.Approvals.push({ time: new Date().toISOString(), step: n.step, week: n.week, by });
  if (n.step === "plan") for (const a of c.Actions) if (a.week === n.week) a.status = "approved";
}
