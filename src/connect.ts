// Connecting a business's accounts. Keys are typed into the local page, tested, and kept only on this computer.
// They belong to one website, so every campaign for that business shares them and no other business sees them.
import { createSign } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { chmod, mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { readFollowers, sheetId } from "./sheets.ts";
import { DATA_DIR } from "./store.ts";
import { readTotals, type TotalsLog } from "./totals.ts";

type GoogleKey = { client_email: string; private_key: string };
export type Accounts = { stripeKey?: string; google?: GoogleKey; property?: string; signupEvent?: string; publish?: boolean; totals?: TotalsLog; followersSheet?: string };

/** Two businesses can share a host, such as a page on a social network, so the whole address counts. */
export function siteId(website: string) {
  const u = new URL(website);
  return encodeURIComponent(u.hostname.toLowerCase().replace(/^www\./, "") + u.pathname.replace(/\/+$/, "") + u.search).slice(0, 180);
}
const fileOf = (website: string) => path.join(DATA_DIR, "accounts", `${siteId(website)}.json`);
export const accounts = (website: string): Accounts => (existsSync(fileOf(website)) ? JSON.parse(readFileSync(fileOf(website), "utf8")) : {});

async function save(website: string, change: Accounts) {
  const file = fileOf(website);
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await writeFile(`${file}.tmp`, JSON.stringify({ ...accounts(website), ...change }), { mode: 0o600 });
  await chmod(`${file}.tmp`, 0o600);
  await rename(`${file}.tmp`, file);
}

/** What is connected, for the page. Never the keys. */
export function connections(website: string) {
  const a = accounts(website);
  return {
    analytics: Boolean(a.google && a.property), stripe: Boolean(a.stripeKey),
    publishing: Boolean(a.publish && process.env.GITHUB_REPO), canPublish: Boolean(process.env.GITHUB_REPO),
    email: false, google: a.google?.client_email ?? "",
  };
}

export async function json(url: string, init: RequestInit = {}) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) });
  // The body can repeat a token, so report only the status.
  if (!res.ok) throw Object.assign(new Error(`${new URL(url).hostname} answered ${res.status}`), { status: res.status, host: new URL(url).hostname });
  return res.json() as Promise<any>;
}

export function parseGoogleKey(text: string): GoogleKey {
  let k: any;
  try {
    // Hosting settings often hold the same file as base64 text.
    k = JSON.parse(text.trim().startsWith("{") ? text : Buffer.from(text, "base64").toString("utf8"));
  } catch {
    throw new Error("That is not a Google key. Choose the .json file you downloaded, or paste all of its text.");
  }
  if (k?.type !== "service_account" || !/^[^\s@]+@[^\s@]+\.gserviceaccount\.com$/.test(k.client_email ?? "") || !String(k.private_key).includes("PRIVATE KEY")) {
    throw new Error("That is not a service account key. Use the .json file from the Keys tab.");
  }
  return { client_email: k.client_email, private_key: k.private_key };
}

export async function googleToken(key: GoogleKey) {
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const aud = "https://oauth2.googleapis.com/token";
  const head = `${part({ alg: "RS256", typ: "JWT" })}.${part({ iss: key.client_email, scope: "https://www.googleapis.com/auth/analytics.readonly", aud, iat: now, exp: now + 3600 })}`;
  const assertion = `${head}.${createSign("RSA-SHA256").update(head).sign(key.private_key, "base64url")}`;
  const r = await json(aud, { method: "POST", body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }) });
  return r.access_token as string;
}

export async function analyticsReport({ google, property }: Accounts, body: object) {
  const token = await googleToken(google!);
  return json(`https://analyticsdata.googleapis.com/v1beta/properties/${property}:runReport`, {
    method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body),
  });
}

/** The event this website records when someone finishes signing up. Empty when there is none. */
export const signupEventIn = (names: string[]) =>
  ["sign_up", "signup", "signup_completed", "sign_up_completed", "signup_complete", "sign_up_complete", "signup_success", "registration_completed", "complete_registration"].find((n) => names.includes(n)) ?? "";

export const failed = (e: any, refused: string) => new Error(e?.status === 400 || e?.status === 401 || e?.status === 403 || e?.status === 404 ? refused : "The service did not answer. Check your internet connection and try again.");

/** Test first, save only what works. */
export async function connect(website: string, source: string, v: Record<string, string>) {
  if (source === "stripe") {
    const key = v.key ?? "";
    if (/^sk_/.test(key)) throw new Error("That is your full secret key, which can move money. Create a restricted key that can only read subscriptions.");
    if (!/^rk_(live|test)_\w+$/.test(key)) throw new Error("A restricted key starts with rk_live_");
    await json("https://api.stripe.com/v1/subscriptions?limit=1", { headers: { authorization: `Bearer ${key}` } }).catch((e) => {
      throw failed(e, "Stripe refused this key. Check that Subscriptions is set to Read.");
    });
    await save(website, { stripeKey: key });
  } else if (source === "analytics") {
    const property = (v.property ?? "").replace(/^properties\//, "");
    if (!/^\d{6,12}$/.test(property)) throw new Error("The property ID is a number, such as 123456789. It is not the G- code.");
    const google = v.file ? parseGoogleKey(v.file) : accounts(website).google;
    if (!google) throw new Error("Choose your Google key file, or paste its text");
    const events = await analyticsReport({ google, property }, { dateRanges: [{ startDate: "90daysAgo", endDate: "today" }], dimensions: [{ name: "eventName" }], metrics: [{ name: "eventCount" }], limit: "1000" }).catch((e) => {
      if (e?.host === "oauth2.googleapis.com" && e.status < 500) throw new Error("Google does not accept this key yet. A new key can take a few minutes to start working.");
      throw failed(e, `Google refused. Check that ${google.client_email} is a Viewer of this property, and that the Google Analytics Data API is turned on.`);
    });
    await save(website, { google, property, signupEvent: signupEventIn((events.rows ?? []).map((r: any) => r.dimensionValues[0].value)) });
  } else if (source === "github") {
    const totals = { repo: v.key ?? "", workflow: v.property ?? "" };
    await readTotals(totals);
    await save(website, { totals });
  } else if (source === "followers") {
    const id = sheetId(v.key ?? "");
    if (!id) throw new Error("Paste the full link of the Google Sheet with the follower counts");
    await readFollowers(id);
    await save(website, { followersSheet: id });
  } else if (source === "publishing") {
    if (!process.env.GITHUB_REPO) throw new Error("Add GITHUB_REPO to .env.local first. The README explains how.");
    await save(website, { publish: true });
  } else throw new Error("Unknown account");
}
