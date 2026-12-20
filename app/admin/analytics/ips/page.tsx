import type { Metadata } from "next";
import Link from "next/link";
import { requireAdmin } from "@/lib/admin/session";
import { trustedProxyHeader } from "@/lib/client-ip";
import { addresses, rangeQuery, resolveRange } from "@/lib/visits/report";
import { formatDuration, formatStamp } from "@/lib/visits/time";
import { AnalyticsShell, DEVICE_LABEL, Empty, Pager, countryName, n } from "@/components/admin/analytics/ui";

export const metadata: Metadata = { title: "IP addresses — visitor analytics" };
export const dynamic = "force-dynamic";

const SORTS = [
  { key: "last", label: "Most recent" },
  { key: "views", label: "Most page views" },
  { key: "time", label: "Most time" },
  { key: "visitors", label: "Most visitors" },
  { key: "first", label: "Earliest" },
];
const SIZE = 50;

export default async function IpsPage({ searchParams }: PageProps<"/admin/analytics/ips">) {
  await requireAdmin("page");
  const search = await searchParams;
  const range = resolveRange(search);
  const q = typeof search.q === "string" ? search.q.slice(0, 100) : "";
  const sort = SORTS.find((s) => s.key === search.sort)?.key ?? "last";
  const page = Math.max(1, Number(search.page) || 1);
  const { rows, total } = addresses(range, { q, sort, page, size: SIZE });
  const deleted = typeof search.deleted === "string" ? Number(search.deleted) : null;

  return (
    <AnalyticsShell
      current="/admin/analytics/ips"
      range={range}
      keep={{ q, sort }}
      title="IP addresses"
      intro={
        <>
          <p>
            One row per IP address in this range. Several people can share one address (an office or mobile network), and one person&rsquo;s address can
            change, so compare with the Visitors list.
          </p>
          {!trustedProxyHeader() ? (
            <p>
              <strong>Check:</strong> TRUSTED_PROXY_HEADER is not set, so addresses come from X-Forwarded-For, which a visitor can fake. Set it once Nginx is
              confirmed to send X-Real-IP (runbook §2).
            </p>
          ) : null}
        </>
      }
    >
      {deleted !== null ? (
        <div className="admin-notice" role="status">
          <p>The address&rsquo;s data was deleted ({n(deleted)} page views).</p>
        </div>
      ) : null}

      <form method="get" action="/admin/analytics/ips" className="analytics-filter">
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
          <div className="admin-scroll" tabIndex={0} role="region" aria-label="IP addresses">
            <table className="admin-table analytics-table">
              <thead>
                <tr>
                  <th scope="col">IP address</th>
                  <th scope="col">Devices</th>
                  <th scope="col" className="num">Visitors</th>
                  <th scope="col" className="num">Page views</th>
                  <th scope="col" className="num">Sessions</th>
                  <th scope="col" className="num">Engaged time</th>
                  <th scope="col">First seen</th>
                  <th scope="col">Last seen</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.ip}>
                    <th scope="row">
                      <Link className="analytics-mono" href={`/admin/analytics/ips/${encodeURIComponent(r.ip)}`}>
                        {r.ip}
                      </Link>
                      {r.country ? <span className="analytics-sub">{countryName(r.country)}</span> : null}
                      {r.bot ? <span className="analytics-sub">Bot traffic</span> : null}
                    </th>
                    <td>{r.devices.split(", ").map((d) => d.replace(/^(\w+)/, (m) => DEVICE_LABEL[m] ?? m)).join(", ")}</td>
                    <td className="num">{n(r.visitors)}</td>
                    <td className="num">{n(r.views)}</td>
                    <td className="num">{n(r.sessions)}</td>
                    <td className="num">{formatDuration(r.engagedMs)}</td>
                    <td className="analytics-nowrap">{formatStamp(r.first)}</td>
                    <td className="analytics-nowrap">{formatStamp(r.last)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager page={page} size={SIZE} total={total} href={(p) => `/admin/analytics/ips${rangeQuery(range, { q, sort, page: p })}`} />
        </>
      ) : (
        <Empty>{q ? "No addresses match this search in this range." : "No addresses in this range."}</Empty>
      )}
    </AnalyticsShell>
  );
}
