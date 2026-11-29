// Writes the sample analytics series (amplify/seed/demoAnalytics.ts) to an
// existing backend, so the admin analytics page shows steady growth without a
// full reseed. Run it again before the series runs out (about a year).
//
// Sample rows already on the backend are updated in place; dates without one
// get a new row. Rows the analytics aggregator wrote from real traffic are
// left alone (it never sets avgSessionDurationMs, which is how they're told
// apart from sample rows).
//
// It acts on the backend in amplify_outputs.json. For the public demo:
//   npx ampx generate outputs --app-id djbpx2ijr97fs --branch main --out-dir /tmp/demo-outputs
//   AMPLIFY_OUTPUTS=/tmp/demo-outputs/amplify_outputs.json npx tsx scripts/seed/demo-analytics.mts
// DRY_RUN=1 reports what it would write without writing.
// SECTION_IDS=a,b sets the sections (largest first); by default they come from
// the section sample rows already on the backend.
import { readFileSync } from "node:fs";
import { Amplify } from "aws-amplify";
import { signIn } from "aws-amplify/auth";
import { generateClient } from "aws-amplify/data";
import { passwordForTestUser } from "../../test/devCredentials.ts";
import {
  buildDemoAnalytics,
  DEMO_ANALYTICS_DAYS_AFTER,
  DEMO_ANALYTICS_DAYS_BEFORE,
  type DemoAnalyticsRow,
} from "../../amplify/seed/demoAnalytics.ts";

const ADMIN = "admin@example.com";
const BATCH = 25;
const dryRun = process.env.DRY_RUN === "1";

const outputs = JSON.parse(readFileSync(process.env.AMPLIFY_OUTPUTS ?? "amplify_outputs.json", "utf8"));
Amplify.configure(outputs);
console.log("backend", outputs.data?.url, dryRun ? "(dry run)" : "");
await signIn({ username: ADMIN, password: passwordForTestUser(ADMIN) });
const model: any = (generateClient() as any).models.AnalyticsSummary;

const today = new Date();
const dayOffset = (days: number) =>
  new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + days))
    .toISOString()
    .slice(0, 10);
const start = dayOffset(-DEMO_ANALYTICS_DAYS_BEFORE);
const end = dayOffset(DEMO_ANALYTICS_DAYS_AFTER);

async function listScope(scope: string) {
  const items: any[] = [];
  let nextToken: string | null | undefined;
  do {
    const res = await model.listAnalyticsSummaryByScopeAndDate(
      { scope, date: { between: [start, end] } },
      { limit: 1000, nextToken },
    );
    if (res.errors?.length) throw new Error(JSON.stringify(res.errors).slice(0, 300));
    items.push(...(res.data || []));
    nextToken = res.nextToken;
  } while (nextToken);
  return items;
}

const existing = [...(await listScope("platform")), ...(await listScope("section"))];
const samples = existing.filter((r) => r.avgSessionDurationMs != null);
console.log(`existing rows ${existing.length}, sample rows ${samples.length}, aggregator rows ${existing.length - samples.length}`);

let sectionIds = (process.env.SECTION_IDS || "").split(",").map((s) => s.trim()).filter(Boolean);
if (!sectionIds.length) {
  const bySection = new Map<string, number[]>();
  for (const r of samples) {
    if (r.scope !== "section" || !r.sectionId) continue;
    bySection.set(r.sectionId, [...(bySection.get(r.sectionId) || []), r.dailyActiveUsers || 0]);
  }
  const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;
  sectionIds = [...bySection.entries()].sort((a, b) => mean(b[1]) - mean(a[1])).map(([id]) => id);
}
console.log("sections", sectionIds.join(", ") || "(none)");

const key = (r: { scope: string; scopeId: string; date: string }) => `${r.scope}#${r.scopeId}#${r.date}`;
const sampleByKey = new Map<string, any[]>();
for (const r of samples) sampleByKey.set(key(r), [...(sampleByKey.get(key(r)) || []), r]);

const rows: DemoAnalyticsRow[] = buildDemoAnalytics(sectionIds, today);
const updates: Array<Record<string, unknown>> = [];
const creates: DemoAnalyticsRow[] = [];
let duplicates = 0;
for (const row of rows) {
  const found = sampleByKey.get(key(row));
  if (found?.length) {
    updates.push({ id: found[0].id, ...row });
    duplicates += found.length - 1;
  } else {
    creates.push(row);
  }
}
console.log(`rows ${rows.length} (${start} .. ${end}): update ${updates.length}, create ${creates.length}`);
if (duplicates) console.warn(`  ${duplicates} duplicate sample row(s) found and left as they are`);

if (!dryRun) {
  let errors = 0;
  const run = async (items: any[], op: (input: any) => Promise<any>, label: string) => {
    for (let i = 0; i < items.length; i += BATCH) {
      const results = await Promise.all(items.slice(i, i + BATCH).map(op));
      for (const res of results) {
        if (res.errors?.length) {
          errors++;
          if (errors <= 3) console.warn(`  ${label} error`, JSON.stringify(res.errors).slice(0, 300));
        }
      }
    }
    console.log(`${label} done (${items.length})`);
  };
  await run(updates, (input) => model.update(input), "update");
  await run(creates, (input) => model.create(input), "create");
  console.log(errors ? `finished with ${errors} error(s)` : "finished");
}
