// Speaks a Reel's lines. What Note My Life's videos taught us: one continuous take in one voice, brisk like a friend showing
// you something, pictures timed to the spoken words, and a new take when a transcript does not match the script.
export type Voice = { audio: Buffer; starts: number[]; end: number };
export type Word = { word: string; start: number; end: number };

const TAKES = 4;
export const canSpeak = () => Boolean(process.env.OPENAI_API_KEY);

const instructions = (name: string) =>
  `You are a real person quickly telling a friend something worth knowing. American English. Warm, close, conversational. Not an announcer, not a teacher, not a commercial. Pace is brisk, about thirty percent faster than a careful reading. This is one continuous turn of speech: connect the sentences and glide from one into the next. Breathe only where a person would. Do not pause for long between sentences, and do not sound like separate clips placed one after another. Vary the tune a little. Most sentences fall gently. No sing song, no bright customer support lift. If a line is a joke, say it dry and let the words do the work. Say the business name, ${name}, clearly, with each word on its own. Keep the contractions.`;

async function openai(endpoint: string, body: BodyInit, type?: string) {
  const res = await fetch(`https://api.openai.com/v1/audio/${endpoint}`, {
    method: "POST", body, headers: { authorization: `Bearer ${process.env.OPENAI_API_KEY}`, ...(type ? { "content-type": type } : {}) }, signal: AbortSignal.timeout(60_000),
  });
  // The body can repeat part of the key, so report only the status.
  if (!res.ok) throw new Error(`The voice service answered ${res.status}`);
  return res;
}

const split = (text: string) => text.toLowerCase().replace(/[’']/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ").filter(Boolean);

/** When each line starts, from the words that were heard. Nothing when the take does not say the script. */
export function align(lines: string[], heard: Word[]): number[] | undefined {
  const want = lines.flatMap((l, line) => split(l).map((word) => ({ word, line })));
  const got = heard.flatMap((w) => split(w.word).map((word) => ({ word, start: w.start })));
  if (!want.length || !got.length) return;
  const best = Array.from({ length: want.length + 1 }, () => new Int32Array(got.length + 1));
  for (let i = want.length - 1; i >= 0; i--) for (let j = got.length - 1; j >= 0; j--) best[i][j] = want[i].word === got[j].word ? best[i + 1][j + 1] + 1 : Math.max(best[i + 1][j], best[i][j + 1]);
  const pairs: [number, number][] = [];
  for (let i = 0, j = 0; i < want.length && j < got.length;) {
    if (want[i].word === got[j].word) pairs.push([i++, j++]);
    else if (best[i + 1][j] >= best[i][j + 1]) i++;
    else j++;
  }
  if (pairs.length < Math.max(want.length, got.length) * 0.8) return;
  const starts: number[] = [];
  for (let line = 0; line < lines.length; line++) {
    const first = want.findIndex((w) => w.line === line);
    const size = want.filter((w) => w.line === line).length;
    const mine = pairs.filter(([i]) => want[i].line === line);
    if (!size || mine.length < size / 2) return;
    const [i, j] = mine[0];
    const at = line ? got[Math.max(0, j - (i - first))].start : 0;
    if (line && at <= starts[line - 1]) return;
    starts.push(at);
  }
  return starts;
}

/** One take of the whole script. Nothing without a key, or when no take says the words right. */
export async function narrate(lines: string[], name: string): Promise<Voice | undefined> {
  if (!canSpeak()) return;
  const script = lines.map((l) => l.trim()).filter(Boolean).map((l) => (/[.!?…:,]["”’)]?$/.test(l) ? l : `${l}.`));
  for (let take = 1; take <= TAKES; take++) {
    const speech = await openai("speech", JSON.stringify({ model: "gpt-4o-mini-tts", voice: "marin", input: script.join(" "), instructions: instructions(name), response_format: "mp3" }), "application/json");
    const audio = Buffer.from(await speech.arrayBuffer());
    const form = new FormData();
    form.set("file", new Blob([audio], { type: "audio/mpeg" }), "take.mp3");
    form.set("model", "whisper-1");
    form.set("response_format", "verbose_json");
    form.append("timestamp_granularities[]", "word");
    const { words = [] } = (await (await openai("transcriptions", form)).json()) as { words?: Word[] };
    const starts = align(script, words);
    if (starts) return { audio, starts, end: words.at(-1)!.end };
    console.error(`voice: take ${take} did not match the script`);
  }
}
