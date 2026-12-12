// Looks at the business's website the way a designer would: a screenshot, plus the colours and fonts the browser reports.
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import type { Brand } from "./media.ts";
import { DATA_DIR, type Campaign } from "./store.ts";

export const COLOURS = ["background", "text", "accent", "secondary"] as const;
export const isHex = (v: unknown) => /^#[0-9a-f]{6}$/i.test(String(v));
export const isFont = (v: unknown) => /^[A-Za-z0-9][A-Za-z0-9 -]{0,60}$/.test(String(v));
export const styleOf = (c: Campaign) => Object.fromEntries(c.Style.map((r) => [r.key, String(r.value)])) as Record<string, string>;

export function setStyle(c: Campaign, values: Record<string, string>) {
  for (const [key, value] of Object.entries(values)) {
    const row = c.Style.find((r) => r.key === key);
    if (row) row.value = value;
    else c.Style.push({ key, value });
  }
}

const LOGO = "brand-logo.png";
export function brandOf(slug: string, c: Campaign): Brand | undefined {
  const s = styleOf(c);
  if (!COLOURS.every((k) => isHex(s[k]))) return undefined;
  const logo = path.join(DATA_DIR, "media", slug, LOGO);
  return { background: s.background, text: s.text, accent: s.accent, secondary: s.secondary, font: isFont(s.font) ? s.font : "", ...(s.logo && existsSync(logo) ? { logo } : {}) };
}

// Runs in the page. Kept as text, so the bundler cannot add helpers the page does not have.
const MEASURE = `(() => {
  const seen = {};
  const add = (kind, value, weight) => { if (value && !/rgba\\(0, 0, 0, 0\\)|^none$/.test(value)) { const k = kind + " " + value; seen[k] = (seen[k] || 0) + weight; } };
  for (const e of [...document.querySelectorAll("body, body *")].slice(0, 3000)) {
    const r = e.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const s = getComputedStyle(e);
    add("background", s.backgroundColor, Math.round(r.width * r.height / 1000));
    if (s.backgroundImage.includes("gradient")) add("gradient", s.backgroundImage.slice(0, 160), Math.round(r.width * r.height / 1000));
    if (e.matches("a, button")) add("link or button text", s.color, 5);
  }
  const font = (q) => { const e = document.querySelector(q); return e ? getComputedStyle(e).fontFamily.slice(0, 160) : ""; };
  const icon = document.querySelector("link[rel='apple-touch-icon']") || document.querySelector("link[rel~='icon'][type='image/svg+xml']") || document.querySelector("link[rel~='icon']");
  return {
    title: document.title, headingFont: font("h1") || font("h2"), bodyFont: font("body"),
    colours: Object.entries(seen).sort((a, b) => b[1] - a[1]).slice(0, 30),
    copy: document.body.innerText.slice(0, 4000), icon: icon ? icon.href : "",
  };
})()`;

export async function lookAtSite(slug: string, website: string) {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
    await page.goto(website, { waitUntil: "load", timeout: 30_000 });
    await page.waitForTimeout(1500); // web fonts and entrance animations
    const measured = (await page.evaluate(MEASURE)) as Record<string, unknown> & { icon: string };
    const screenshot = (await page.screenshot({ type: "jpeg", quality: 75 })).toString("base64");
    let logo = "";
    if (/^https?:/.test(measured.icon)) {
      try {
        const res = await page.request.get(measured.icon, { timeout: 10_000 });
        const type = (res.headers()["content-type"] ?? "").split(";")[0];
        if (res.ok() && /^image\/[a-z0-9.+-]+$/.test(type)) {
          // Draw it in a blank page, so every format ends up as one safe PNG.
          const blank = await browser.newPage({ viewport: { width: 256, height: 256 }, javaScriptEnabled: false });
          await blank.setContent(`<body style="margin:0"><img style="width:256px;height:256px;object-fit:contain" src="data:${type};base64,${(await res.body()).toString("base64")}">`);
          const png = await blank.screenshot({ omitBackground: true });
          await mkdir(path.join(DATA_DIR, "media", slug), { recursive: true });
          await writeFile(path.join(DATA_DIR, "media", slug, LOGO), png);
          logo = LOGO;
        }
      } catch {} // a missing logo is not worth stopping for
    }
    return { measured, screenshot, logo };
  } finally {
    await browser.close();
  }
}
