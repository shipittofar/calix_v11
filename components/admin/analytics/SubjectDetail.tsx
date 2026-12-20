import Link from "next/link";
import { notFound } from "next/navigation";
import { dailyFor, detailDevices, detailPages, detailSessions, detailSummary, ipVisitors, visitorIps, type Subject } from "@/lib/visits/report";
import { addDays, formatDay, formatDuration, formatStamp, today } from "@/lib/visits/time";
import { deleteIp, deleteVisitor } from "@/app/admin/analytics/actions";
import { AnalyticsShell, BarChart, DEVICE_LABEL, Empty, Kpi, SectionHead, ShareBar, countryName, n, share } from "./ui";
import { SessionList } from "./parts";

/** Everything recorded for one visitor (browser) or one IP address, all time. */
export function SubjectDetail({ subject, confirmMissing }: { subject: Subject; confirmMissing: boolean }) {
  const s = detailSummary(subject);
  if (!s) notFound();
  const isVisitor = subject.kind === "visitor";
  const filter = isVisitor ? { col: "visitor_id" as const, val: subject.id } : { col: "ip" as const, val: subject.ip };
  const t = today();
  const days = dailyFor(filter, addDays(t, -59), t).reverse();
  const pages = detailPages(subject);
  const devices = detailDevices(subject);
  const sessions = detailSessions(subject, 30);
  const ips = isVisitor ? visitorIps(subject.id) : [];
  const people = isVisitor ? [] : ipVisitors(subject.ip);
  const name = isVisitor ? `Visitor ${subject.id.slice(0, 8)}` : `IP address ${subject.ip}`;
  const back = isVisitor ? "/admin/analytics/visitors" : "/admin/analytics/ips";

  return (
    <AnalyticsShell
      current={back}
      title={name}
      intro={
        <p>
          All time. {isVisitor ? <>Full visitor ID <span className="analytics-mono">{subject.id}</span>. </> : null}
          {s.bot ? "Includes traffic identified as a bot or automated browser. " : ""}
          <Link className="link" href={back}>
            Back to the list
          </Link>
        </p>
      }
    >
      <dl className="analytics-kpis">
        <Kpi label="Page views" value={n(s.views)} />
        <Kpi label="Sessions" value={n(s.sessions)} />
        <Kpi label="Different pages" value={n(s.pages)} />
        <Kpi label="Engaged time" value={formatDuration(s.engagedMs)} />
        <Kpi label="Avg. time on a page" value={formatDuration(s.engagedMs / s.views)} />
        {isVisitor ? <Kpi label="IP addresses used" value={n(s.ips)} /> : <Kpi label="Visitors (browsers)" value={n(s.visitors)} />}
        <Kpi label="First seen" value={formatStamp(s.first)} small />
        <Kpi label="Last seen" value={formatStamp(s.last)} small />
      </dl>

      <BarChart
        caption="Page views per day, last 60 days"
        valueLabel="Page views"
        labelEvery={5}
        height={160}
        data={days.map((d) => ({ key: d.key, label: formatDay(d.key, false), title: formatDay(d.key), value: d.views }))}
      />

      <section aria-labelledby="pages" className="grid gap-4">
        <SectionHead id="pages" title="Pages viewed">
          Sorted by time spent. Times are engaged time: the page visible and in use.
        </SectionHead>
        <div className="admin-scroll" tabIndex={0} role="region" aria-label="Pages viewed">
          <table className="admin-table analytics-table">
            <thead>
              <tr>
                <th scope="col">Page</th>
                <th scope="col" className="num">Views</th>
                <th scope="col" className="num">Total time</th>
                <th scope="col" className="num">Avg. time</th>
                <th scope="col" className="num">Furthest scroll</th>
                <th scope="col">Last viewed</th>
                <th scope="col" className="analytics-share-col">Share of time</th>
              </tr>
            </thead>
            <tbody>
              {pages.map((p) => (
                <tr key={p.path}>
                  <th scope="row">
                    <Link href={`/admin/analytics/pages?path=${encodeURIComponent(p.path)}`}>{p.path}</Link>
                    {p.title ? <span className="analytics-sub">{p.title}</span> : null}
                  </th>
                  <td className="num">{n(p.views)}</td>
                  <td className="num">{formatDuration(p.engagedMs)}</td>
                  <td className="num">{formatDuration(p.avgMs)}</td>
                  <td className="num">{p.scroll}%</td>
                  <td className="analytics-nowrap">{formatStamp(p.last)}</td>
                  <td className="analytics-share-col">
                    <ShareBar value={share(p.engagedMs, s.engagedMs)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {isVisitor ? (
        <section aria-labelledby="ips" className="grid gap-4">
          <SectionHead id="ips" title="IP addresses used" />
          <div className="admin-scroll" tabIndex={0} role="region" aria-label="IP addresses used">
            <table className="admin-table analytics-table">
              <thead>
                <tr>
                  <th scope="col">IP address</th>
                  <th scope="col" className="num">Page views</th>
                  <th scope="col" className="num">Engaged time</th>
                  <th scope="col">First seen</th>
                  <th scope="col">Last seen</th>
                </tr>
              </thead>
              <tbody>
                {ips.map((ip) => (
                  <tr key={ip.ip}>
                    <th scope="row">
                      <Link className="analytics-mono" href={`/admin/analytics/ips/${encodeURIComponent(ip.ip)}`}>
                        {ip.ip}
                      </Link>
                      {ip.country ? <span className="analytics-sub">{countryName(ip.country)}</span> : null}
                    </th>
                    <td className="num">{n(ip.views)}</td>
                    <td className="num">{formatDuration(ip.engagedMs)}</td>
                    <td className="analytics-nowrap">{formatStamp(ip.first)}</td>
                    <td className="analytics-nowrap">{formatStamp(ip.last)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : (
        <section aria-labelledby="people" className="grid gap-4">
          <SectionHead id="people" title="Visitors at this address">
            Each browser seen at this address.
          </SectionHead>
          <div className="admin-scroll" tabIndex={0} role="region" aria-label="Visitors at this address">
            <table className="admin-table analytics-table">
              <thead>
                <tr>
                  <th scope="col">Visitor</th>
                  <th scope="col">Device</th>
                  <th scope="col" className="num">Page views</th>
                  <th scope="col" className="num">Engaged time</th>
                  <th scope="col">First seen</th>
                  <th scope="col">Last seen</th>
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
                    <td>{v.device.replace(/^(\w+)/, (m) => DEVICE_LABEL[m] ?? m)}</td>
                    <td className="num">{n(v.views)}</td>
                    <td className="num">{formatDuration(v.engagedMs)}</td>
                    <td className="analytics-nowrap">{formatStamp(v.first)}</td>
                    <td className="analytics-nowrap">{formatStamp(v.last)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section aria-labelledby="devices" className="grid gap-4">
        <SectionHead id="devices" title="Devices and browsers" />
        {devices.length ? (
          <ul className="analytics-devices">
            {devices.map((d, i) => (
              <li key={i} className="analytics-device">
                <p className="font-medium">
                  {DEVICE_LABEL[d.device] ?? d.device}
                  {d.model ? ` · ${d.model}` : ""} · {d.browser} · {d.os}
                </p>
                <dl className="admin-dl type-small">
                  <dt>Screen</dt>
                  <dd>
                    {d.screen || "Unknown"} (pixel ratio {d.dpr}){d.touch ? `, touch screen (${d.touch} points)` : ", no touch screen"}
                  </dd>
                  <dt>Browser window</dt>
                  <dd>{d.viewport || "Unknown"}</dd>
                  <dt>Languages</dt>
                  <dd>{d.lang || "Unknown"}</dd>
                  <dt>Time zones</dt>
                  <dd>{d.tz || "Unknown"}</dd>
                  {d.country ? (
                    <>
                      <dt>Country</dt>
                      <dd>{d.country.split(",").map(countryName).join(", ")}</dd>
                    </>
                  ) : null}
                  <dt>Sessions</dt>
                  <dd>
                    {n(d.sessions)}, last {formatStamp(d.last)}
                  </dd>
                  <dt>User agent</dt>
                  <dd className="analytics-mono analytics-break">{d.ua || "Not sent"}</dd>
                </dl>
              </li>
            ))}
          </ul>
        ) : (
          <Empty>No device details.</Empty>
        )}
      </section>

      <section aria-labelledby="sessions" className="grid gap-4">
        <SectionHead id="sessions" title="Sessions">
          The latest 30, newest first, with every page in the order it was viewed.
        </SectionHead>
        <SessionList sessions={sessions} showVisitor={!isVisitor} />
      </section>

      <section aria-labelledby="erase" className="grid gap-4">
        <SectionHead id="erase" title={isVisitor ? "Delete this visitor’s data" : "Delete this address’s data"}>
          {isVisitor
            ? "Removes every page view, session and action recorded for this visitor. Use it, for example, when someone asks for their data to be erased. This can’t be undone."
            : "Removes every page view recorded from this address. This can’t be undone."}
        </SectionHead>
        <form action={isVisitor ? deleteVisitor : deleteIp} className="admin-confirm grid gap-4">
          <input type="hidden" name={isVisitor ? "id" : "ip"} value={isVisitor ? subject.id : subject.ip} />
          <label className="choice">
            <input type="checkbox" name="confirm" value="yes" required aria-describedby={confirmMissing ? "confirm-error" : undefined} /> I understand the
            data will be deleted permanently
          </label>
          {confirmMissing ? (
            <p id="confirm-error" className="field__error">
              Tick the box to confirm.
            </p>
          ) : null}
          <div>
            <button type="submit" className="btn btn-secondary btn-compact">
              Delete permanently
            </button>
          </div>
        </form>
      </section>
    </AnalyticsShell>
  );
}
