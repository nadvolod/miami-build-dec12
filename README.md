# Hire Barker

A marketing team for a small business, made of AI agents. Enter a website, and the team researches the market, writes a strategy, plans a week of actions, carries them out, reads the results, and plans a better week.

Built at the Claude Community x Tavily Build Day in Miami, December 12, 2026.

## The team

| Agent | Job |
| --- | --- |
| Researcher | Reads the website, competitors, customer complaints and this week's trends with Tavily |
| Designer | Builds the brand from a look at the website: colours, font, logo and voice. Your own style guide wins |
| Strategist | Chooses who to win first and plans the week |
| Creators | Make each action, all working at the same time |
| Fact checker | Checks every claim against the website. It did not write the content |
| Analyst | Reads the results and decides what to keep, test and change |

You approve the strategy and each week's plan. **Autopilot** skips those approvals, but still stops when a fact check fails twice.

## Weekly actions

| Action | Who finishes it |
| --- | --- |
| Funny Reel, Value Reel, Trending Topic Reel, Crazy Viral Content (a Reel or carousel), Instagram Post, Follow 10 people, Comment on 10 posts | Meta Muse, from an open GitHub pull request. The app follows it until Muse closes it |
| Blog Post | GitHub Pages, as soon as you approve |
| Email, Reddit Post | You, with everything prepared |

Muse follows and comments on at most two each a day, because Instagram can restrict accounts that do it in bulk. The lists are public in the pull request. To add an action, add one entry to [`src/actions.ts`](./src/actions.ts).

## Run it

You need Node 22, ffmpeg, and these two keys in `.env.local`:

```
ANTHROPIC_API_KEY=
TAVILY_API_KEY=
```

```
npm install
npx playwright install chromium
npm start
```

Open http://localhost:4321. Enter a website to start a campaign. **Demo mode** on the home screen opens a campaign you already have: set `DEMO_CAMPAIGN` in `.env.local` to its name in the address bar.

## Optional connections

For narrated Reels, add `OPENAI_API_KEY` to `.env.local` and restart. One AI voice reads each Reel in a single take, and the pictures follow the words. Without the key, Reels have captions and music.

Press **Connect** on a number in the app to link Google Analytics or Stripe. Meta Muse reports Instagram followers and post views in each week's pull request, so there is nothing to connect. Each one is tested before it is saved, and read-only access is enough. If a business already prints its new users and MRR in a GitHub Actions log, the app can read them there instead (see `src/totals.ts`). A connection belongs to one website: every campaign for that website shares it, and no other business sees it. The keys stay on this computer, in `data/accounts/`. Anything missing is shown as "Not connected", never as zero.

Press **Connect Google Sheet** and paste a link to have the app keep a Sheet up to date. It writes through the Google Sheets connector of your Claude account, so you need [Claude Code](https://claude.com/claude-code) signed in and that connector added. The app does not read changes back; to edit what the team uses, edit the Excel file.

Publishing is set in `.env.local`:

| Setting | What it adds |
| --- | --- |
| `GITHUB_REPO=owner/name` | Lets a business publish, once you press **Turn on publishing** in its plan. Needs the `gh` CLI signed in, and GitHub Pages serving `/docs` on `main` |

For Meta Muse, paste the prompt in [`MUSE.md`](./MUSE.md) once.

## Where things live

Each campaign is one Excel file, `data/<name>.xlsx`. It is the database: edit a cell, and the team uses your edit at the next step. It stays on your computer. Only approved content is published.
