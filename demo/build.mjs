// Builds the public, view-only demo: the app's own page, with a saved campaign in place of the server.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const out = "demo/dist";
const slug = "note-my-life";
const campaign = JSON.stringify(JSON.parse(readFileSync("demo/campaign.json", "utf8")));

const style = `<style>
#auto,#f,#past,#gs,#gn,.more>p:nth-child(3),#xl,[data-a=connect],[data-a=ask],[data-a=revise],[data-a=change],[data-a=done],[data-a=styleAdd]{display:none!important}
.view{background:var(--ink);color:var(--bg);text-align:center;padding:10px 16px;font-size:15px}
.view a,.go2 a:not(.b){text-underline-offset:3px}.go2{display:flex;flex-wrap:wrap;gap:12px;margin-top:20px}
</style>`;
const bar = `<p class="view">View-only demo with simulated results. <a href="https://github.com/nadvolod/miami-build-dec12#run-it">Run Hire Barker yourself</a></p>`;
const links = `<div class="go2"><a class="b go" href="#${slug}">Open the demo</a><a class="b" href="watch.html">Watch the video</a></div>`;
// "<" is escaped so that no text in the campaign can end the script.
const shim = `<script>{
const saved=${JSON.stringify(campaign).replace(/</g, "\\u003c")},home=${JSON.stringify(JSON.stringify({ campaigns: [], demo: { slug, name: "Note My Life" } }))};
const real=fetch;
window.fetch=async(u,o)=>{
  const p=String(u);
  if(!p.startsWith('/api'))return real(u,o);
  const send=(t,status=200)=>new Response(t,{status,headers:{'content-type':'application/json'}});
  if(o?.method=='POST')return send('{"error":"This demo is view-only. Run Hire Barker yourself to use it."}',403);
  return p=='/api'?send(home):p=='/api/${slug}'?send(saved):send('{"error":"This demo has one campaign."}',404);
};
}</script>`;

let page = readFileSync("public/index.html", "utf8");
const put = (find, text) => {
  if (page.split(find).length !== 2) throw new Error(`The app's page changed. Expected one: ${find}`);
  page = page.replace(find, () => text);
};
put("</head>", `<meta name="description" content="A marketing team for your small business, made of AI agents. See a simulated campaign.">${style}</head>`);
put("<body>", `<body>${bar}`);
put('<a id="demo" hidden></a>', `<a id="demo" hidden></a>${links}`);
put("<b>Demo mode</b>", "<b>See a finished campaign</b>");
put("already set up with its own accounts", "two weeks of marketing, already finished");
put("<script>{", `${shim}<script>{`);

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
writeFileSync(`${out}/index.html`, page);
cpSync("demo/media", `${out}/media`, { recursive: true });
cpSync("docs/watch.html", `${out}/watch.html`);
cpSync("docs/readme", `${out}/readme`, { recursive: true });
