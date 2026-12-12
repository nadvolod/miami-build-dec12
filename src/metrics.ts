// Results come from the business's own accounts. A source without access is recorded as "not connected", never as zero.
import { actionByName } from "./actions.ts";
import { accounts, analyticsReport, connections, json, type Accounts } from "./connect.ts";
import { readTotals } from "./totals.ts";
import { approvalOf, brief, DEMO_WEEKS, isDemo, load, update, type Campaign, type Row } from "./store.ts";

type Pulled = { metrics: [metric: string, value: number][]; perAction?: Record<string, number> };

/** Visits where someone stayed or looked around. Plain sessions also count robots and automated tests. */
const VISITS = [{ name: "engagedSessions" }];
/** Signups are the website's own signup event. Without one they stay unknown: other key events are not signups. */
const signupFilter = (a: Accounts) => ({ filter: { fieldName: "eventName", stringFilter: { value: a.signupEvent! } } });

async function analytics(a: Accounts, slug: string, week: number, since: Date): Promise<Pulled> {
  const campaign = { filter: { fieldName: "sessionCampaignName", stringFilter: { value: `${slug}-w${week}` } } };
  const common = { dateRanges: [{ startDate: since.toISOString().slice(0, 10), endDate: "today" }], dimensions: [{ name: "sessionManualAdContent" }] };
  const [visits, signups] = await Promise.all([
    analyticsReport(a, { ...common, metrics: VISITS, dimensionFilter: campaign }),
    a.signupEvent ? analyticsReport(a, { ...common, metrics: [{ name: "eventCount" }], dimensionFilter: { andGroup: { expressions: [campaign, signupFilter(a)] } } }) : undefined,
  ]);
  const rows = (report: any): [string, number][] => (report.rows ?? []).map((r: any) => [r.dimensionValues[0].value, Number(r.metricValues[0].value)]);
  const total = (report: any) => rows(report).reduce((n, r) => n + r[1], 0);
  return { metrics: [["visits", total(visits)], ...(signups ? [["signups", total(signups)] as [string, number]] : [])], perAction: Object.fromEntries(rows(visits)) };
}

const MONTHLY: Record<string, number> = { day: 365 / 12, week: 52 / 12, month: 1, year: 1 / 12 };
/** Monthly recurring revenue in dollars at a moment: paying subscriptions only, before discounts. A free trial counts once it ends. */
export function mrrAt(subs: any[], time: number) {
  const t = time / 1000;
  const paying = subs.filter((s) => s.currency === "usd" && (s.trial_end ?? s.start_date) <= t && !(s.ended_at && s.ended_at <= t) && !["incomplete", "incomplete_expired", "unpaid", "paused"].includes(s.status));
  const cents = paying.flatMap((s) => s.items.data).reduce((n, i) => {
    const every = i.price.recurring;
    return n + (every ? ((i.price.unit_amount ?? 0) * (i.quantity ?? 1) * MONTHLY[every.interval]) / every.interval_count : 0);
  }, 0);
  return Math.round(cents) / 100;
}

async function subscriptions(a: Accounts) {
  const headers = { authorization: `Bearer ${a.stripeKey}` };
  const rows: any[] = [];
  for (let after = ""; ; ) {
    const page = await json(`https://api.stripe.com/v1/subscriptions?status=all&limit=100${after}`, { headers });
    rows.push(...page.data);
    if (!page.has_more) return rows;
    after = `&starting_after=${page.data.at(-1).id}`;
  }
}

async function stripe(a: Accounts, since: Date): Promise<Pulled> {
  const subs = await subscriptions(a);
  const trials = subs.filter((s) => s.trial_start && s.created * 1000 >= since.getTime()).length;
  return { metrics: [["trials", trials], ["new MRR", Math.round((mrrAt(subs, Date.now()) - mrrAt(subs, since.getTime())) * 100) / 100]] };
}

const SOURCES = { instagram: "Instagram", analytics: "Google Analytics", stripe: "Stripe" } as const;
const METRICS = { instagram: ["views"], analytics: ["visits", "signups"], stripe: ["trials", "new MRR"] } as const;

const between = (a: number, b: number) => a + Math.random() * (b - a);
/** Demo numbers. Only actions that were really carried out get a result. */
function simulate(actions: Row[]): Record<keyof typeof SOURCES, Pulled> {
  const perAction: Record<string, number> = {};
  for (const a of actions) if (!["yours", "flagged"].includes(String(a.status))) perAction[String(a.id)] = Math.round(Number(a.target) * between(0.4, 1.8));
  const sum = (unit: string) => actions.filter((a) => a.unit === unit).reduce((n, a) => n + (perAction[String(a.id)] ?? 0), 0);
  const visits = sum("visits") + Math.round(sum("views") * 0.02);
  const signups = Math.round(visits * between(0.06, 0.12));
  return {
    instagram: { metrics: [["views", sum("views")]], perAction },
    analytics: { metrics: [["visits", visits], ["signups", signups]], perAction },
    stripe: { metrics: [["trials", Math.round(signups * 0.35)], ["new MRR", 0]] },
  };
}

const DAY = 864e5;
const WEEKS = 8;
export const BUSINESS = [["visits", "analytics"], ["signups", "analytics"], ["trials", "stripe"], ["mrr", "stripe"], ["followers", "instagram"]] as const;
const day = (t: number) => new Date(t).toISOString().slice(0, 10);

/** How the whole business is doing, in 7-day weeks that end today. */
export async function pullBusiness(slug: string, newWeek = false) {
  const c = await load(slug);
  if (isDemo(c)) {
    if (c.Business.length && !newWeek) return;
    const start = { visits: 280, signups: 12, trials: 4, mrr: 340, followers: 190 };
    const rows: Row[] = [];
    for (const [metric, key] of BUSINESS) {
      const old = c.Business.filter((b) => b.metric === metric);
      let value = old.length ? Number(old.at(-1)!.value) : start[metric];
      let end = old.length ? Date.parse(String(old.at(-1)!.weekEnding)) : Date.now() - (WEEKS + DEMO_WEEKS) * 7 * DAY; // the last demo week ends today
      for (let i = old.length ? WEEKS - 1 : 0; i < WEEKS; i++) {
        end += 7 * DAY;
        value = Math.max(1, Math.round(value * (metric === "followers" ? between(1.02, 1.08) : between(0.96, 1.16))));
        rows.push({ weekEnding: day(end), metric, source: SOURCES[key], value, note: "simulated" });
      }
    }
    return void (await update(slug, (x) => void x.Business.push(...rows)));
  }

  const a = accounts(brief(c).website), on = connections(brief(c).website);
  const now = Date.now();
  const since = new Date(now - (WEEKS * 7 - 1) * DAY);
  const ends = Array.from({ length: WEEKS }, (_, i) => day(now - (WEEKS - 1 - i) * 7 * DAY));
  const bucket = (date: string) => ends.findIndex((e) => date <= e);
  const series = () => Array<number>(WEEKS).fill(0);
  const live: Record<"analytics" | "stripe", () => Promise<Record<string, number[]>>> = {
    analytics: async () => {
      const weekly = async (metrics: object[], dimensionFilter?: object) => {
        const r = await analyticsReport(a, { dateRanges: [{ startDate: day(since.getTime()), endDate: day(now) }], dimensions: [{ name: "date" }], metrics, dimensionFilter });
        const weeks = series();
        for (const row of r.rows ?? []) {
          const i = bucket(row.dimensionValues[0].value.replace(/(\d{4})(\d{2})(\d{2})/, "$1-$2-$3"));
          if (i >= 0) weeks[i] += Number(row.metricValues[0].value);
        }
        return weeks;
      };
      const [visits, signups] = await Promise.all([weekly(VISITS), a.signupEvent ? weekly([{ name: "eventCount" }], signupFilter(a)) : undefined]);
      const weeks: Record<string, number[]> = { visits };
      if (signups) weeks.signups = signups;
      return weeks;
    },
    stripe: async () => {
      const subs = await subscriptions(a);
      const trials = series();
      for (const x of subs) {
        const i = bucket(day(x.created * 1000));
        if (x.trial_start && x.created * 1000 >= since.getTime() && i >= 0) trials[i]++;
      }
      return { trials, mrr: ends.map((e) => mrrAt(subs, Math.min(now, Date.parse(e) + DAY))) };
    },
  };
  const rows: Row[] = [];
  for (const key of ["analytics", "stripe"] as const) {
    let got: Record<string, number[]> = {};
    let note = on[key] ? "" : "not connected";
    if (!note) got = await live[key]().catch((e) => (console.error(`${slug} ${key}:`, e instanceof Error ? e.message : e), (note = "could not be read"), {}));
    for (const [metric, source] of BUSINESS) {
      if (source !== key) continue;
      const values = got[metric];
      if (!values) rows.push({ weekEnding: ends.at(-1)!, metric, source: SOURCES[key], value: "", note });
      else values.forEach((value, i) => rows.push({ weekEnding: ends[WEEKS - values.length + i], metric, source: SOURCES[key], value, note: "" }));
    }
  }
  // Totals the business logs itself fill in for an account that is not connected.
  const own = a.totals && (await readTotals(a.totals).catch((e) => void console.error(`${slug} totals:`, e instanceof Error ? e.message.split("\n")[0] : e)));
  const missing = (metric: string) => !rows.some((r) => r.metric === metric && r.value !== "");
  const put = (metric: string, values: [weekEnding: string, value: number][]) => {
    const kept = rows.filter((r) => r.metric !== metric);
    rows.splice(0, rows.length, ...kept, ...values.map(([weekEnding, value]) => ({ weekEnding, metric, source: "GitHub", value, note: "" })));
  };
  if (own && missing("signups")) put("signups", [[ends.at(-2)!, own.signups[0]], [ends.at(-1)!, own.signups[1]]]);
  if (own && missing("mrr")) {
    // The log has only today's MRR, so its trend builds up week by week.
    const past = c.Business.filter((b) => b.metric === "mrr" && b.source === "GitHub" && Date.parse(String(b.weekEnding)) <= now - 6.5 * DAY);
    put("mrr", [...past.map((b): [string, number] => [String(b.weekEnding), Number(b.value)]), [ends.at(-1)!, own.mrr]]);
  }
  await update(slug, (x) => {
    // Followers come from Muse, one count a week, so they are kept rather than pulled again.
    const followers = x.Business.filter((b) => b.metric === "followers" && b.value !== "");
    x.Business = [...rows, ...(followers.length ? followers : [{ weekEnding: ends.at(-1)!, metric: "followers", source: "Meta Muse", value: "", note: "not reported yet" }])];
  });
}

/** Keep how the business stood when a week was reviewed. Later pulls redraw Business, but not this. */
export function saveGrowth(c: Campaign, week: number) {
  c.Growth = c.Growth.filter((g) => g.week !== week);
  for (const [metric] of BUSINESS) {
    const [previous, last] = [undefined, undefined, ...c.Business.filter((b) => b.metric === metric)].slice(-2);
    c.Growth.push({ week, metric, value: last?.value ?? "", previous: previous?.value ?? "", note: last?.note ?? "not connected" });
  }
}

/** Follower counts from Muse, one a week: a newer count within the same week replaces the older one. */
export function addFollowers(c: Campaign, at: string, value: number, source = "Meta Muse") {
  const time = Date.parse(at);
  c.Business = c.Business.filter((b) => b.metric !== "followers" || (b.value !== "" && Math.abs(time - Date.parse(String(b.weekEnding))) >= 6 * DAY));
  c.Business.push({ weekEnding: day(time), metric: "followers", source, value, note: "" });
}

/** Take the counts from Muse's Sheet that are as new as the newest one here, or newer. */
export function mergeFollowers(c: Campaign, counts: { at: string; value: number }[]) {
  for (const { at, value } of counts) {
    const newest = c.Business.filter((b) => b.metric === "followers" && b.value !== "").map((b) => String(b.weekEnding)).sort().at(-1) ?? "";
    if (at >= newest) addFollowers(c, at, value);
  }
}

export async function pullMetrics(slug: string, week: number, log: (who: string, message: string) => Promise<unknown>) {
  const c: Campaign = await load(slug);
  const actions = c.Actions.filter((a) => a.week === week);
  const since = new Date(String(approvalOf(c, "plan", week)?.time ?? Date.now()));
  const demo = isDemo(c);
  const fake = demo ? simulate(actions) : undefined;
  const a = accounts(brief(c).website), on = connections(brief(c).website);
  const live = { analytics: () => analytics(a, slug, week, since), stripe: () => stripe(a, since) };
  const rows: Row[] = [];
  const results: Record<string, number> = {};
  const pulledAt = new Date().toISOString();
  for (const key of Object.keys(SOURCES) as (keyof typeof SOURCES)[]) {
    const fromMuse = key === "instagram" && !demo;
    const source = fromMuse ? "Meta Muse" : SOURCES[key];
    await log(source, fromMuse ? "Reading the views it reported" : `Pulling ${METRICS[key].join(" and ")}`);
    let pulled: Pulled | undefined = fake?.[key];
    let note = demo ? "simulated" : "";
    if (fromMuse) {
      const reported = actions.filter((a) => a.unit === "views" && a.result !== "");
      if (reported.length) pulled = { metrics: [["views", reported.reduce((n, a) => n + Number(a.result), 0)]] };
      else note = "not reported yet";
    } else if (!demo && key !== "instagram") {
      if (!on[key]) note = "not connected";
      else {
        try {
          pulled = await live[key]();
        } catch (e) {
          note = `could not be read: ${e instanceof Error ? e.message.split("\n")[0].slice(0, 120) : "unknown error"}`;
          await log(SOURCES[key], "Could not be read, so its numbers are missing this week");
        }
      }
    }
    const unit = key === "instagram" ? "views" : "visits";
    for (const a of actions) if (a.unit === unit && pulled?.perAction?.[String(a.id)] !== undefined) results[String(a.id)] = pulled.perAction[String(a.id)];
    const values = new Map(pulled?.metrics);
    for (const metric of METRICS[key]) rows.push({ week, source, metric, value: values.get(metric) ?? "", note, pulledAt });
  }
  await update(slug, (x) => {
    x.Metrics = [...x.Metrics.filter((m) => m.week !== week), ...rows];
    for (const a of x.Actions) {
      if (a.week !== week) continue;
      if (actionByName(a.action)?.find) {
        if (a.status === "done") Object.assign(a, a.result === "" ? { result: a.target, resultSource: "owner" } : {});
        else if (demo && a.status === "sent") Object.assign(a, { result: a.target, resultSource: "simulated" });
      } else if (results[String(a.id)] !== undefined) {
        Object.assign(a, { result: results[String(a.id)], resultSource: demo ? "simulated" : "live" });
      }
    }
  });
}
