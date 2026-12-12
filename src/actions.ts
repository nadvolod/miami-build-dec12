// The weekly actions. To add one, add an entry here: what Claude returns, who does it, how it is measured.
import { z } from "zod";

export const SCENES = ["sunrise", "night", "coral", "teal", "gold", "dusk", "bold"] as const;
const visual = (min: string, scenes: readonly string[] = SCENES) =>
  z.object({
    scene: z.enum(scenes as [string, ...string[]]).describe("Background mood. bold is loud type on solid colour; the others are calm landscapes"),
    lines: z.array(z.string()).describe(`${min}. Each line at most 9 words, read in under 3 seconds`),
    caption: z.string(),
    alt: z.string().describe("Describes the visual for someone who cannot see it"),
  });
const list = (what: string) => z.object({ items: z.array(z.object({ url: z.string(), who: z.string(), text: z.string().describe(what) })) });

type Def = {
  key: string;
  name: string;
  doneBy: "Meta Muse" | "GitHub" | "Email" | "You";
  unit: "views" | "visits" | "people" | "posts";
  source: string; // utm_source
  brief: string;
  schema: z.ZodType;
  text: (d: any) => string; // what a person reads and the fact checker checks
  find?: "people" | "posts"; // needs real links from Tavily first
};
const visualText = (d: any) => `${d.lines.map((l: string, i: number) => `${i + 1}. ${l}`).join("\n")}\n\nCaption: ${d.caption}`;
const listText = (d: any) => d.items.map((x: any) => `${x.who}\n${x.url}\n${x.text}`).join("\n\n");

// The pattern behind creators who post for attention every day, as public breakdowns describe it. The pattern only: no one's words or likeness.
const REEL = "Write 5 to 7 lines, shown one at a time and understood with the sound off. A narrator also reads every line aloud in one take, so write the way people talk. Line 1 is the hook: something a stranger recognises in one second, or a blunt claim or command, not an introduction. Talk straight to one person, in short spoken sentences, with one idea, real numbers where a fact has them, and a warm push at the end worth sending to a friend. Do not name, quote or imitate a real person, and do not swear. The last line names the business. The caption is under 60 words, opens with a line that stands alone, says 'Link in bio', has no web address, and ends with 3 to 5 hashtags.";
const reel = (scenes: readonly string[]) => ({ doneBy: "Meta Muse", unit: "views", source: "instagram", schema: visual("5 to 7 lines", scenes), text: visualText }) as const;

export const ACTIONS: Def[] = [
  {
    key: "funny", name: "Funny Reel", ...reel(["bold"]),
    brief: `Make them laugh, then nod. Take one small, real habit of this audience and exaggerate it until it is absurd, with a turn they do not see coming. The joke is on the situation or on us, never on a customer or a group of people. The business appears only in the last line. ${REEL}`,
  },
  {
    key: "value", name: "Value Reel", ...reel(SCENES),
    brief: `Teach one thing they can use today, even if they never buy. Line 1 promises the result, the next lines are the steps, concrete enough to follow. No pitch before the last line. ${REEL}`,
  },
  {
    key: "trending", name: "Trending Topic Reel", ...reel(SCENES),
    brief: `Join the trend in inspiredBy, as its source in <trends> describes it, and give it this audience's point of view. Someone who knows the trend must recognise it from line 1. Say nothing about the trend that its source does not say. If inspiredBy is empty, take a question this audience is asking now and do not call it a trend. ${REEL}`,
  },
  {
    key: "wild", name: "Crazy Viral Content", doneBy: "Meta Muse", unit: "views", source: "instagram",
    brief: `Make the piece nobody else in this market would dare to post, yet still about this audience's life. Choose a Reel or a carousel, whichever makes the idea stronger, and use a form the other posts this week do not use: a fake argument, a ranking, a confession box, a warning label, a countdown, a letter. Strange is good. Misleading, mean or shocking for its own sake is not. ${REEL}`,
    schema: visual("5 to 7 lines or slides", ["bold"]).extend({ format: z.enum(["reel", "carousel"]) }), text: visualText,
  },
  {
    key: "post", name: "Instagram Post", doneBy: "Meta Muse", unit: "views", source: "instagram",
    brief: "Write 3 to 5 carousel slides, one line each. Slide 1 must make someone stop. The caption is under 80 words, says 'Link in bio', has no web address, and ends with 3 to 5 hashtags.",
    schema: visual("3 to 5 slides"), text: visualText,
  },
  {
    key: "blog", name: "Blog Post", doneBy: "GitHub", unit: "visits", source: "blog",
    brief: "Write a 400 to 600 word article in Markdown without the title. Answer the question in the first two sentences. Use short sections. Put {{link}} once, as a Markdown link near the end.",
    schema: z.object({ title: z.string(), markdown: z.string() }), text: (d) => `${d.title}\n\n${d.markdown}`,
  },
  {
    key: "email", name: "Email", doneBy: "Email", unit: "visits", source: "email",
    brief: "Write an email under 130 words in plain text to people who already agreed to hear from the business. One idea, one question or request. Put {{link}} once on its own line.",
    schema: z.object({ subject: z.string(), body: z.string() }), text: (d) => `Subject: ${d.subject}\n\n${d.body}`,
  },
  {
    key: "reddit", name: "Reddit Post", doneBy: "You", unit: "visits", source: "reddit",
    brief: "Pick one real subreddit where the question is welcome. Start a genuine discussion the community would value even if the business did not exist. No links, no pitch. Do not invent personal experiences for the owner: ask, or share an observation. End with one honest line saying the writer works on this business.",
    schema: z.object({ subreddit: z.string().describe("Without r/"), title: z.string(), body: z.string() }), text: (d) => `r/${d.subreddit}\n${d.title}\n\n${d.body}`,
  },
  {
    key: "follow", name: "Follow 10 people", doneBy: "Meta Muse", unit: "people", source: "instagram", find: "people",
    brief: "Choose up to 10 accounts from <found> that this audience is likely to follow. Use only people or creators that appear there, with the exact url given. Skip direct competitors, private individuals who are not creators, and anyone whose page does not clearly fit.",
    schema: list("One sentence on why this account fits"), text: listText,
  },
  {
    key: "comment", name: "Comment on 10 posts", doneBy: "Meta Muse", unit: "posts", source: "instagram", find: "posts",
    brief: "Choose up to 10 posts from <found>, with the exact url given. For each, draft a comment of one or two sentences that responds to something specific in that post. Never mention the business or add a link. Do not invent personal experiences. Skip posts about grief, health or politics.",
    schema: list("The comment, ready to post"), text: listText,
  },
];
// Weeks planned before the four formats still have this one.
const RETIRED: Def[] = [{ key: "reel", name: "Instagram Reel", ...reel(SCENES), brief: REEL }];
export const actionByName = (name: unknown) => [...ACTIONS, ...RETIRED].find((a) => a.name === name)!;
/** Only the wild one chooses its format. The carousel is the one other action with pictures. */
export const isReel = (name: unknown, draft: { format?: string }) => (draft.format ? draft.format === "reel" : name !== "Instagram Post");
