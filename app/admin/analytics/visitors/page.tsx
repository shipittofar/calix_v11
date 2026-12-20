import type { Metadata } from "next";
import Link from "next/link";
import { requireAdmin } from "@/lib/admin/session";
import { rangeQuery, resolveRange, visitors } from "@/lib/visits/report";
import { formatDuration, formatStamp } from "@/lib/visits/time";
import { AnalyticsShell, DEVICE_LABEL, Empty, Pager, countryName, n } from "@/components/admin/analytics/ui";

export const metadata: Metadata = { title: "Visitors — visitor analytics" };
export const dynamic = "force-dynamic";

const SORTS = [
  { key: "last", label: "Most recent" },
  { key: "views", label: "Most page views" },
  { key: "time", label: "Most time" },
  { key: "sessions", label: "Most sessions" },
  { key: "first", label: "Earliest" },
];
const SIZE = 50;

export default async function VisitorsPage({ searchParams }: PageProps<"/admin/analytics/visitors">) {
  await requireAdmin("page");
  const search = await searchParams;
  const range = resolveRange(search);
  const q = typeof search.q === "string" ? search.q.slice(0, 100) : "";
  const sort = SORTS.find((s) => s.key === search.sort)?.key ?? "last";
  const page = Math.max(1, Number(search.page) || 1);
  const { rows, total } = visitors(range, { q, sort, page, size: SIZE });
  const deleted = typeof search.deleted === "string" ? Number(search.deleted) : null;

  return (
    <AnalyticsShell
      current="/admin/analytics/visitors"
      range={range}
      keep={{ q, sort }}
      title="Visitors"
      intro={
        <p>
          One row per browser seen in this range. A person using two devices, or clearing their cookies, appears as two visitors. Select a visitor for every
          IP address, device, session and page they viewed.
        </p>
      }
    >
      {deleted !== null ? (
        <div className="admin-notice" role="status">
          <p>The visitor&rsquo;s data was deleted ({n(deleted)} page views).</p>
        </div>
      ) : null}

      <form method="get" action="/admin/analytics/visitors" className="analytics-filter">
        {range.preset === "custom" ? (
          <>
            <input type="hidden" name="from" value={range.from} />
            <input type="hidden" name="to" value={range.to} />
          </>
        ) : (
          <input type="hidden" name="range" value={range.preset} />
        )}
        {range.bots ? <input type="hidden" name="bots" value="1" /> : null}
        <label className="field">
          <span>Search by IP address, visitor ID or page</span>
          <input className="input" type="search" name="q" defaultValue={q} />
        </label>
        <label className="field">
          <span>Sort</span>
          <select className="input" name="sort" defaultValue={sort}>
            {SORTS.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="btn btn-secondary btn-compact">
          Show
        </button>
      </form>

      {rows.length ? (
        <>
          <div className="admin-scroll" tabIndex={0} role="region" aria-label="Visitors">
            <table className="admin-table analytics-table">
              <thead>
                <tr>
                  <th scope="col">Visitor</th>
                  <th scope="col">Latest IP address</th>
                  <th scope="col">Device</th>
                  <th scope="col" className="num">Page views</th>
                  <th scope="col" className="num">Sessions</th>
                  <th scope="col" className="num">Engaged time</th>
                  <th scope="col">Most time on</th>
                  <th scope="col">First seen</th>
                  <th scope="col">Last seen</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((v) => (
                  <tr key={v.id}>
                    <th scope="row">
                      <Link className="analytics-mono" href={`/admin/analytics/visitors/${v.id}`}>
                        {v.id.slice(0, 8)}
                      </Link>
                      <span className="analytics-sub">{v.returning ? "Returning" : "New"}</span>
                    </th>
                    <td>
                      <Link className="analytics-mono" href={`/admin/analytics/ips/${encodeURIComponent(v.lastIp)}`}>
                        {v.lastIp}
                      </Link>
                      {v.ips > 1 ? <span className="analytics-sub">+{v.ips - 1} more</span> : null}
                      {v.country ? <span className="analytics-sub">{countryName(v.country)}</span> : null}
                    </td>
                    <td>
                      {DEVICE_LABEL[v.device] ?? v.device}
                      {v.model ? ` · ${v.model}` : ""}
                      <span className="analytics-sub">
                        {v.browser} · {v.os}
                      </span>
                    </td>
                    <td className="num">{n(v.views)}</td>
                    <td className="num">{n(v.sessions)}</td>
                    <td className="num">{formatDuration(v.engagedMs)}</td>
                    <td>{v.topPath}</td>
                    <td className="analytics-nowrap">{formatStamp(v.first)}</td>
                    <td className="analytics-nowrap">{formatStamp(v.last)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager page={page} size={SIZE} total={total} href={(p) => `/admin/analytics/visitors${rangeQuery(range, { q, sort, page: p })}`} />
        </>
      ) : (
        <Empty>{q ? "No visitors match this search in this range." : "No visitors in this range."}</Empty>
      )}
    </AnalyticsShell>
  );
}
