// Keeps a Google Sheet that the owner shared with the app up to date. The workbook on this computer stays the source.
import { statSync } from "node:fs";
import { failed, googleKey, googleToken, json, saveGoogleKey } from "./connect.ts";
import { brief, fileFor, load, setBrief, SHEETS, update, type Campaign, type SheetName } from "./store.ts";

const API = "https://sheets.googleapis.com/v4/spreadsheets";
const synced = new Map<string, { version: number; at: string; error: string }>();
const working = new Set<string>();
const names = Object.keys(SHEETS) as SheetName[];

export const sheetId = (url: string) => /^https:\/\/docs\.google\.com\/spreadsheets\/d\/([\w-]{20,})/.exec(url)?.[1];
export function sheetState(slug: string, c: Campaign) {
  const id = brief(c).sheet;
  return { url: id ? `https://docs.google.com/spreadsheets/d/${id}/edit` : "", at: synced.get(slug)?.at ?? "", error: synced.get(slug)?.error ?? "" };
}

/** Sheets allows 50,000 characters in a cell. */
export const rowsOf = (c: Campaign, name: SheetName) => [[...SHEETS[name]], ...c[name].map((r) => SHEETS[name].map((k) => (typeof r[k] === "string" ? r[k].slice(0, 49_000) : r[k])))];

async function write(id: string, c: Campaign, token: string) {
  const call = (path: string, body?: object) =>
    json(`${API}/${id}${path}`, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const have = new Set((await call("?fields=sheets.properties.title")).sheets.map((s: any) => s.properties.title));
  const missing = names.filter((n) => !have.has(n));
  if (missing.length) {
    const added = await call(":batchUpdate", { requests: missing.map((title) => ({ addSheet: { properties: { title, gridProperties: { frozenRowCount: 1 } } } })) });
    await call(":batchUpdate", {
      requests: added.replies.map((r: any) => ({
        repeatCell: { range: { sheetId: r.addSheet.properties.sheetId, startRowIndex: 0, endRowIndex: 1 }, cell: { userEnteredFormat: { textFormat: { bold: true } } }, fields: "userEnteredFormat.textFormat.bold" },
      })),
    });
  }
  // Only the app's own tabs are touched. RAW keeps text from the web from running as a formula.
  await call("/values:batchClear", { ranges: names.map((n) => `'${n}'`) });
  await call("/values:batchUpdate", { valueInputOption: "RAW", data: names.map((n) => ({ range: `'${n}'!A1`, values: rowsOf(c, n) })) });
}

export async function connectSheet(slug: string, url: string, file: string) {
  const id = sheetId(url);
  if (!id) throw new Error("Paste the full link of your Google Sheet. It starts with https://docs.google.com/spreadsheets/");
  const key = googleKey(file);
  const refuse = (e: any) => {
    throw failed(e, `Google refused. Check that the Sheet is shared with ${key.client_email} as an Editor, and that the Google Sheets API is turned on.`);
  };
  await write(id, await load(slug), await googleToken("spreadsheets", key).catch(refuse)).catch(refuse);
  await saveGoogleKey(key);
  await update(slug, (c) => setBrief(c, "sheet", id));
  synced.delete(slug);
  await syncSheet(slug);
}

/** Write the campaign to its Sheet when the workbook has changed. A problem here never stops the team. */
export async function syncSheet(slug: string) {
  if (working.has(slug)) return;
  working.add(slug);
  try {
    const version = statSync(fileFor(slug)).mtimeMs;
    if (synced.get(slug)?.version === version) return;
    const c = await load(slug);
    const id = brief(c).sheet;
    if (!id) return;
    try {
      await write(id, c, await googleToken("spreadsheets"));
      synced.set(slug, { version, at: new Date().toISOString(), error: "" });
    } catch (e) {
      console.error(`${slug} sheet:`, e instanceof Error ? e.message : e);
      synced.set(slug, { version: 0, at: synced.get(slug)?.at ?? "", error: "The Google Sheet could not be updated. Check that it is still shared with the app." });
    }
  } catch (e) {
    console.error(`${slug} sheet:`, e instanceof Error ? e.message : e);
  } finally {
    working.delete(slug);
  }
}
