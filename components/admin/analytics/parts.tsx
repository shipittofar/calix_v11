import Link from "next/link";
import { cookies } from "next/headers";
import { visitsStatus } from "@/lib/visits/db";
import { IGNORE_COOKIE } from "@/lib/visits/cookies";
import { RETENTION_DAYS } from "@/lib/visits/record";
import { totalStored, type BreakdownRow, type SessionDetail } from "@/lib/visits/report";
import { formatDay, formatDuration, formatStamp, formatTime } from "@/lib/visits/time";
import { setIgnoreBrowser } from "@/app/admin/analytics/actions";
import { DEVICE_LABEL, Empty, ShareBar, countryName, n, pct, share } from "./ui";

/** Storage problems, retention and the "don't count this browser" switch. */
export async function AnalyticsStatus() {
  const status = visitsStatus();
  const ignored = (await cookies()).get(IGNORE_COOKIE)?.value === "1";
  const stored = status.ok ? totalStored() : null;
  return (
    <div className="grid gap-4">
      {!status.ok ? (
        <div className="error-summary" role="status">
          <p className="font-medium">Visits are not being recorded.</p>
          <p className="type-small">{status.problem} The operator&rsquo;s runbook explains the setting (docs/admin-panel-runbook.md, &ldquo;Visit statistics&rdquo;).</p>
        </div>
      ) : null}
      <div className="analytics-toolbar">
        <p className="type-small text-secondary">
          {stored?.views ? `${n(stored.views)} page views stored since ${formatDay(stored.first!)}. ` : ""}
          Visits are kept for {n(RETENTION_DAYS)} days, then deleted automatically. Your own visits are not counted while you are signed in.
        </p>
        <form action={setIgnoreBrowser}>
          <input type="hidden" name="ignore" value={ignored ? "0" : "1"} />
          <button type="submit" className="btn btn-secondary btn-compact">
            {ignored ? "Count this browser again" : "Don’t count this browser"}
          </button>
        </form>
      </div>
      {ignored ? <p className="type-small">This browser is excluded: its visits are not recorded, even when you are signed out.</p> : null}
    </div>
  );
}

export function BreakdownTable({ rows, label, caption, total, link, empty = "Unknown" }: {
  rows: BreakdownRow[];
  label: string;
  caption: string;
  total: number;
  link?: (value: string) => string;
  empty?: string;
}) {
  if (!rows.length) return <Empty>No data for this range.</Empty>;
  return (
    <div className="admin-scroll" tabIndex={0} role="region" aria-label={caption}>
      <table className="admin-table analytics-table">
        <caption className="visually-hidden">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">{label}</th>
            <th scope="col" className="num">Sessions</th>
            <th scope="col" className="num">Visitors</th>
            <th scope="col" className="num">Page views</th>
            <th scope="col" className="analytics-share-col">Share of sessions</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const text = DEVICE_LABEL[r.label] ?? (label === "Country" ? countryName(r.label) : r.label) ?? "";
            return (
              <tr key={r.label}>
                <th scope="row">{r.label && link ? <Link href={link(r.label)}>{text}</Link> : text || <span className="text-secondary">{empty}</span>}</th>
                <td className="num">{n(r.sessions)}</td>
                <td className="num">{n(r.visitors)}</td>
                <td className="num">{n(r.views)}</td>
                <td className="analytics-share-col">
                  <ShareBar value={share(r.sessions, total)} /> <span className="type-small">{pct(share(r.sessions, total), 1)}</span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const EVENT_LABEL: Record<string, string> = {
  primary_cta_clicked: "Clicked a main call to action",
  service_page_viewed: "Viewed a service page",
  case_study_opened: "Opened a case study",
  project_form_started: "Started the enquiry form",
  project_form_submitted: "Sent the enquiry form",
};
export const eventLabel = (name: string) => EVENT_LABEL[name] ?? name;

/** A visitor's or address's sessions, each with its pages in order and the time on each. */
export function SessionList({ sessions, showVisitor }: { sessions: SessionDetail[]; showVisitor?: boolean }) {
  if (!sessions.length) return <Empty>No sessions.</Empty>;
  return (
    <ol className="analytics-sessions">
      {sessions.map((s) => (
        <li key={s.id} className="analytics-session">
          <div className="analytics-session__head">
            <p className="font-medium">
              {formatStamp(s.started)} <span className="text-secondary">to {formatTime(s.last)}</span>
            </p>
            <p className="type-small">
              {n(s.pageviews)} page{s.pageviews === 1 ? "" : "s"} · engaged {formatDuration(s.engagedMs)} · {s.device.replace(/^(\w+)/, (m) => DEVICE_LABEL[m] ?? m)} · {s.browser} · {s.os} · IP{" "}
              <Link href={`/admin/analytics/ips/${encodeURIComponent(s.ip)}`} className="analytics-mono">
                {s.ip}
              </Link>
              {showVisitor ? (
                <>
                  {" "}
                  · visitor{" "}
                  <Link href={`/admin/analytics/visitors/${s.visitorId}`} className="analytics-mono">
                    {s.visitorId.slice(0, 8)}
                  </Link>
                </>
              ) : null}
            </p>
            <p className="type-small text-secondary">
              Arrived from {s.refHost ? <span title={s.referrer}>{s.refHost}</span> : "direct or unknown"}
              {s.campaign ? ` · campaign ${s.campaign}` : ""}
            </p>
          </div>
          <div className="admin-scroll" tabIndex={0} role="region" aria-label={`Pages in the session of ${formatStamp(s.started)}`}>
            <table className="admin-table analytics-table">
              <thead>
                <tr>
                  <th scope="col">Time</th>
                  <th scope="col">Page</th>
                  <th scope="col" className="num">Engaged</th>
                  <th scope="col" className="num">Scrolled</th>
                </tr>
              </thead>
              <tbody>
                {s.views.map((v) => (
                  <tr key={`${v.ts}-${v.path}`}>
                    <td className="analytics-nowrap">{formatTime(v.ts)}</td>
                    <td>
                      <Link href={`/admin/analytics/pages?path=${encodeURIComponent(v.path)}`}>{v.path}</Link>
                      {v.title ? <span className="analytics-sub">{v.title}</span> : null}
                    </td>
                    <td className="num">{formatDuration(v.engagedMs)}</td>
                    <td className="num">{v.scroll}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {s.events.length ? (
            <ul className="analytics-events">
              {s.events.map((e) => (
                <li key={`${e.ts}-${e.name}`} className="type-small">
                  <strong>{formatTime(e.ts)}</strong> {eventLabel(e.name)} on {e.path}
                  {e.props !== "{}" ? <span className="text-secondary"> {formatProps(e.props)}</span> : null}
                </li>
              ))}
            </ul>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

function formatProps(json: string): string {
  try {
    return Object.entries(JSON.parse(json) as Record<string, string>)
      .map(([k, v]) => `${k}: ${v}`)
      .join(", ");
  } catch {
    return "";
  }
}
