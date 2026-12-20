import Link from "next/link";
import type { ReactNode } from "react";
import { PRESETS, rangeQuery, type Range } from "@/lib/visits/report";
import { REPORT_TZ, formatDay } from "@/lib/visits/time";

/* Shared building blocks for the admin's visitor analytics (server components, no client JS). */

const nf = new Intl.NumberFormat("en-GB");
export const n = (v: number) => nf.format(Math.round(v));
export const pct = (v: number, digits = 0) => `${(v * 100).toFixed(digits)}%`;
export const share = (part: number, whole: number) => (whole ? part / whole : 0);

const SECTIONS = [
  { href: "/admin/analytics", label: "Overview" },
  { href: "/admin/analytics/periods", label: "Day, week, month, year" },
  { href: "/admin/analytics/pages", label: "Pages" },
  { href: "/admin/analytics/visitors", label: "Visitors" },
  { href: "/admin/analytics/ips", label: "IP addresses" },
  { href: "/admin/analytics/devices", label: "Devices and sources" },
];

export function AnalyticsShell({ current, range, title, intro, children, keep = {} }: {
  current: string;
  range?: Range;
  title: string;
  intro?: ReactNode;
  children: ReactNode;
  keep?: Record<string, string | undefined>;
}) {
  return (
    <div className="analytics grid gap-10">
      <nav aria-label="Visitor analytics" className="analytics-tabs">
        <ul>
          {SECTIONS.map((s) => (
            <li key={s.href}>
              <Link href={`${s.href}${range ? rangeQuery(range) : ""}`} aria-current={s.href === current ? "page" : undefined}>
                {s.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <header className="grid gap-4">
        <h1 className="text-[34px]">{title}</h1>
        {intro ? <div className="type-small text-secondary grid gap-2">{intro}</div> : null}
        {range ? <RangePicker range={range} basePath={current} keep={keep} /> : null}
      </header>
      {children}
    </div>
  );
}

export function RangePicker({ range, basePath, keep = {} }: { range: Range; basePath: string; keep?: Record<string, string | undefined> }) {
  return (
    <div className="analytics-range">
      <ul className="analytics-presets" aria-label="Date range">
        {PRESETS.map((p) => (
          <li key={p.key}>
            <Link
              href={`${basePath}${rangeQuery({ ...range, preset: p.key }, keep)}`}
              aria-current={range.preset === p.key ? "true" : undefined}
              className="analytics-chip"
            >
              {p.label}
            </Link>
          </li>
        ))}
      </ul>
      <form method="get" action={basePath} className="analytics-custom">
        {Object.entries(keep).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
        <label>
          <span>From</span>
          <input className="input" type="date" name="from" defaultValue={range.from} required />
        </label>
        <label>
          <span>To</span>
          <input className="input" type="date" name="to" defaultValue={range.to} required />
        </label>
        <label className="analytics-check">
          <input type="checkbox" name="bots" value="1" defaultChecked={range.bots} /> Include bots
        </label>
        <button type="submit" className="btn btn-secondary btn-compact">
          Apply
        </button>
      </form>
      <p className="type-small text-secondary">
        Showing <strong>{range.label}</strong>: {formatDay(range.from)} to {formatDay(range.to)} ({REPORT_TZ}).{" "}
        {range.bots ? "Bots and automated browsers are included." : "Bots and automated browsers are excluded."}
      </p>
    </div>
  );
}

export function Kpi({ label, value, previous, current, invert, help, small }: {
  label: string;
  value: string;
  current?: number;
  previous?: number;
  invert?: boolean;
  help?: string;
  /** Long values such as dates. */
  small?: boolean;
}) {
  let delta: ReactNode = null;
  if (current !== undefined && previous !== undefined) {
    if (previous === 0) delta = <span className="analytics-delta">{current ? "new" : "no change"}</span>;
    else {
      const d = (current - previous) / previous;
      const up = d > 0;
      const good = invert ? !up : up;
      delta = (
        <span className="analytics-delta" data-trend={Math.abs(d) < 0.005 ? "flat" : good ? "good" : "bad"}>
          {Math.abs(d) < 0.005 ? "no change" : `${up ? "▲" : "▼"} ${pct(Math.abs(d))}`}
          <span className="visually-hidden"> compared with the previous period</span>
        </span>
      );
    }
  }
  return (
    <div className="analytics-kpi">
      <dt>{label}</dt>
      <dd>
        <span className={small ? "analytics-kpi__value analytics-kpi__value--small" : "analytics-kpi__value"}>{value}</span>
        {delta}
        {help ? <span className="analytics-kpi__help">{help}</span> : null}
      </dd>
    </div>
  );
}

export type BarDatum = { key: string; label: string; value: number; secondary?: number; title?: string };

/**
 * Vertical bar chart (SVG). `value` is drawn as the light bar and `secondary` (if given) as the
 * dark bar in front of it. Every chart has a data table behind a disclosure for screen readers and
 * exact figures.
 */
export function BarChart({ data, valueLabel, secondaryLabel, caption, labelEvery = 1, height = 220, compact = false }: {
  data: BarDatum[];
  valueLabel: string;
  secondaryLabel?: string;
  caption: string;
  labelEvery?: number;
  height?: number;
  /** For half-width columns: a narrower drawing, so the axis text keeps its size. */
  compact?: boolean;
}) {
  const W = compact ? 520 : 960;
  const H = height;
  const padL = 44;
  const padB = 28;
  const padT = 10;
  const max = Math.max(1, ...data.map((d) => Math.max(d.value, d.secondary ?? 0)));
  const step = niceStep(max);
  const top = Math.ceil(max / step) * step;
  const plotW = W - padL - 8;
  const plotH = H - padB - padT;
  const bw = plotW / Math.max(1, data.length);
  const y = (v: number) => padT + plotH - (v / top) * plotH;
  const ticks = Array.from({ length: Math.floor(top / step) + 1 }, (_, i) => i * step);
  return (
    <figure className="analytics-chart">
      <figcaption className="analytics-chart__caption">
        <span>{caption}</span>
        <span className="analytics-legend" aria-hidden="true">
          <span data-series="a">{valueLabel}</span>
          {secondaryLabel ? <span data-series="b">{secondaryLabel}</span> : null}
        </span>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${caption}. Exact figures are in the table below.`} preserveAspectRatio="none">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={padL} x2={W - 8} y1={y(t)} y2={y(t)} className="analytics-grid" />
            <text x={padL - 8} y={y(t) + 4} textAnchor="end" className="analytics-axis">
              {n(t)}
            </text>
          </g>
        ))}
        {data.map((d, i) => {
          const x = padL + i * bw;
          const inner = Math.max(1, bw * 0.72);
          const off = (bw - inner) / 2;
          return (
            <g key={d.key}>
              <title>{`${d.title ?? d.label}: ${n(d.value)} ${valueLabel.toLowerCase()}${d.secondary !== undefined ? `, ${n(d.secondary)} ${secondaryLabel?.toLowerCase()}` : ""}`}</title>
              <rect x={x} y={padT} width={bw} height={plotH} className="analytics-hit" />
              <rect x={x + off} y={y(d.value)} width={inner} height={Math.max(0, padT + plotH - y(d.value))} className="analytics-bar-a" />
              {d.secondary !== undefined ? (
                <rect x={x + off + inner * 0.2} y={y(d.secondary)} width={inner * 0.6} height={Math.max(0, padT + plotH - y(d.secondary))} className="analytics-bar-b" />
              ) : null}
              {i % labelEvery === 0 ? (
                <text x={x + bw / 2} y={H - 8} textAnchor="middle" className="analytics-axis">
                  {d.label}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
      <details className="analytics-details">
        <summary>Show the figures</summary>
        <div className="admin-scroll" tabIndex={0} role="region" aria-label={`${caption}, figures`}>
          <table className="admin-table analytics-table">
            <thead>
              <tr>
                <th scope="col">Period</th>
                <th scope="col" className="num">{valueLabel}</th>
                {secondaryLabel ? <th scope="col" className="num">{secondaryLabel}</th> : null}
              </tr>
            </thead>
            <tbody>
              {data.map((d) => (
                <tr key={d.key}>
                  <th scope="row">{d.title ?? d.label}</th>
                  <td className="num">{n(d.value)}</td>
                  {secondaryLabel ? <td className="num">{n(d.secondary ?? 0)}</td> : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}

function niceStep(max: number) {
  const raw = max / 4;
  const mag = 10 ** Math.floor(Math.log10(raw || 1));
  const f = raw / mag;
  return Math.max(1, (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * mag);
}

export function Heatmap({ grid, rows, caption }: { grid: number[][]; rows: readonly string[]; caption: string }) {
  const max = Math.max(1, ...grid.flat());
  return (
    <figure className="analytics-chart">
      <figcaption className="analytics-chart__caption">
        <span>{caption}</span>
      </figcaption>
      <div className="admin-scroll" tabIndex={0} role="region" aria-label={caption}>
        <table className="analytics-heat">
          <thead>
            <tr>
              <td />
              {Array.from({ length: 24 }, (_, h) => (
                <th key={h} scope="col">
                  {String(h).padStart(2, "0")}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {grid.map((row, w) => (
              <tr key={rows[w]}>
                <th scope="row">{rows[w]}</th>
                {row.map((v, h) => (
                  <td key={h} title={`${rows[w]} ${String(h).padStart(2, "0")}:00: ${n(v)} page views`} data-heat={v ? Math.max(1, Math.round((v / max) * 8)) : 0}>
                    <span className="visually-hidden">{n(v)}</span>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}

/** A thin bar showing a share, for table cells. SVG attributes, because the admin's CSP refuses inline styles. */
export function ShareBar({ value }: { value: number }) {
  return (
    <svg className="analytics-share" viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <rect x="0" y="0" width="100" height="6" className="analytics-share__track" />
      <rect x="0" y="0" width={Math.max(0, Math.min(1, value)) * 100} height="6" className="analytics-share__fill" />
    </svg>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="analytics-empty">{children}</p>;
}

export function Pager({ page, size, total, href }: { page: number; size: number; total: number; href: (page: number) => string }) {
  const pages = Math.max(1, Math.ceil(total / size));
  if (pages <= 1) return null;
  return (
    <nav aria-label="Pages of results" className="analytics-pager">
      {page > 1 ? <Link href={href(page - 1)}>← Previous</Link> : <span aria-hidden="true" />}
      <span>
        Page {page} of {pages} · {n(total)} in total
      </span>
      {page < pages ? <Link href={href(page + 1)}>Next →</Link> : <span aria-hidden="true" />}
    </nav>
  );
}

export const DEVICE_LABEL: Record<string, string> = { desktop: "Desktop", mobile: "Mobile", tablet: "Tablet", bot: "Bot" };

export function countryName(code: string): string {
  if (!code) return "";
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

export function SectionHead({ title, children, id }: { title: string; children?: ReactNode; id: string }) {
  return (
    <div className="analytics-section-head">
      <h2 id={id} className="text-[26px]">
        {title}
      </h2>
      {children ? <div className="type-small text-secondary">{children}</div> : null}
    </div>
  );
}
