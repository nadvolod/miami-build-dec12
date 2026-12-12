// Draws a Reel (MP4 and poster) or carousel slides (PNG) from lines of text.
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { chromium, type Browser } from "playwright";
import { DATA_DIR } from "./store.ts";
import type { Voice } from "./voice.ts";

const exec = promisify(execFile);
const TEMPLATE = fileURLToPath(new URL("./media.html", import.meta.url));
const FPS = 24;
const PAGES = 5;
const RATE = 44_100;
const BEAT = 11 / FPS; // the bold scene cuts on the beat: about 131 a minute, and always on a whole frame

/** How a business looks: #rrggbb colours, the font family on its website, and a path to a local logo file. */
export type Brand = { background: string; text: string; accent: string; secondary: string; font: string; logo?: string };

const fonts = new Map<string, string>();
/** The bold font file from Google Fonts as a data URL, or nothing when it is unknown there or we are offline. */
async function fontData(name: string, heavy = false) {
  const key = heavy ? `${name} heavy` : name;
  if (fonts.has(key)) return fonts.get(key);
  const signal = AbortSignal.timeout(4000);
  for (const weight of [...(heavy ? [":wght@900", ":wght@800"] : []), ":wght@700", ""]) {
    try {
      const css = await fetch(`https://fonts.googleapis.com/css2?family=${encodeURIComponent(name)}${weight}`, { signal });
      if (!css.ok) continue;
      const url = /url\((https:\/\/fonts\.gstatic\.com\/[^)\s]+)\)/.exec(await css.text())?.[1];
      const file = url && (await fetch(url, { signal }));
      if (!file || !file.ok) continue;
      const data = `data:font/ttf;base64,${Buffer.from(await file.arrayBuffer()).toString("base64")}`;
      fonts.set(key, data);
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
async function prepare(brand: Brand | undefined, heavy = false) {
  if (!brand) return;
  const colour = (c: unknown) => (/^#[0-9a-f]{6}$/i.test(String(c)) ? String(c).toLowerCase() : undefined);
  const [background, text, accent, secondary] = [brand.background, brand.text, brand.accent, brand.secondary].map(colour);
  if (!background && !accent && !secondary) return;
  const name = String(brand.font ?? "").trim();
  const font = /^[A-Za-z0-9][A-Za-z0-9 -]{0,59}$/.test(name) ? name : undefined;
  const [fontFile, logo] = await Promise.all([font && fontData(font, heavy), brand.logo && logoData(brand.logo)]);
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

/** The bold scene is quicker: every line starts on a beat. 15 to 25 seconds, or 9 to 15 for up to three lines. */
export function boldTiming(lines: string[]) {
  const beats = lines.map((l, i) => Math.max(4, Math.ceil(Math.min(14, l.trim().split(/\s+/).length) * 0.5) + 3) + (i === lines.length - 1 ? 2 : 0));
  const sum = () => beats.reduce((a, b) => a + b, 0);
  const [min, max] = (lines.length <= 3 ? [9.2, 14.8] : [15.2, 24.8]).map((s) => s / BEAT);
  for (let i = 0; sum() < min; i++) beats[i % beats.length]++;
  while (sum() > max) beats[beats.indexOf(Math.max(...beats))]--;
  let at = 0;
  const starts = beats.map((b) => ((at += b) - b) * BEAT);
  return { starts, total: at * BEAT };
}

/** With a narrator, every line appears as it is spoken. The bold scene still ends on a whole beat. */
export function spokenTiming({ starts, end }: Pick<Voice, "starts" | "end">, bold: boolean) {
  const total = end + 1.2;
  return { starts, total: bold ? Math.ceil(total / BEAT) * BEAT : total };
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
  return encode(left, right, total, 0.8, 1.8);
}

/** Original beat for the bold scene: kick, clap, hats and a bass line, all made from sine waves and noise. */
function beat(total: number, starts: number[]): Buffer {
  const n = Math.round(total * RATE);
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  let seed = 7;
  const noise = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 31) - 1;
  const add = (beats: number, len: number, pan: number, sound: (s: number) => number) => {
    const from = Math.round(beats * BEAT * RATE);
    for (let i = from; i < Math.min(n, from + len * RATE); i++) {
      const s = (i - from) / RATE;
      const v = sound(s) * Math.min(1, s / 0.001) * Math.min(1, (len - s) / 0.01);
      left[i] += v * (1 - pan);
      right[i] += v * (1 + pan);
    }
  };
  const kick = (at: number, g: number) => add(at, 0.3, 0, (s) => g * Math.sin(2 * Math.PI * (48 * s + 5.5 * (1 - Math.exp(-s * 32)))) * Math.exp(-s * 9));
  const hiss = (at: number, len: number, g: number, decay: number, pan: number) => {
    let last = 0;
    add(at, len, pan, (s) => { const x = noise(); const v = x - last; last = x; return g * v * Math.exp(-s * decay); });
  };
  const clap = (at: number) => {
    for (const d of [0, 0.024, 0.05]) hiss(at + d, 0.16, 0.1, d === 0.05 ? 22 : 70, 0.1);
    add(at, 0.13, 0, (s) => 0.16 * Math.sin(2 * Math.PI * 190 * s) * Math.exp(-s * 28));
  };
  const hz = (note: number) => 440 * 2 ** ((note - 69) / 12);
  const bass = (at: number, len: number, note: number) => add(at, len, 0, (s) => {
    const p = 2 * Math.PI * hz(note) * s;
    const bite = Math.exp(-s * 7);
    return 0.2 * Math.tanh(1.6 * (Math.sin(p) + bite * (0.6 * Math.sin(2 * p) + 0.4 * Math.sin(3 * p) + 0.25 * Math.sin(5 * p)))) * Math.exp(-s * 1.8);
  });
  const stab = (at: number, root: number) => [0, 3, 7, 10].forEach((c, k) => add(at, 0.22, (k - 1.5) * 0.35, (s) => {
    const p = 2 * Math.PI * hz(root + 24 + c) * s;
    return 0.035 * (Math.sin(p) + 0.5 * Math.sin(2 * p) + 0.3 * Math.sin(3 * p)) * Math.exp(-s * 13);
  }));
  const count = Math.round(total / BEAT);
  const riff = [[0, 0], [0.75, 0], [1.5, 12], [2.5, 0], [3, 3], [3.5, 5]];
  for (let bar = 0; bar * 4 < count - 1; bar++) {
    const root = 33 + [0, 0, 3, -2][bar % 4];
    const at = bar * 4;
    const put = (b: number, play: (b: number) => void) => { if (at + b < count - 1) play(at + b); };
    for (const b of bar % 2 ? [0, 1.5, 2, 2.75] : [0, 1.5, 2.5]) put(b, (x) => kick(x, 0.62));
    for (const b of bar % 4 === 3 ? [1, 3, 3.5, 3.75] : [1, 3]) put(b, clap);
    for (let k = 0; k < 16; k++) put(k / 4, (x) => hiss(x, k % 4 === 2 ? 0.12 : 0.05, k % 4 === 2 ? 0.07 : k % 2 ? 0.022 : 0.04, k % 4 === 2 ? 26 : 80, k % 2 ? 0.35 : -0.25));
    for (const [b, up] of riff) put(b, (x) => bass(x, 0.3, root + up));
    if (bar) for (const b of [0.5, 2.25]) put(b, (x) => stab(x, root));
  }
  // Each cut lands with a splash, and the last beat is one clean hit.
  for (const s of starts) hiss(s / BEAT, 0.5, 0.06, 9, -0.1);
  kick(count - 1, 0.62);
  bass(count - 1, 0.44, 33);
  return encode(left, right, total, 0.005, 0.1);
}

function encode(left: Float32Array, right: Float32Array, total: number, fadeIn: number, fadeOut: number): Buffer {
  const n = left.length;
  const wav = Buffer.alloc(44 + n * 4);
  wav.write("RIFF", 0); wav.writeUInt32LE(36 + n * 4, 4); wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(2, 22); wav.writeUInt32LE(RATE, 24);
  wav.writeUInt32LE(RATE * 4, 28); wav.writeUInt16LE(4, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const fade = Math.min(1, t / fadeIn) * Math.min(1, (total - t) / fadeOut);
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

async function video(browser: Browser, tmp: string, lines: string[], scene: string, brand: Look, voice?: Voice) {
  const bold = scene === "bold";
  const { starts, total } = voice ? spokenTiming(voice, bold) : bold ? boldTiming(lines) : timing(lines);
  const frames = Math.round(total * FPS);
  const name = (i: number) => path.join(tmp, `${String(i).padStart(5, "0")}.jpg`);
  await Promise.all(Array.from({ length: PAGES }, async (_, k) => {
    const page = await open(browser, 1080, 1920, { lines, scene, video: true, starts, total, brand, beat: BEAT });
    for (let i = k; i < frames; i += PAGES) {
      await page.evaluate((t) => (window as any).seek(t), i / FPS);
      await page.screenshot({ path: name(i), type: "jpeg", quality: 94 });
    }
  }));
  await writeFile(path.join(tmp, "music.wav"), bold ? beat(total, starts) : music(total, scene));
  if (voice) await writeFile(path.join(tmp, "voice.mp3"), voice.audio);
  // The music sits about 19 dB under the voice, which keeps every word clear on a phone.
  const sound = voice
    ? ["-filter_complex", "[1:a]loudnorm=I=-33:TP=-9,aresample=44100[m];[2:a]loudnorm=I=-16:TP=-2,aresample=44100,pan=stereo|c0=c0|c1=c0,apad[v];[v][m]amix=inputs=2:duration=shortest:normalize=0[a]", "-map", "0:v", "-map", "[a]"]
    : ["-af", bold ? "loudnorm=I=-15:TP=-2" : "loudnorm=I=-18:TP=-2"];
  await exec("ffmpeg", [
    "-nostdin", "-y", "-loglevel", "error", "-framerate", String(FPS), "-i", path.join(tmp, "%05d.jpg"), "-i", path.join(tmp, "music.wav"), ...(voice ? ["-i", path.join(tmp, "voice.mp3")] : []),
    "-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p", "-c:v", "libx264", "-preset", "fast", "-crf", "19",
    "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
    ...sound, "-ar", "44100", "-c:a", "aac", "-b:a", "160k", "-t", total.toFixed(3), "-movflags", "+faststart", path.join(tmp, "out.mp4"),
  ]);
  // The poster shows the hook once it has fully arrived.
  const poster = bold ? (starts[1] ?? total) - 0.1 : 1.6;
  return { mp4: path.join(tmp, "out.mp4"), jpg: name(Math.min(frames - 1, Math.round(poster * FPS))) };
}

async function render(slug: string, id: string, lines: string[], scene: string, isVideo: boolean, look?: Brand, voice?: Voice) {
  const brand = await prepare(look, scene === "bold");
  const dir = path.join(DATA_DIR, "media", slug);
  await mkdir(dir, { recursive: true });
  // Beside the target, so the final rename stays on one disk.
  const tmp = await mkdtemp(path.join(dir, ".tmp-"));
  let browser: Browser | undefined;
  try {
    browser = await chromium.launch();
    if (isVideo) {
      const v = await video(browser, tmp, lines, scene, brand, voice);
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

export async function renderMedia(slug: string, id: string, lines: string[], scene: string, isVideo: boolean, brand?: Brand, voice?: Voice): Promise<string[]> {
  if (![slug, id].every((x) => /^[a-z0-9-]+$/.test(x))) throw new Error("Invalid media name");
  const clean = lines.map((l) => l.trim()).filter(Boolean);
  if (!clean.length || clean.length > 10) throw new Error("Media needs 1 to 10 lines of text");
  const work = () => render(slug, id, clean, scene, isVideo, brand, voice);
  if (!isVideo) return work();
  const next = queue.then(work, work); // one video at a time
  queue = next.catch(() => {});
  return next;
}
