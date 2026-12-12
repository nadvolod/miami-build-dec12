// Draws a Reel (MP4 and poster) or carousel slides (PNG) from lines of text.
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { chromium, type Browser } from "playwright";
import { DATA_DIR } from "./store.ts";

const exec = promisify(execFile);
const TEMPLATE = fileURLToPath(new URL("./media.html", import.meta.url));
const FPS = 24;
const PAGES = 5;
const RATE = 44_100;

/** How a business looks: #rrggbb colours, the font family on its website, and a path to a local logo file. */
export type Brand = { background: string; text: string; accent: string; secondary: string; font: string; logo?: string };

const fonts = new Map<string, string>();
/** The bold font file from Google Fonts as a data URL, or nothing when it is unknown there or we are offline. */
async function fontData(name: string) {
  if (fonts.has(name)) return fonts.get(name);
  const signal = AbortSignal.timeout(4000);
  for (const weight of [":wght@700", ""]) {
    try {
      const css = await fetch(`https://fonts.googleapis.com/css2?family=${encodeURIComponent(name)}${weight}`, { signal });
      if (!css.ok) continue;
      const url = /url\((https:\/\/fonts\.gstatic\.com\/[^)\s]+)\)/.exec(await css.text())?.[1];
      const file = url && (await fetch(url, { signal }));
      if (!file || !file.ok) continue;
      const data = `data:font/ttf;base64,${Buffer.from(await file.arrayBuffer()).toString("base64")}`;
      fonts.set(name, data);
      return data;
    } catch {
      return;
    }
  }
}

async function logoData(file: string) {
  try {
    const data = await readFile(file);
    if (data.length > 5_000_000) return;
    const head = data.subarray(0, 12).toString("latin1");
    const type = head.startsWith("\x89PNG") ? "png" : head.startsWith("\xff\xd8") ? "jpeg" : head.startsWith("RIFF") && head.endsWith("WEBP") ? "webp" : /<svg[\s>]/i.test(data.subarray(0, 4000).toString()) ? "svg+xml" : "";
    return type && `data:image/${type};base64,${data.toString("base64")}`;
  } catch {
    return; // a missing logo must not stop the post
  }
}

/** Keeps only what is valid. Without one usable colour, the standard look is used. */
async function prepare(brand: Brand | undefined) {
  if (!brand) return;
  const colour = (c: unknown) => (/^#[0-9a-f]{6}$/i.test(String(c)) ? String(c).toLowerCase() : undefined);
  const [background, text, accent, secondary] = [brand.background, brand.text, brand.accent, brand.secondary].map(colour);
  if (!background && !accent && !secondary) return;
  const name = String(brand.font ?? "").trim();
  const font = /^[A-Za-z0-9][A-Za-z0-9 -]{0,59}$/.test(name) ? name : undefined;
  const [fontFile, logo] = await Promise.all([font && fontData(font), brand.logo && logoData(brand.logo)]);
  return { background, text, accent, secondary, font, fontData: fontFile, logoData: logo };
}
type Look = Awaited<ReturnType<typeof prepare>>;

/** When each line starts, and the total length: long enough to read, always 15 to 25 seconds. */
export function timing(lines: string[]) {
  const raw = lines.map((l, i) => 1.6 + Math.min(14, l.trim().split(/\s+/).length) * 0.2 + (i === lines.length - 1 ? 1 : 0));
  const sum = raw.reduce((a, b) => a + b, 0);
  const total = Math.min(24.5, Math.max(15.5, sum));
  let t = 0;
  const starts = raw.map((d) => {
    const at = t;
    t += (d * total) / sum;
    return at;
  });
  return { starts, total };
}

/** Original music: soft chords with a slow plucked melody, written here note by note. */
function music(total: number, scene: string): Buffer {
  const n = Math.round(total * RATE);
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  const root = { sunrise: 57, night: 52, coral: 55, teal: 54, gold: 59, dusk: 50 }[scene] ?? 57;
  const hz = (note: number) => 440 * 2 ** ((note - 69) / 12);
  const tone = (at: number, len: number, note: number, gain: number, pan: number, attack: number, decay: number) => {
    const from = Math.round(at * RATE);
    const to = Math.min(n, Math.round((at + len) * RATE));
    const w = (2 * Math.PI * hz(note)) / RATE;
    for (let i = from; i < to; i++) {
      const s = (i - from) / RATE;
      const env = Math.min(1, s / attack) * Math.exp(-s * decay) * Math.min(1, (len - s) / 0.25);
      const v = gain * env * (Math.sin(w * i) + 0.28 * Math.sin(2 * w * i) * Math.exp(-s * 3) + 0.1 * Math.sin(3 * w * i) * Math.exp(-s * 6));
      left[i] += v * (1 - pan);
      right[i] += v * (1 + pan);
    }
  };
  const bar = 2.6;
  const chords = [[0, 7, 16, 19], [-3, 9, 12, 16], [5, 12, 16, 21], [-5, 7, 14, 19]];
  const melody = [24, 28, 31, 26, 28, 24, 33, 31];
  for (let b = 0; b * bar < total; b++) {
    const chord = chords[b % chords.length];
    chord.forEach((c, k) => tone(b * bar, bar + 0.6, root + c, k ? 0.055 : 0.1, (k - 1.5) * 0.25, 0.5, 0.25));
    for (let k = 0; k < 4; k++) {
      const at = b * bar + (k * bar) / 4;
      const note = root + (k % 2 ? chord[(k + b) % 4] + 12 : melody[(b * 2 + k) % melody.length]);
      // Two quieter repeats give the notes some space around them.
      for (const [delay, g] of [[0, 0.085], [0.32, 0.035], [0.64, 0.015]]) if (at + delay < total) tone(at + delay, 1.8, note, g, k % 2 ? 0.4 : -0.4, 0.008, 2.6);
    }
  }
  const wav = Buffer.alloc(44 + n * 4);
  wav.write("RIFF", 0); wav.writeUInt32LE(36 + n * 4, 4); wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(2, 22); wav.writeUInt32LE(RATE, 24);
  wav.writeUInt32LE(RATE * 4, 28); wav.writeUInt16LE(4, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const fade = Math.min(1, t / 0.8) * Math.min(1, (total - t) / 1.8);
    wav.writeInt16LE(Math.round(Math.tanh(left[i] * fade) * 32_000), 44 + i * 4);
    wav.writeInt16LE(Math.round(Math.tanh(right[i] * fade) * 32_000), 46 + i * 4);
  }
  return wav;
}

async function open(browser: Browser, w: number, h: number, options: object) {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  await page.goto(`file://${TEMPLATE}`);
  await page.evaluate((o) => (window as any).setup(o), { w, h, ...options });
  return page;
}

async function video(browser: Browser, tmp: string, lines: string[], scene: string, brand: Look) {
  const { starts, total } = timing(lines);
  const frames = Math.round(total * FPS);
  const name = (i: number) => path.join(tmp, `${String(i).padStart(5, "0")}.jpg`);
  await Promise.all(Array.from({ length: PAGES }, async (_, k) => {
    const page = await open(browser, 1080, 1920, { lines, scene, video: true, starts, total, brand });
    for (let i = k; i < frames; i += PAGES) {
      await page.evaluate((t) => (window as any).seek(t), i / FPS);
      await page.screenshot({ path: name(i), type: "jpeg", quality: 94 });
    }
  }));
  await writeFile(path.join(tmp, "music.wav"), music(total, scene));
  await exec("ffmpeg", [
    "-nostdin", "-y", "-loglevel", "error", "-framerate", String(FPS), "-i", path.join(tmp, "%05d.jpg"), "-i", path.join(tmp, "music.wav"),
    "-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p", "-c:v", "libx264", "-preset", "fast", "-crf", "19",
    "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
    "-af", "loudnorm=I=-18:TP=-2", "-ar", "44100", "-c:a", "aac", "-b:a", "160k", "-t", total.toFixed(3), "-movflags", "+faststart", path.join(tmp, "out.mp4"),
  ]);
  // The poster shows the hook once it has fully arrived.
  return { mp4: path.join(tmp, "out.mp4"), jpg: name(Math.min(frames - 1, Math.round(1.6 * FPS))) };
}

async function render(slug: string, id: string, lines: string[], scene: string, isVideo: boolean, look?: Brand) {
  const brand = await prepare(look);
  const dir = path.join(DATA_DIR, "media", slug);
  await mkdir(dir, { recursive: true });
  // Beside the target, so the final rename stays on one disk.
  const tmp = await mkdtemp(path.join(dir, ".tmp-"));
  let browser: Browser | undefined;
  try {
    browser = await chromium.launch();
    if (isVideo) {
      const v = await video(browser, tmp, lines, scene, brand);
      await rename(v.mp4, path.join(dir, `${id}.mp4`));
      await rename(v.jpg, path.join(dir, `${id}.jpg`));
      return [`${id}.mp4`, `${id}.jpg`];
    }
    const page = await open(browser, 1080, 1350, { lines, scene, video: false, brand });
    const names: string[] = [];
    for (let i = 0; i < lines.length; i++) {
      const name = `${id}-${i + 1}.png`;
      await page.evaluate((s) => (window as any).seek(0, s), i);
      await page.screenshot({ path: path.join(tmp, name) });
      await rename(path.join(tmp, name), path.join(dir, name));
      names.push(name);
    }
    return names;
  } finally {
    await browser?.close();
    await rm(tmp, { recursive: true, force: true });
  }
}

let queue: Promise<unknown> = Promise.resolve();

export async function renderMedia(slug: string, id: string, lines: string[], scene: string, isVideo: boolean, brand?: Brand): Promise<string[]> {
  if (![slug, id].every((x) => /^[a-z0-9-]+$/.test(x))) throw new Error("Invalid media name");
  const clean = lines.map((l) => l.trim()).filter(Boolean);
  if (!clean.length || clean.length > 10) throw new Error("Media needs 1 to 10 lines of text");
  const work = () => render(slug, id, clean, scene, isVideo, brand);
  if (!isVideo) return work();
  const next = queue.then(work, work); // one video at a time
  queue = next.catch(() => {});
  return next;
}
