import type { Metadata } from "next";
import Link from "next/link";
import { requireAdmin } from "@/lib/admin/session";
import { breakdown, byHour, byWeekday, eventTotals, heatmap, live, periods, rangeQuery, resolveRange, summary, topPages } from "@/lib/visits/report";
import { WEEKDAYS, WEEKDAYS_SHORT, daysBetween, formatDay, formatDuration, formatMonth, formatTime } from "@/lib/visits/time";
import { AnalyticsShell, BarChart, DEVICE_LABEL, Empty, Heatmap, Kpi, SectionHead, ShareBar, countryName, n, pct, share } from "@/components/admin/analytics/ui";
import { AnalyticsStatus, BreakdownTable, eventLabel } from "@/components/admin/analytics/parts";

export const metadata: Metadata = { title: "Visitor analytics" };
export const dynamic = "force-dynamic";

export default async function AnalyticsOverview({ searchParams }: PageProps<"/admin/analytics">) {
  await requireAdmin("page");
  const range = resolveRange(await searchParams);
  const { current: c, previous: p, previousLabel } = summary(range);
  const span = daysBetween(range.from, range.to) + 1;
  const monthly = span > 120;
  const series = periods(monthly ? "month" : "day", range.from, range.to, range.bots).reverse();
  const weekdays = byWeekday(range);
  const hours = byHour(range);
  const pages = topPages(range, 10);
  const now = live(5);
  const sources = breakdown("source", range, 10);
  const campaigns = breakdown("campaign", range, 10).filter((r) => r.label);
  const events = eventTotals(range);
  const devices = breakdown("device", range, 5);
  const browsers = breakdown("browser", range, 6);
  const systems = breakdown("os", range, 6);
  const countries = breakdown("country", range, 6);
  const q = rangeQuery(range);

  return (
    <AnalyticsShell
      current="/admin/analytics"
      range={range}
      title="Visitor analytics"
      intro={
        <p>
          Every page view on the public site, recorded by the site itself: who visited (by browser and IP address), on which device, which pages, for
          how long, and when. Figures compare with the previous period of the same length ({previousLabel}).{" "}
          <a className="link" href={`/admin/analytics/export${q}`}>
            Download this range as CSV
          </a>
        </p>
      }
    >
      <AnalyticsStatus />

      <section aria-labelledby="live" className="grid gap-4">
        <SectionHead id="live" title={`On the site now: ${now.length}`}>
          Visitors active in the last five minutes.
        </SectionHead>
        {now.length ? (
          <div className="admin-scroll" tabIndex={0} role="region" aria-label="Visitors on the site now">
            <table className="admin-table analytics-table">
              <thead>
                <tr>
                  <th scope="col">Page</th>
                  <th scope="col">Visitor</th>
                  <th scope="col">IP address</th>
                  <th scope="col">Device</th>
                  <th scope="col">Last activity</th>
                </tr>
              </thead>
              <tbody>
                {now.map((v) => (
                  <tr key={v.visitorId}>
                    <td>{v.path}</td>
                    <td>
                      <Link className="analytics-mono" href={`/admin/analytics/visitors/${v.visitorId}`}>
                        {v.visitorId.slice(0, 8)}
                      </Link>
                    </td>
                    <td>
                      <Link className="analytics-mono" href={`/admin/analytics/ips/${encodeURIComponent(v.ip)}`}>
                        {v.ip}
                      </Link>
                    </td>
                    <td>
                      {DEVICE_LABEL[v.device] ?? v.device} · {v.browser} · {v.os}
                      {v.country ? ` · ${countryName(v.country)}` : ""}
                    </td>
                    <td className="analytics-nowrap">{formatTime(v.last)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>Nobody is on the site right now.</Empty>
        )}
      </section>

      <section aria-labelledby="totals" className="grid gap-4">
        <h2 id="totals" className="visually-hidden">
          Totals
        </h2>
        <dl className="analytics-kpis">
          <Kpi label="Page views" value={n(c.views)} current={c.views} previous={p.views} />
          <Kpi label="Visitors" value={n(c.visitors)} current={c.visitors} previous={p.visitors} help="Different browsers" />
          <Kpi label="New visitors" value={n(c.newVisitors)} current={c.newVisitors} previous={p.newVisitors} help={`${n(c.visitors - c.newVisitors)} returning`} />
          <Kpi label="Sessions" value={n(c.sessions)} current={c.sessions} previous={p.sessions} />
          <Kpi label="IP addresses" value={n(c.ips)} current={c.ips} previous={p.ips} />
          <Kpi label="Avg. engaged time per session" value={formatDuration(c.avgSessionMs)} current={c.avgSessionMs} previous={p.avgSessionMs} />
          <Kpi label="Avg. time on a page" value={formatDuration(c.avgViewMs)} current={c.avgViewMs} previous={p.avgViewMs} />
          <Kpi label="Pages per session" value={c.viewsPerSession.toFixed(2)} current={c.viewsPerSession} previous={p.viewsPerSession} />
          <Kpi label="Bounce rate" value={pct(c.bounceRate, 1)} current={c.bounceRate} previous={p.bounceRate} invert help="Sessions with one page" />
          <Kpi label="Total engaged time" value={formatDuration(c.engagedMs)} current={c.engagedMs} previous={p.engagedMs} />
        </dl>
      </section>

      <section aria-labelledby="trend" className="grid gap-4">
        <SectionHead id="trend" title={monthly ? "Month by month" : "Day by day"}>
          <Link className="link" href={`/admin/analytics/periods${q}`}>
            Full tables by day, week, month and year
          </Link>
        </SectionHead>
        <BarChart
          caption={monthly ? "Page views and visitors per month" : "Page views and visitors per day"}
          valueLabel="Page views"
          secondaryLabel="Visitors"
          labelEvery={monthly ? 1 : Math.max(1, Math.ceil(series.length / 12))}
          data={series.map((d) => ({
            key: d.key,
            label: monthly ? formatMonth(d.key).slice(0, 3) : formatDay(d.key, false),
            title: monthly ? formatMonth(d.key) : formatDay(d.key),
            value: d.views,
            secondary: d.visitors,
          }))}
        />
      </section>

      <div className="analytics-two">
        <section aria-labelledby="weekday" className="grid gap-4">
          <SectionHead id="weekday" title="By day of the week">
            Average page views on each weekday in this range.
          </SectionHead>
          <BarChart
            caption="Average page views per weekday"
            valueLabel="Avg. page views"
            height={200}
            compact
            data={weekdays.map((w) => ({ key: String(w.index), label: WEEKDAYS_SHORT[w.index], title: `${WEEKDAYS[w.index]} (${n(w.views)} in total, ${n(w.visitors)} visitors)`, value: Math.round(w.avgViews * 10) / 10 }))}
          />
        </section>
        <section aria-labelledby="hour" className="grid gap-4">
          <SectionHead id="hour" title="By hour of the day">
            Total page views in each hour.
          </SectionHead>
          <BarChart
            caption="Page views per hour"
            valueLabel="Page views"
            secondaryLabel="Visitors"
            height={200}
            compact
            labelEvery={3}
            data={hours.map((h) => ({ key: String(h.index), label: String(h.index).padStart(2, "0"), title: `${String(h.index).padStart(2, "0")}:00–${String(h.index).padStart(2, "0")}:59`, value: h.views, secondary: h.visitors }))}
          />
        </section>
      </div>

      <section aria-labelledby="heat" className="grid gap-4">
        <SectionHead id="heat" title="Busiest times">
          Page views by weekday and hour: the darker the cell, the busier.
        </SectionHead>
        <Heatmap grid={heatmap(range)} rows={WEEKDAYS_SHORT} caption="Page views by weekday and hour" />
      </section>

      <section aria-labelledby="pages" className="grid gap-4">
        <SectionHead id="pages" title="Most viewed pages">
          <Link className="link" href={`/admin/analytics/pages${q}`}>
            All pages
          </Link>
        </SectionHead>
        {pages.length ? (
          <div className="admin-scroll" tabIndex={0} role="region" aria-label="Most viewed pages">
            <table className="admin-table analytics-table">
              <thead>
                <tr>
                  <th scope="col">Page</th>
                  <th scope="col" className="num">Views</th>
                  <th scope="col" className="num">Visitors</th>
                  <th scope="col" className="num">Avg. time</th>
                  <th scope="col" className="analytics-share-col">Share of views</th>
                </tr>
              </thead>
              <tbody>
                {pages.map((pg) => (
                  <tr key={pg.path}>
                    <th scope="row">
                      <Link href={`/admin/analytics/pages${rangeQuery(range, { path: pg.path })}`}>{pg.path}</Link>
                    </th>
                    <td className="num">{n(pg.views)}</td>
                    <td className="num">{n(pg.visitors)}</td>
                    <td className="num">{formatDuration(pg.avgMs)}</td>
                    <td className="analytics-share-col">
                      <ShareBar value={share(pg.views, c.views)} /> <span className="type-small">{pct(share(pg.views, c.views), 1)}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>No page views in this range.</Empty>
        )}
      </section>

      <div className="analytics-two">
        <section aria-labelledby="sources" className="grid gap-4">
          <SectionHead id="sources" title="Where visitors came from">
            Sessions by referring website.
          </SectionHead>
          <BreakdownTable rows={sources} label="Source" caption="Sessions by source" total={c.sessions} empty="Direct or unknown" />
        </section>
        <section aria-labelledby="goals" className="grid gap-4">
          <SectionHead id="goals" title="Actions taken">
            Calls to action and enquiry-form steps.
          </SectionHead>
          {events.length ? (
            <table className="admin-table analytics-table">
              <thead>
                <tr>
                  <th scope="col">Action</th>
                  <th scope="col" className="num">Times</th>
                  <th scope="col" className="num">Visitors</th>
                </tr>
              </thead>
              <tbody>
                {events.map((e) => (
                  <tr key={e.name}>
                    <th scope="row">{eventLabel(e.name)}</th>
                    <td className="num">{n(e.count)}</td>
                    <td className="num">{n(e.visitors)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty>No actions recorded in this range.</Empty>
          )}
        </section>
      </div>

      {campaigns.length ? (
        <section aria-labelledby="campaigns" className="grid gap-4">
          <SectionHead id="campaigns" title="Campaigns">
            Sessions that arrived with utm_source / utm_medium / utm_campaign.
          </SectionHead>
          <BreakdownTable rows={campaigns} label="Source / medium / campaign" caption="Sessions by campaign" total={c.sessions} />
        </section>
      ) : null}

      <section aria-labelledby="tech" className="grid gap-4">
        <SectionHead id="tech" title="Devices">
          <Link className="link" href={`/admin/analytics/devices${q}`}>
            Models, versions, screens, languages and more
          </Link>
        </SectionHead>
        <div className="analytics-two">
          <BreakdownTable rows={devices} label="Device type" caption="Sessions by device type" total={c.sessions} />
          <BreakdownTable rows={browsers} label="Browser" caption="Sessions by browser" total={c.sessions} />
          <BreakdownTable rows={systems} label="Operating system" caption="Sessions by operating system" total={c.sessions} />
          {countries.some((x) => x.label) ? <BreakdownTable rows={countries} label="Country" caption="Sessions by country" total={c.sessions} /> : null}
        </div>
      </section>
    </AnalyticsShell>
  );
}
