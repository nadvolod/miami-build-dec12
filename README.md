<p align="center">
  <img src="docs/readme/hero.svg" width="100%" alt="Hire Barker. A whole marketing team for your small business, starting today. Barker, a golden Pomeranian in a pink bowtie, wags their tail on a sunny hill.">
</p>

<p align="center">
  <b>Give Barker your website. Get a week of finished, fact-checked marketing. Say yes.</b>
</p>

<p align="center">
  <a href="https://hire-barker.vercel.app"><img src="docs/readme/live.svg" width="260" alt="See it live at hire-barker.vercel.app"></a><br>
  <sub>Click around a finished, simulated campaign. Nothing to install, no sign-up.</sub>
</p>

<p align="center">
  <a href="#see-it-work">Watch the video</a> &nbsp;·&nbsp;
  <a href="#the-solution">How it works</a> &nbsp;·&nbsp;
  <a href="#run-it">Run it</a> &nbsp;·&nbsp;
  <a href="#under-the-hood">Under the hood</a>
</p>

## See it work

<p align="center">
  <a href="https://nadvolod.github.io/miami-build-dec12/watch.html"><img src="docs/readme/poster.jpg" width="100%" alt="Play the narrated tour of Hire Barker"></a>
  <br>
  <sub>A 90-second narrated tour of the real app, with sound and captions. The results it shows are simulated. <a href="https://nadvolod.github.io/miami-build-dec12/watch.html">Press play</a>, or <a href="https://hire-barker.vercel.app">explore the live demo</a>.</sub>
</p>

## The problem

<img src="docs/readme/problem.svg" width="100%" alt="You closed up. Marketing is still open. A to-do list keeps growing in the night sky: post on Instagram, write the blog, film a Reel, send the email, reply to comments, check the numbers.">

You run the business all day. Then you are supposed to become a researcher, a strategist, a writer, a video editor and an analyst.

Most AI tools hand you one more thing to do: a blank box that waits for the right question. You still have to know **what** to make, **who** it is for, whether it is **true**, and whether it **worked**.

## Who we help

People who run a small business and do the marketing themselves.

<table>
  <tr>
    <td width="33%" valign="top"><h3>The local shop</h3>Cafés, salons, gyms and studios that need people through the door, not a marketing course.</td>
    <td width="33%" valign="top"><h3>The solo founder</h3>A good product, a quiet signup page, and no time to post about it.</td>
    <td width="33%" valign="top"><h3>The tiny team</h3>Everyone already has two jobs. Marketing should not be the third.</td>
  </tr>
</table>

## The solution

A team of AI agents that does the whole job, every week, and brings it to you for a yes.

<img src="docs/readme/loop.svg" width="100%" alt="A week in six steps: research, plan, create, fact check, you say yes, learn. Then around again.">

<table>
  <tr><th align="left">Who</th><th align="left">What they do for you</th></tr>
  <tr><td><b>Researcher</b></td><td>Reads your website, competitors, customer complaints and this week's trends with Tavily</td></tr>
  <tr><td><b>Designer</b></td><td>Builds your brand from a look at your website: colors, font, logo and voice. Your own style guide wins</td></tr>
  <tr><td><b>Strategist</b></td><td>Chooses who to win first and plans the week</td></tr>
  <tr><td><b>Creators</b></td><td>Make every Reel, post, blog and email, all working at the same time</td></tr>
  <tr><td><b>Fact checker</b></td><td>Checks every claim against your website. It did not write the content</td></tr>
  <tr><td><b>Analyst</b></td><td>Reads the results and decides what to keep, test and change</td></tr>
</table>

## The value

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>Finished work, not advice</h3>
      Every row is ready to open, read and use, with a target and the name of whoever finishes it.
      <br><br>
      <img src="docs/readme/plan.png" alt="A week's plan in the app: a Reel, a post, a blog, an email and more, each marked Ready, with an Approve and start button.">
    </td>
    <td width="50%" valign="top">
      <h3>Claims you can stand behind</h3>
      A separate agent checks the content against your own website. If it cannot confirm a claim, you see a warning before you approve.
      <br><br>
      <img src="docs/readme/fact-check.png" alt="A blog post in the app with its fact check: All claims match your website.">
    </td>
  </tr>
  <tr>
    <td valign="top"><h3>You stay in charge</h3>You approve the strategy and each week's plan. Busy? <b>Autopilot</b> approves for you, but still stops when a fact check fails twice.</td>
    <td valign="top"><h3>Next week learns from this one</h3>The analyst compares each action with its target, then the team keeps, tests or changes it.</td>
  </tr>
  <tr>
    <td valign="top"><h3>Honest numbers</h3>A missing number says "Not connected", never zero. Demo results are always marked "Simulated".</td>
    <td valign="top"><h3>Your work is yours</h3>Each campaign is one Excel file on your computer. Edit a cell, and the team uses your edit at the next step.</td>
  </tr>
</table>

## Run it

You need Node 22, ffmpeg, and two keys in a file called `.env.local`:

```
ANTHROPIC_API_KEY=
TAVILY_API_KEY=
```

Then:

```
npm install
npx playwright install chromium
npm start
```

Open http://localhost:4321 and enter a website.

## Under the hood

<details>
<summary><b>What gets made each week, and who finishes it</b></summary>
<br>

| Action | Who finishes it |
| --- | --- |
| Funny Reel, Value Reel, Trending Topic Reel, Crazy Viral Content (a Reel or carousel), Instagram Post, Follow 10 people, Comment on 10 posts | Meta Muse, from an open GitHub pull request. The app follows it until Muse closes it |
| Blog Post | GitHub Pages, as soon as you approve |
| Email, Reddit Post | You, with everything prepared |

Muse follows and comments on at most two each a day, because Instagram can restrict accounts that do it in bulk. The lists are public in the pull request. To add an action, add one entry to [`src/actions.ts`](./src/actions.ts).

</details>

<details>
<summary><b>Connect your numbers, a Google Sheet and publishing</b></summary>
<br>

Press **Connect** on a number in the app to link Google Analytics or Stripe. Meta Muse reports Instagram followers and post views in each week's pull request, so there is nothing to connect. Each one is tested before it is saved, and read-only access is enough. If a business already prints its new users and MRR in a GitHub Actions log, the app can read them there instead (see `src/totals.ts`). A connection belongs to one website: every campaign for that website shares it, and no other business sees it. The keys stay on this computer, in `data/accounts/`. Anything missing is shown as "Not connected", never as zero.

Press **Connect Google Sheet** and paste a link to have the app keep a Sheet up to date. It writes through the Google Sheets connector of your Claude account, so you need [Claude Code](https://claude.com/claude-code) signed in and that connector added. The app does not read changes back; to edit what the team uses, edit the Excel file.

Publishing is set in `.env.local`:

| Setting | What it adds |
| --- | --- |
| `GITHUB_REPO=owner/name` | Lets a business publish, once you press **Turn on publishing** in its plan. Needs the `gh` CLI signed in, and GitHub Pages serving `/docs` on `main` |

For Meta Muse, paste the prompt in [`MUSE.md`](./MUSE.md) once.

</details>

<details>
<summary><b>Where your data lives</b></summary>
<br>

Each campaign is one Excel file, `data/<name>.xlsx`. It is the database: edit a cell, and the team uses your edit at the next step. It stays on your computer. Only approved content is published.

</details>

<details>
<summary><b>Show a ready campaign</b></summary>
<br>

**Demo mode** on the home screen opens a campaign you already have: set `DEMO_CAMPAIGN` in `.env.local` to its name in the address bar.

</details>

---

<p align="center">
  <b>We bark. They come in.</b><br>
  <sub>Built at the Claude Community x Tavily Build Day in Miami, December 12, 2026.</sub>
</p>
