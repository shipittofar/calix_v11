import type { Metadata } from "next";
import Link from "next/link";
import { requireAdmin } from "@/lib/admin/session";
import { firstDay, periods, rangeQuery, resolveRange, type PeriodKind, type PeriodRow } from "@/lib/visits/report";
import { WEEKDAYS, addDays, formatDay, formatDuration, formatMonth, today, weekdayOf } from "@/lib/visits/time";
import { AnalyticsShell, BarChart, Empty, n, pct } from "@/components/admin/analytics/ui";

export const metadata: Metadata = { title: "Visits by day, week, month and year" };
export const dynamic = "force-dynamic";

const KINDS: { key: PeriodKind; label: string; heading: string; span: string }[] = [
  { key: "day", label: "Days", heading: "Day", span: "the last 60 days" },
  { key: "week", label: "Weeks", heading: "Week (Monday to Sunday)", span: "the last 26 weeks" },
  { key: "month", label: "Months", heading: "Month", span: "the last 24 months" },
  { key: "year", label: "Years", heading: "Year", span: "every year recorded" },
];

function windowFor(kind: PeriodKind): { from: string; to: string } {
  const t = today();
  if (kind === "day") return { from: addDays(t, -59), to: t };
  if (kind === "week") return { from: addDays(addDays(t, -weekdayOf(t)), -25 * 7), to: t };
  if (kind === "month") {
    const [y, m] = t.split("-").map(Number);
    const start = new Date(Date.UTC(y, m - 1 - 23, 1)).toISOString().slice(0, 10);
    return { from: start, to: t };
  }
  return { from: `${(firstDay() ?? t).slice(0, 4)}-01-01`, to: t };
}

function label(kind: PeriodKind, key: string, long = true): string {
  if (kind === "day") return long ? `${WEEKDAYS[weekdayOf(key)].slice(0, 3)} ${formatDay(key)}` : formatDay(key, false);
  if (kind === "week") return long ? `${formatDay(key)} – ${formatDay(addDays(key, 6))}` : formatDay(key, false);
  if (kind === "month") return long ? formatMonth(key) : formatMonth(key).slice(0, 3);
  return key;
}

export default async function PeriodsPage({ searchParams }: PageProps<"/admin/analytics/periods">) {
  await requireAdmin("page");
  const search = await searchParams;
  const range = resolveRange(search);
  const kind = (KINDS.find((k) => k.key === search.by)?.key ?? "day") as PeriodKind;
  const meta = KINDS.find((k) => k.key === kind)!;
  const win = windowFor(kind);
  const rows = periods(kind, win.from, win.to, range.bots);
  const totals = rows.reduce(
    (a, r) => ({ views: a.views + r.views, engagedMs: a.engagedMs + r.engagedMs, sessions: a.sessions + r.sessions, bounces: a.bounces + r.bounces }),
    { views: 0, engagedMs: 0, sessions: 0, bounces: 0 },
  );
  const best = rows.reduce<PeriodRow | null>((b, r) => (r.views > (b?.views ?? 0) ? r : b), null);
  const active = rows.filter((r) => r.views > 0);

  return (
    <AnalyticsShell
      current="/admin/analytics/periods"
      title="Day, week, month and year"
      intro={
        <p>
          Each {meta.heading.split(" ")[0].toLowerCase()} on its own row, for {meta.span}. Visitors are counted once per row, so they don&rsquo;t add up across
          rows: someone who visited on Monday and Tuesday is one visitor in that week.
        </p>
      }
    >
      <nav aria-label="Period" className="analytics-presets">
        {KINDS.map((k) => (
          <Link key={k.key} className="analytics-chip" href={`/admin/analytics/periods${rangeQuery({ ...range, preset: "30d" }, { by: k.key })}`} aria-current={k.key === kind ? "true" : undefined}>
            {k.label}
          </Link>
        ))}
        <Link className="analytics-chip" href={`/admin/analytics/periods${rangeQuery({ ...range, preset: "30d", bots: !range.bots }, { by: kind })}`}>
          {range.bots ? "Exclude bots" : "Include bots"}
        </Link>
      </nav>

      {active.length ? (
        <>
          <dl className="analytics-kpis">
            <div className="analytics-kpi">
              <dt>Page views in total</dt>
              <dd>
                <span className="analytics-kpi__value">{n(totals.views)}</span>
              </dd>
            </div>
            <div className="analytics-kpi">
              <dt>Average per {kind}</dt>
              <dd>
                <span className="analytics-kpi__value">{n(totals.views / rows.length)}</span>
                <span className="analytics-kpi__help">page views, empty {kind}s included</span>
              </dd>
            </div>
            {best ? (
              <div className="analytics-kpi">
                <dt>Busiest {kind}</dt>
                <dd>
                  <span className="analytics-kpi__value analytics-kpi__value--small">{label(kind, best.key)}</span>
                  <span className="analytics-kpi__help">{n(best.views)} page views</span>
                </dd>
              </div>
            ) : null}
            <div className="analytics-kpi">
              <dt>Bounce rate</dt>
              <dd>
                <span className="analytics-kpi__value">{pct(totals.sessions ? totals.bounces / totals.sessions : 0, 1)}</span>
              </dd>
            </div>
          </dl>

          <BarChart
            caption={`Page views and visitors per ${kind}`}
            valueLabel="Page views"
            secondaryLabel="Visitors"
            labelEvery={Math.max(1, Math.ceil(rows.length / 12))}
            data={[...rows].reverse().map((r) => ({ key: r.key, label: label(kind, r.key, false), title: label(kind, r.key), value: r.views, secondary: r.visitors }))}
          />

          <div className="admin-scroll" tabIndex={0} role="region" aria-label={`Visits per ${kind}`}>
            <table className="admin-table analytics-table">
              <thead>
                <tr>
                  <th scope="col">{meta.heading}</th>
                  <th scope="col" className="num">Page views</th>
                  <th scope="col" className="num">Visitors</th>
                  <th scope="col" className="num">New visitors</th>
                  <th scope="col" className="num">Sessions</th>
                  <th scope="col" className="num">Pages / session</th>
                  <th scope="col" className="num">Avg. time on a page</th>
                  <th scope="col" className="num">Total engaged time</th>
                  <th scope="col" className="num">Bounce rate</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key} data-empty={r.views ? undefined : "true"}>
                    <th scope="row" className="analytics-nowrap">
                      {kind === "day" ? <Link href={`/admin/analytics${rangeQuery({ ...range, preset: "custom", from: r.key, to: r.key })}`}>{label(kind, r.key)}</Link> : label(kind, r.key)}
                    </th>
                    <td className="num">{n(r.views)}</td>
                    <td className="num">{n(r.visitors)}</td>
                    <td className="num">{n(r.newVisitors)}</td>
                    <td className="num">{n(r.sessions)}</td>
                    <td className="num">{r.sessions ? (r.views / r.sessions).toFixed(2) : "–"}</td>
                    <td className="num">{r.views ? formatDuration(r.engagedMs / r.views) : "–"}</td>
                    <td className="num">{formatDuration(r.engagedMs)}</td>
                    <td className="num">{r.sessions ? pct(r.bounces / r.sessions, 1) : "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <Empty>No page views recorded in this period yet.</Empty>
      )}
    </AnalyticsShell>
  );
}
