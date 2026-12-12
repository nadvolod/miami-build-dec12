// Connecting the owner's accounts. Keys are typed into the local page, tested, and kept only on this computer.
import { createSign } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { DATA_DIR } from "./store.ts";

const ENV_FILE = process.env.ENV_FILE ?? path.resolve(".env.local");
const GOOGLE_KEY = path.join(DATA_DIR, "google-key.json");

export async function json(url: string, init: RequestInit = {}) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) });
  // The body can repeat a token, so report only the status.
  if (!res.ok) throw Object.assign(new Error(`${new URL(url).hostname} answered ${res.status}`), { status: res.status });
  return res.json() as Promise<any>;
}

export const connections = () => ({
  analytics: Boolean(process.env.GA4_PROPERTY_ID) && existsSync(GOOGLE_KEY),
  instagram: Boolean(process.env.INSTAGRAM_ACCESS_TOKEN),
  stripe: Boolean(process.env.STRIPE_RESTRICTED_KEY),
  publishing: Boolean(process.env.GITHUB_REPO),
  email: false,
  google: existsSync(GOOGLE_KEY) ? parseGoogleKey(readFileSync(GOOGLE_KEY, "utf8")).client_email : "",
});

type GoogleKey = { client_email: string; private_key: string };
export function parseGoogleKey(text: string): GoogleKey {
  let k: any;
  try {
    k = JSON.parse(text);
  } catch {
    throw new Error("That file is not a Google key. Choose the .json file you downloaded.");
  }
  if (k?.type !== "service_account" || !/^[^\s@]+@[^\s@]+\.gserviceaccount\.com$/.test(k.client_email ?? "") || !String(k.private_key).includes("PRIVATE KEY")) {
    throw new Error("That file is not a service account key. Choose the .json file from the Keys tab.");
  }
  return { client_email: k.client_email, private_key: k.private_key };
}

/** The key just chosen on the page, or the one saved earlier. One key serves Analytics and Sheets. */
export function googleKey(file = ""): GoogleKey {
  if (file) return parseGoogleKey(file);
  if (!existsSync(GOOGLE_KEY)) throw new Error("Choose your Google key file first");
  return parseGoogleKey(readFileSync(GOOGLE_KEY, "utf8"));
}

export async function saveGoogleKey(key: GoogleKey) {
  await mkdir(DATA_DIR, { recursive: true });
  await writeFile(GOOGLE_KEY, JSON.stringify({ type: "service_account", ...key }), { mode: 0o600 });
  await chmod(GOOGLE_KEY, 0o600);
}

export async function googleToken(scope: "analytics.readonly" | "spreadsheets", key = googleKey()) {
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const aud = "https://oauth2.googleapis.com/token";
  const head = `${part({ alg: "RS256", typ: "JWT" })}.${part({ iss: key.client_email, scope: `https://www.googleapis.com/auth/${scope}`, aud, iat: now, exp: now + 3600 })}`;
  const assertion = `${head}.${createSign("RSA-SHA256").update(head).sign(key.private_key, "base64url")}`;
  const r = await json(aud, { method: "POST", body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }) });
  return r.access_token as string;
}

export async function analyticsReport(body: object, property = process.env.GA4_PROPERTY_ID, key?: GoogleKey) {
  const token = await googleToken("analytics.readonly", key);
  return json(`https://analyticsdata.googleapis.com/v1beta/properties/${property}:runReport`, {
    method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body),
  });
}

/** Change settings in the local file, keeping every other line as it is. */
export async function saveSettings(values: Record<string, string>) {
  let lines = existsSync(ENV_FILE) ? (await readFile(ENV_FILE, "utf8")).split("\n") : [];
  for (const [name, value] of Object.entries(values)) {
    if (!/^[\w.|-]*$/.test(value)) throw new Error("That key has characters a key never has. Copy it again.");
    lines = lines.filter((l) => !l.startsWith(`${name}=`));
    while (lines.at(-1) === "") lines.pop();
    if (value) lines.push(`${name}=${value}`);
  }
  const tmp = `${ENV_FILE}.tmp`;
  await writeFile(tmp, lines.join("\n") + "\n", { mode: 0o600 });
  await rename(tmp, ENV_FILE);
  for (const [name, value] of Object.entries(values)) {
    if (value) process.env[name] = value;
    else delete process.env[name];
  }
}

export const failed = (e: any, refused: string) => new Error(e?.status === 400 || e?.status === 401 || e?.status === 403 || e?.status === 404 ? refused : "The service did not answer. Check your internet connection and try again.");

/** Test first, save only what works. */
export async function connect(source: string, v: Record<string, string>) {
  if (source === "stripe") {
    const key = v.key ?? "";
    if (/^sk_/.test(key)) throw new Error("That is your full secret key, which can move money. Create a restricted key that can only read subscriptions.");
    if (!/^rk_(live|test)_\w+$/.test(key)) throw new Error("A restricted key starts with rk_live_");
    await json("https://api.stripe.com/v1/subscriptions?limit=1", { headers: { authorization: `Bearer ${key}` } }).catch((e) => {
      throw failed(e, "Stripe refused this key. Check that Subscriptions is set to Read.");
    });
    await saveSettings({ STRIPE_RESTRICTED_KEY: key });
  } else if (source === "instagram") {
    const key = v.key ?? "";
    if (!/^[\w.|-]{20,}$/.test(key)) throw new Error("Paste the whole access token");
    const me = await json("https://graph.instagram.com/me?fields=username,followers_count", { headers: { authorization: `Bearer ${key}` } }).catch((e) => {
      throw failed(e, "Instagram refused this token. Generate a new one and paste it here.");
    });
    if (!Number.isFinite(Number(me.followers_count))) throw new Error("Instagram did not share your follower count. The account must be a Business or Creator account.");
    await saveSettings({ INSTAGRAM_ACCESS_TOKEN: key });
  } else if (source === "analytics") {
    const property = (v.property ?? "").replace(/^properties\//, "");
    if (!/^\d{6,12}$/.test(property)) throw new Error("The property ID is a number, such as 123456789. It is not the G- code.");
    const key = googleKey(v.file);
    await analyticsReport({ dateRanges: [{ startDate: "7daysAgo", endDate: "today" }], metrics: [{ name: "sessions" }] }, property, key).catch((e) => {
      throw failed(e, `Google refused. Check that ${key.client_email} is a Viewer of this property, and that the Google Analytics Data API is turned on.`);
    });
    await saveGoogleKey(key);
    await saveSettings({ GA4_PROPERTY_ID: property });
  } else throw new Error("Unknown account");
}
