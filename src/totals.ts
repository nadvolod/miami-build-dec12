// Some businesses already print their own totals in a GitHub Actions log. Reading them there needs no key, only the owner's gh login.
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);
export type TotalsLog = { repo: string; workflow: string };
export type Totals = { signups: [before: number, now: number]; mrr: number };

/** Lines such as "New users | 6 in the last 7 days (0 the week before)" and "MRR | $14.99 from 1 paying subscriber". */
export function parseTotals(log: string): Totals | undefined {
  const users = /\| New users \| ([\d,]+) in the last 7 days \(([\d,]+) the week before\)/.exec(log);
  const mrr = /\| MRR \| \$([\d,]+(?:\.\d+)?) from /.exec(log);
  const n = (s: string) => Number(s.replace(/,/g, ""));
  return users && mrr ? { signups: [n(users[2]), n(users[1])], mrr: n(mrr[1]) } : undefined;
}

export async function readTotals({ repo, workflow }: TotalsLog): Promise<Totals> {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !/^[\w.-]+\.ya?ml$/.test(workflow)) throw new Error("Give the repository as owner/name and the workflow as a file name");
  const gh = async (...args: string[]) => (await run("gh", args, { maxBuffer: 64 * 1024 * 1024, timeout: 60_000 })).stdout;
  const id = (await gh("api", `repos/${repo}/actions/workflows/${workflow}/runs?status=success&per_page=1`, "--jq", ".workflow_runs[0].id")).trim();
  if (!/^\d+$/.test(id)) throw new Error("That workflow has no finished run");
  const totals = parseTotals(await gh("run", "view", id, "-R", repo, "--log"));
  if (!totals) throw new Error("The latest run does not print new users and MRR");
  return totals;
}
