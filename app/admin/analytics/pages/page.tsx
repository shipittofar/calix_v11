import type { Metadata } from "next";
import Link from "next/link";
import { requireAdmin } from "@/lib/admin/session";
import { dailyFor, pageFlow, pageSummary, pageVisitors, rangeQuery, resolveRange, summary, topPages, type Range } from "@/lib/visits/report";
import { formatDay, formatDuration, formatStamp } from "@/lib/visits/time";
import { AnalyticsShell, BarChart, Empty, Kpi, SectionHead, ShareBar, n, pct, share } from "@/components/admin/analytics/ui";

export const metadata: Metadata = { title: "Pages — visitor analytics" };
export const dynamic = "force-dynamic";

export default async function PagesPage({ searchParams }: PageProps<"/admin/analytics/pages">) {
  await requireAdmin("page");
  const search = await searchParams;
  const range = resolveRange(search);
  const path = typeof search.path === "string" && search.path.startsWith("/") ? search.path.slice(0, 300) : "";
  return path ? <PageDetail path={path} range={range} /> : <PageList range={range} />;
}

function PageList({ range }: { range: Range }) {
  const rows = topPages(range, 500);
  const total = summary(range).current.views;
  return (
    <AnalyticsShell current="/admin/analytics/pages" range={range} title="Pages" intro={<p>Every page that was viewed in this range. Select a page for its visitors, trend and paths.</p>}>
      {rows.length ? (
        <div className="admin-scroll" tabIndex={0} role="region" aria-label="Pages">
          <table className="admin-table analytics-table">
            <thead>
              <tr>
                <th scope="col">Page</th>
                <th scope="col" className="num">Views</th>
                <th scope="col" className="num">Visitors</th>
                <th scope="col" className="num">Avg. time</th>
                <th scope="col" className="num">Total time</th>
                <th scope="col" className="num">Avg. scrolled</th>
                <th scope="col" className="num">Entrances</th>
                <th scope="col" className="num">Exits</th>
                <th scope="col" className="analytics-share-col">Share of views</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.path}>
                  <th scope="row">
                    <Link href={`/admin/analytics/pages${rangeQuery(range, { path: p.path })}`}>{p.path}</Link>
                    {p.title ? <span className="analytics-sub">{p.title}</span> : null}
                  </th>
                  <td className="num">{n(p.views)}</td>
                  <td className="num">{n(p.visitors)}</td>
                  <td className="num">{formatDuration(p.avgMs)}</td>
                  <td className="num">{formatDuration(p.engagedMs)}</td>
                  <td className="num">{Math.round(p.scroll)}%</td>
                  <td className="num">{n(p.entries)}</td>
                  <td className="num">{n(p.exits)}</td>
                  <td className="analytics-share-col">
                    <ShareBar value={share(p.views, total)} /> <span className="type-small">{pct(share(p.views, total), 1)}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty>No page views in this range.</Empty>
      )}
    </AnalyticsShell>
  );
}

function PageDetail({ path, range }: { path: string; range: Range }) {
  const s = pageSummary(path, range);
  const days = dailyFor({ col: "path", val: path }, range.from, range.to, range.bots ? 1 : 0).reverse();
  const flow = pageFlow(path, range);
  const people = pageVisitors(path, range);
  return (
    <AnalyticsShell
      current="/admin/analytics/pages"
      range={range}
      keep={{ path }}
      title={path}
      intro={
        <p>
          {s.title ? `${s.title}. ` : ""}
          <Link className="link" href={`/admin/analytics/pages${rangeQuery(range)}`}>
            All pages
          </Link>{" "}
          ·{" "}
          <a className="link" href={path}>
            Open the page
          </a>
        </p>
      }
    >
      <dl className="analytics-kpis">
        <Kpi label="Views" value={n(s.views)} />
        <Kpi label="Visitors" value={n(s.visitors)} />
        <Kpi label="Avg. time on page" value={formatDuration(s.avgMs)} />
        <Kpi label="Total engaged time" value={formatDuration(s.engagedMs)} />
        <Kpi label="Avg. scrolled" value={`${Math.round(s.scroll)}%`} />
        <Kpi label="Entrances" value={n(s.entries)} help="Sessions that started here" />
        <Kpi label="Exits" value={n(s.exits)} help="Sessions that ended here" />
        <Kpi label="Bounce rate" value={pct(s.entries ? s.bounces / s.entries : 0, 1)} help="Entrances that left without another page" />
      </dl>

      <BarChart
        caption="Views and visitors per day"
        valueLabel="Views"
        secondaryLabel="Visitors"
        labelEvery={Math.max(1, Math.ceil(days.length / 12))}
        data={days.map((d) => ({ key: d.key, label: formatDay(d.key, false), title: formatDay(d.key), value: d.views, secondary: d.visitors }))}
      />

      <div className="analytics-two">
        <section aria-labelledby="before" className="grid gap-4">
          <SectionHead id="before" title="Came from" />
          <FlowTable rows={flow.before} range={range} emptyLabel="Arrived from outside the site" />
        </section>
        <section aria-labelledby="after" className="grid gap-4">
          <SectionHead id="after" title="Went on to" />
          <FlowTable rows={flow.after} range={range} emptyLabel="" />
        </section>
      </div>

      <section aria-labelledby="who" className="grid gap-4">
        <SectionHead id="who" title="Who viewed this page">
          Sorted by time spent on this page. Up to 100 visitors.
        </SectionHead>
        {people.length ? (
          <div className="admin-scroll" tabIndex={0} role="region" aria-label="Visitors of this page">
            <table className="admin-table analytics-table">
              <thead>
                <tr>
                  <th scope="col">Visitor</th>
                  <th scope="col">Latest IP address</th>
                  <th scope="col" className="num">Views</th>
                  <th scope="col" className="num">Time on this page</th>
                  <th scope="col">Last viewed</th>
                </tr>
              </thead>
              <tbody>
                {people.map((v) => (
                  <tr key={v.id}>
                    <th scope="row">
                      <Link className="analytics-mono" href={`/admin/analytics/visitors/${v.id}`}>
                        {v.id.slice(0, 8)}
                      </Link>
                    </th>
                    <td>
                      <Link className="analytics-mono" href={`/admin/analytics/ips/${encodeURIComponent(v.ip)}`}>
                        {v.ip}
                      </Link>
                    </td>
                    <td className="num">{n(v.views)}</td>
                    <td className="num">{formatDuration(v.engagedMs)}</td>
                    <td className="analytics-nowrap">{formatStamp(v.last)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>Nobody viewed this page in this range.</Empty>
        )}
      </section>
    </AnalyticsShell>
  );
}

function FlowTable({ rows, range, emptyLabel }: { rows: { path: string; views: number }[]; range: Range; emptyLabel: string }) {
  const list = rows.filter((r) => r.path || emptyLabel);
  if (!list.length) return <Empty>Nothing recorded.</Empty>;
  return (
    <table className="admin-table analytics-table">
      <tbody>
        {list.map((r) => (
          <tr key={r.path || "-"}>
            <th scope="row">{r.path ? <Link href={`/admin/analytics/pages${rangeQuery(range, { path: r.path })}`}>{r.path}</Link> : <span className="text-secondary">{emptyLabel}</span>}</th>
            <td className="num">{n(r.views)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
