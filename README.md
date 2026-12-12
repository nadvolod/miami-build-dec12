# Main Street CMO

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
| Instagram Reel, Instagram Post, Follow 10 people, Comment on 10 posts | Meta Muse, from an open GitHub pull request. The app follows it until Muse closes it |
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

Open http://localhost:4321. Choose **Demo mode** to see two weeks without waiting. Its results are simulated and labelled that way.

## Optional connections

Anything missing is shown as "not connected", never as zero.

| Setting | What it adds |
| --- | --- |
| `GITHUB_REPO=owner/name` | Publishing. Needs the `gh` CLI signed in, and GitHub Pages serving `/docs` on `main` |
| `GA4_PROPERTY_ID` | Visits and signups. Also run `gcloud auth application-default login --scopes=https://www.googleapis.com/auth/analytics.readonly,https://www.googleapis.com/auth/cloud-platform` |
| `INSTAGRAM_ACCESS_TOKEN` | Views for each post |
| `STRIPE_RESTRICTED_KEY` | Trials and MRR. Use a restricted key that can only read subscriptions |

For Meta Muse, paste the prompt in [`MUSE.md`](./MUSE.md) once.

## Where things live

Each campaign is one Excel file, `data/<name>.xlsx`. It is the database: edit a cell, and the team uses your edit at the next step. It stays on your computer. Only approved content is published.
