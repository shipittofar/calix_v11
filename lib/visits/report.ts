import "server-only";
import { visitsDb, type Row, type SqlValue } from "./db";
import { addDays, daysBetween, formatDay, isDay, today, weekdayOf } from "./time";

/**
 * Read-only queries behind the admin's visitor analytics. All statistics are counted from page
 * views and sessions filed under days in the reporting time zone (lib/visits/time.ts).
 *
 * Definitions shown in the admin:
 * - Page view: one opening of a page (client-side navigations included).
 * - Visitor: one browser, recognised by its first-party cookie (or localStorage ID).
 * - Session: a visitor's activity with gaps under 30 minutes; a new external referrer or
 *   campaign starts a new one.
 * - Engaged time: time the page was visible and in use (see lib/visit-client.ts).
 * - Bounce: a session with one page view.
 */

export type Range = { from: string; to: string; preset: string; label: string; bots: boolean };

export const PRESETS: { key: string; label: string }[] = [
  { key: "today", label: "Today" },
  { key: "yesterday", label: "Yesterday" },
  { key: "7d", label: "Last 7 days" },
  { key: "30d", label: "Last 30 days" },
  { key: "90d", label: "Last 90 days" },
  { key: "12m", label: "Last 12 months" },
  { key: "all", label: "All time" },
];

type Search = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export function resolveRange(search: Search): Range {
  const t = today();
  const bots = one(search.bots) === "1";
  const from = one(search.from);
  const to = one(search.to);
  if (isDay(from) && isDay(to)) {
    const [a, b] = from <= to ? [from, to] : [to, from];
    return { from: a, to: b, preset: "custom", label: "Custom range", bots };
  }
  const key = one(search.range) ?? "30d";
  const label = PRESETS.find((p) => p.key === key)?.label ?? "Last 30 days";
  switch (key) {
    case "today":
      return { from: t, to: t, preset: key, label, bots };
    case "yesterday":
      return { from: addDays(t, -1), to: addDays(t, -1), preset: key, label, bots };
    case "7d":
      return { from: addDays(t, -6), to: t, preset: key, label, bots };
    case "90d":
      return { from: addDays(t, -89), to: t, preset: key, label, bots };
    case "12m":
      return { from: addDays(t, -364), to: t, preset: key, label, bots };
    case "all":
      return { from: firstDay() ?? t, to: t, preset: key, label, bots };
    default:
      return { from: addDays(t, -29), to: t, preset: "30d", label: "Last 30 days", bots };
  }
}

/** The same range as URL parameters, for links that keep it. */
export function rangeQuery(r: Range, extra: Record<string, string | number | undefined> = {}): string {
  const p = new URLSearchParams();
  if (r.preset === "custom") {
    p.set("from", r.from);
    p.set("to", r.to);
  } else if (r.preset !== "30d") p.set("range", r.preset);
  if (r.bots) p.set("bots", "1");
  for (const [k, v] of Object.entries(extra)) if (v !== undefined && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
}

const num = (v: SqlValue | undefined) => Number(v ?? 0) || 0;
const str = (v: SqlValue | undefined) => (v == null ? "" : String(v));

function all(sql: string, ...params: SqlValue[]): Row[] {
  const db = visitsDb();
  if (!db) return [];
  return db.prepare(sql).all(...params);
}
function get(sql: string, ...params: SqlValue[]): Row | undefined {
  const db = visitsDb();
  if (!db) return undefined;
  return db.prepare(sql).get(...params);
}

export function firstDay(): string | null {
  const r = get("SELECT MIN(day) d FROM pageviews");
  return r?.d ? String(r.d) : null;
}

const botFilter = (r: Range) => (r.bots ? 1 : 0);

/* ---------------------------------------------------------------- Summary */

export type Summary = {
  views: number;
  visitors: number;
  newVisitors: number;
  sessions: number;
  bounces: number;
  engagedMs: number;
  avgSessionMs: number;
  avgViewMs: number;
  viewsPerSession: number;
  bounceRate: number;
  ips: number;
};

function summaryFor(from: string, to: string, bots: number): Summary {
  const v = get(
    `SELECT COUNT(*) views, COUNT(DISTINCT visitor_id) visitors, COUNT(DISTINCT ip) ips, COALESCE(SUM(engaged_ms), 0) engaged
     FROM pageviews WHERE day BETWEEN ? AND ? AND bot <= ?`,
    from,
    to,
    bots,
  );
  const s = get(
    `SELECT COUNT(*) sessions, COALESCE(SUM(pageviews = 1), 0) bounces, COALESCE(AVG(engaged_ms), 0) avg_ms, COALESCE(AVG(pageviews), 0) per
     FROM sessions WHERE day BETWEEN ? AND ? AND bot <= ?`,
    from,
    to,
    bots,
  );
  const n = get(
    `SELECT COUNT(*) n FROM visitors WHERE first_day BETWEEN ? AND ?
       AND id IN (SELECT visitor_id FROM pageviews WHERE day BETWEEN ? AND ? AND bot <= ?)`,
    from,
    to,
    from,
    to,
    bots,
  );
  const views = num(v?.views);
  const sessions = num(s?.sessions);
  return {
    views,
    visitors: num(v?.visitors),
    newVisitors: num(n?.n),
    sessions,
    bounces: num(s?.bounces),
    engagedMs: num(v?.engaged),
    avgSessionMs: num(s?.avg_ms),
    avgViewMs: views ? num(v?.engaged) / views : 0,
    viewsPerSession: num(s?.per),
    bounceRate: sessions ? num(s?.bounces) / sessions : 0,
    ips: num(v?.ips),
  };
}

export function summary(r: Range): { current: Summary; previous: Summary; previousLabel: string } {
  const len = daysBetween(r.from, r.to) + 1;
  const pFrom = addDays(r.from, -len);
  const pTo = addDays(r.from, -1);
  return {
    current: summaryFor(r.from, r.to, botFilter(r)),
    previous: summaryFor(pFrom, pTo, botFilter(r)),
    previousLabel: `${formatDay(pFrom)} to ${formatDay(pTo)}`,
  };
}

/* ---------------------------------------------------------------- Time series and periods */

export type PeriodRow = { key: string; views: number; visitors: number; sessions: number; engagedMs: number; bounces: number; newVisitors: number };

const PERIOD_KEY = {
  day: (c: string) => c,
  week: (c: string) => `date(${c}, '-' || ((CAST(strftime('%w', ${c}) AS INTEGER) + 6) % 7) || ' days')`,
  month: (c: string) => `substr(${c}, 1, 7)`,
  year: (c: string) => `substr(${c}, 1, 4)`,
} as const;
export type PeriodKind = keyof typeof PERIOD_KEY;

export function periods(kind: PeriodKind, from: string, to: string, bots: boolean): PeriodRow[] {
  const key = PERIOD_KEY[kind]("day");
  const b = bots ? 1 : 0;
  const views = all(
    `SELECT ${key} k, COUNT(*) views, COUNT(DISTINCT visitor_id) visitors, COUNT(DISTINCT session_id) sessions, COALESCE(SUM(engaged_ms), 0) engaged
     FROM pageviews WHERE day BETWEEN ? AND ? AND bot <= ? GROUP BY k`,
    from,
    to,
    b,
  );
  const sess = all(`SELECT ${key} k, COALESCE(SUM(pageviews = 1), 0) bounces FROM sessions WHERE day BETWEEN ? AND ? AND bot <= ? GROUP BY k`, from, to, b);
  const fresh = all(
    `SELECT ${PERIOD_KEY[kind]("first_day")} k, COUNT(*) n FROM visitors WHERE first_day BETWEEN ? AND ?
       AND id IN (SELECT visitor_id FROM pageviews WHERE bot <= ?) GROUP BY k`,
    from,
    to,
    b,
  );
  const bounceBy = new Map(sess.map((x) => [str(x.k), num(x.bounces)]));
  const freshBy = new Map(fresh.map((x) => [str(x.k), num(x.n)]));
  const byKey = new Map(
    views.map((x) => [
      str(x.k),
      {
        key: str(x.k),
        views: num(x.views),
        visitors: num(x.visitors),
        sessions: num(x.sessions),
        engagedMs: num(x.engaged),
        bounces: bounceBy.get(str(x.k)) ?? 0,
        newVisitors: freshBy.get(str(x.k)) ?? 0,
      },
    ]),
  );
  // Every period in the range, including empty ones, newest first.
  const keys: string[] = [];
  if (kind === "day") for (let d = to; d >= from; d = addDays(d, -1)) keys.push(d);
  else if (kind === "week") {
    for (let d = addDays(to, -weekdayOf(to)); d >= addDays(from, -weekdayOf(from)); d = addDays(d, -7)) keys.push(d);
  } else if (kind === "month") {
    let [y, m] = to.split("-").map(Number);
    const [fy, fm] = from.split("-").map(Number);
    while (y > fy || (y === fy && m >= fm)) {
      keys.push(`${y}-${String(m).padStart(2, "0")}`);
      m -= 1;
      if (m === 0) {
        m = 12;
        y -= 1;
      }
    }
  } else for (let y = Number(to.slice(0, 4)); y >= Number(from.slice(0, 4)); y--) keys.push(String(y));
  return keys.map((k) => byKey.get(k) ?? { key: k, views: 0, visitors: 0, sessions: 0, engagedMs: 0, bounces: 0, newVisitors: 0 });
}

export type Slot = { index: number; views: number; visitors: number; avgViews: number };

/** Views by weekday (0 = Monday), with the average per calendar occurrence of that weekday in the range. */
export function byWeekday(r: Range): Slot[] {
  const rows = all(
    "SELECT weekday k, COUNT(*) views, COUNT(DISTINCT visitor_id) visitors FROM pageviews WHERE day BETWEEN ? AND ? AND bot <= ? GROUP BY weekday",
    r.from,
    r.to,
    botFilter(r),
  );
  const occurrences = Array(7).fill(0);
  for (let d = r.from; d <= r.to; d = addDays(d, 1)) occurrences[weekdayOf(d)]++;
  return Array.from({ length: 7 }, (_, i) => {
    const x = rows.find((row) => num(row.k) === i);
    const views = num(x?.views);
    return { index: i, views, visitors: num(x?.visitors), avgViews: occurrences[i] ? views / occurrences[i] : 0 };
  });
}

export function byHour(r: Range): Slot[] {
  const rows = all(
    "SELECT hour k, COUNT(*) views, COUNT(DISTINCT visitor_id) visitors FROM pageviews WHERE day BETWEEN ? AND ? AND bot <= ? GROUP BY hour",
    r.from,
    r.to,
    botFilter(r),
  );
  const days = daysBetween(r.from, r.to) + 1;
  return Array.from({ length: 24 }, (_, i) => {
    const x = rows.find((row) => num(row.k) === i);
    const views = num(x?.views);
    return { index: i, views, visitors: num(x?.visitors), avgViews: views / days };
  });
}

/** 7 × 24 grid of page views (weekday × hour). */
export function heatmap(r: Range): number[][] {
  const grid = Array.from({ length: 7 }, () => Array(24).fill(0) as number[]);
  for (const x of all(
    "SELECT weekday w, hour h, COUNT(*) n FROM pageviews WHERE day BETWEEN ? AND ? AND bot <= ? GROUP BY weekday, hour",
    r.from,
    r.to,
    botFilter(r),
  )) {
    grid[num(x.w)][num(x.h)] = num(x.n);
  }
  return grid;
}

/* ---------------------------------------------------------------- Pages */

export type PageRow = {
  path: string;
  title: string;
  views: number;
  visitors: number;
  engagedMs: number;
  avgMs: number;
  scroll: number;
  entries: number;
  exits: number;
};

export function topPages(r: Range, limit = 50): PageRow[] {
  const rows = all(
    `SELECT path, MAX(title) title, COUNT(*) views, COUNT(DISTINCT visitor_id) visitors, COALESCE(SUM(engaged_ms), 0) engaged,
       COALESCE(AVG(engaged_ms), 0) avg_ms, COALESCE(AVG(scroll), 0) scroll
     FROM pageviews WHERE day BETWEEN ? AND ? AND bot <= ? GROUP BY path ORDER BY views DESC, path LIMIT ?`,
    r.from,
    r.to,
    botFilter(r),
    limit,
  );
  const entries = new Map(
    all("SELECT entry_path p, COUNT(*) n FROM sessions WHERE day BETWEEN ? AND ? AND bot <= ? GROUP BY entry_path", r.from, r.to, botFilter(r)).map((x) => [str(x.p), num(x.n)]),
  );
  const exits = new Map(
    all("SELECT exit_path p, COUNT(*) n FROM sessions WHERE day BETWEEN ? AND ? AND bot <= ? GROUP BY exit_path", r.from, r.to, botFilter(r)).map((x) => [str(x.p), num(x.n)]),
  );
  return rows.map((x) => ({
    path: str(x.path),
    title: str(x.title),
    views: num(x.views),
    visitors: num(x.visitors),
    engagedMs: num(x.engaged),
    avgMs: num(x.avg_ms),
    scroll: num(x.scroll),
    entries: entries.get(str(x.path)) ?? 0,
    exits: exits.get(str(x.path)) ?? 0,
  }));
}

/* ---------------------------------------------------------------- Breakdowns */

export type BreakdownRow = { label: string; sessions: number; visitors: number; views: number };

const BREAKDOWNS = {
  device: "device",
  browser: "browser",
  browserVersion: "browser || CASE WHEN browser_version <> '' THEN ' ' || browser_version ELSE '' END",
  os: "os",
  osVersion: "os || CASE WHEN os_version <> '' THEN ' ' || os_version ELSE '' END",
  model: "model",
  screen: "screen",
  lang: "lang",
  tz: "tz",
  country: "country",
  source: "CASE WHEN ref_host = '' THEN '' ELSE ref_host END",
  campaign: "CASE WHEN utm_source = '' AND utm_campaign = '' THEN '' ELSE utm_source || ' / ' || utm_medium || ' / ' || utm_campaign END",
  entry: "entry_path",
} as const;
export type BreakdownKind = keyof typeof BREAKDOWNS;

export function breakdown(kind: BreakdownKind, r: Range, limit = 15): BreakdownRow[] {
  const expr = BREAKDOWNS[kind];
  return all(
    `SELECT ${expr} label, COUNT(*) sessions, COUNT(DISTINCT visitor_id) visitors, COALESCE(SUM(pageviews), 0) views
     FROM sessions WHERE day BETWEEN ? AND ? AND bot <= ? GROUP BY label ORDER BY sessions DESC, label LIMIT ?`,
    r.from,
    r.to,
    botFilter(r),
    limit,
  ).map((x) => ({ label: str(x.label), sessions: num(x.sessions), visitors: num(x.visitors), views: num(x.views) }));
}

export type EventRow = { name: string; count: number; visitors: number };
export function eventTotals(r: Range): EventRow[] {
  return all(
    "SELECT name, COUNT(*) n, COUNT(DISTINCT visitor_id) v FROM events WHERE day BETWEEN ? AND ? AND bot <= ? GROUP BY name ORDER BY n DESC",
    r.from,
    r.to,
    botFilter(r),
  ).map((x) => ({ name: str(x.name), count: num(x.n), visitors: num(x.v) }));
}

/* ---------------------------------------------------------------- Live */

export type LiveRow = { visitorId: string; ip: string; path: string; device: string; browser: string; os: string; country: string; last: number; started: number };

export function live(minutes = 5): LiveRow[] {
  const since = Date.now() - minutes * 60_000;
  const rows = all(
    `SELECT p.visitor_id, p.ip, p.path, p.last, s.started, s.device, s.browser, s.os, s.country
     FROM pageviews p JOIN sessions s ON s.id = p.session_id
     WHERE p.last >= ? AND p.bot = 0 ORDER BY p.last DESC LIMIT 200`,
    since,
  );
  const seen = new Set<string>();
  const out: LiveRow[] = [];
  for (const x of rows) {
    const id = str(x.visitor_id);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ visitorId: id, ip: str(x.ip), path: str(x.path), device: str(x.device), browser: str(x.browser), os: str(x.os), country: str(x.country), last: num(x.last), started: num(x.started) });
  }
  return out;
}

/* ---------------------------------------------------------------- Visitors and addresses */

export type VisitorRow = {
  id: string;
  views: number;
  sessions: number;
  engagedMs: number;
  first: number;
  last: number;
  ips: number;
  lastIp: string;
  device: string;
  browser: string;
  os: string;
  model: string;
  country: string;
  returning: boolean;
  topPath: string;
};

export type ListQuery = { q: string; sort: string; page: number; size: number };

const VISITOR_SORT: Record<string, string> = {
  last: "last DESC",
  views: "views DESC, last DESC",
  time: "engaged DESC, last DESC",
  sessions: "sessions DESC, last DESC",
  first: "first ASC",
};

/** Picks the visitors (or addresses) with a matching page view in the range; their totals stay complete. */
function searchClause(q: string, col: "visitor_id" | "ip", r: Range): { sql: string; params: SqlValue[] } {
  const term = q.trim().slice(0, 100);
  if (!term) return { sql: "", params: [] };
  const like = `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  return {
    sql: ` AND p.${col} IN (SELECT ${col} FROM pageviews WHERE day BETWEEN ? AND ? AND (ip LIKE ? ESCAPE '\\' OR visitor_id LIKE ? ESCAPE '\\' OR path LIKE ? ESCAPE '\\'))`,
    params: [r.from, r.to, like, like, like],
  };
}

export function visitors(r: Range, lq: ListQuery): { rows: VisitorRow[]; total: number } {
  const s = searchClause(lq.q, "visitor_id", r);
  const base = `FROM pageviews p WHERE p.day BETWEEN ? AND ? AND p.bot <= ?${s.sql}`;
  const params: SqlValue[] = [r.from, r.to, botFilter(r), ...s.params];
  const total = num(get(`SELECT COUNT(DISTINCT p.visitor_id) n ${base}`, ...params)?.n);
  const rows = all(
    `SELECT p.visitor_id id, COUNT(*) views, COUNT(DISTINCT p.session_id) sessions, COALESCE(SUM(p.engaged_ms), 0) engaged,
       MIN(p.ts) first, MAX(p.ts) last, COUNT(DISTINCT p.ip) ips
     ${base} GROUP BY p.visitor_id ORDER BY ${VISITOR_SORT[lq.sort] ?? VISITOR_SORT.last} LIMIT ? OFFSET ?`,
    ...params,
    lq.size,
    (lq.page - 1) * lq.size,
  );
  return { rows: rows.map((x) => enrichVisitor(x, r)), total };
}

function enrichVisitor(x: Row, r: Range): VisitorRow {
  const id = str(x.id);
  const s = get("SELECT device, browser, browser_version, os, os_version, model, country FROM sessions WHERE visitor_id = ? ORDER BY last DESC LIMIT 1", id);
  const lastIp = get("SELECT ip FROM pageviews WHERE visitor_id = ? ORDER BY ts DESC LIMIT 1", id);
  const v = get("SELECT first_day, first_seen FROM visitors WHERE id = ?", id);
  const top = get(
    "SELECT path FROM pageviews WHERE visitor_id = ? AND day BETWEEN ? AND ? GROUP BY path ORDER BY SUM(engaged_ms) DESC, COUNT(*) DESC LIMIT 1",
    id,
    r.from,
    r.to,
  );
  return {
    id,
    views: num(x.views),
    sessions: num(x.sessions),
    engagedMs: num(x.engaged),
    // First visit ever, not just within the range.
    first: num(v?.first_seen) || num(x.first),
    last: num(x.last),
    ips: num(x.ips),
    lastIp: str(lastIp?.ip),
    device: str(s?.device),
    browser: [str(s?.browser), str(s?.browser_version)].filter(Boolean).join(" "),
    os: [str(s?.os), str(s?.os_version)].filter(Boolean).join(" "),
    model: str(s?.model),
    country: str(s?.country),
    returning: str(v?.first_day) < r.from,
    topPath: str(top?.path),
  };
}

export type IpRow = { ip: string; views: number; visitors: number; sessions: number; engagedMs: number; first: number; last: number; devices: string; country: string; bot: boolean };

const IP_SORT: Record<string, string> = {
  last: "last DESC",
  views: "views DESC, last DESC",
  time: "engaged DESC, last DESC",
  visitors: "visitors DESC, views DESC",
  first: "first ASC",
};

export function addresses(r: Range, lq: ListQuery): { rows: IpRow[]; total: number } {
  const s = searchClause(lq.q, "ip", r);
  const base = `FROM pageviews p WHERE p.day BETWEEN ? AND ? AND p.bot <= ?${s.sql}`;
  const params: SqlValue[] = [r.from, r.to, botFilter(r), ...s.params];
  const total = num(get(`SELECT COUNT(DISTINCT p.ip) n ${base}`, ...params)?.n);
  const rows = all(
    `SELECT p.ip ip, COUNT(*) views, COUNT(DISTINCT p.visitor_id) visitors, COUNT(DISTINCT p.session_id) sessions,
       COALESCE(SUM(p.engaged_ms), 0) engaged, MIN(p.ts) first, MAX(p.ts) last, MAX(p.bot) bot
     ${base} GROUP BY p.ip ORDER BY ${IP_SORT[lq.sort] ?? IP_SORT.last} LIMIT ? OFFSET ?`,
    ...params,
    lq.size,
    (lq.page - 1) * lq.size,
  );
  return {
    total,
    rows: rows.map((x) => {
      const ip = str(x.ip);
      const dev = all("SELECT DISTINCT device, os, country FROM sessions WHERE ip = ? ORDER BY last DESC LIMIT 4", ip);
      return {
        ip,
        views: num(x.views),
        visitors: num(x.visitors),
        sessions: num(x.sessions),
        engagedMs: num(x.engaged),
        first: num(x.first),
        last: num(x.last),
        bot: num(x.bot) > 0,
        devices: [...new Set(dev.map((d) => [str(d.device), str(d.os)].filter(Boolean).join(" · ")))].join(", "),
        country: str(dev.find((d) => str(d.country))?.country),
      };
    }),
  };
}

/* ---------------------------------------------------------------- Detail: one visitor or one address */

export type Subject = { kind: "visitor"; id: string } | { kind: "ip"; ip: string };

const where = (s: Subject) => (s.kind === "visitor" ? { col: "visitor_id", val: s.id } : { col: "ip", val: s.ip });

export type DetailSummary = { views: number; sessions: number; engagedMs: number; first: number; last: number; visitors: number; ips: number; pages: number; bot: boolean };

export function detailSummary(s: Subject): DetailSummary | null {
  const w = where(s);
  const x = get(
    `SELECT COUNT(*) views, COUNT(DISTINCT session_id) sessions, COALESCE(SUM(engaged_ms), 0) engaged, MIN(ts) first, MAX(ts) last,
       COUNT(DISTINCT visitor_id) visitors, COUNT(DISTINCT ip) ips, COUNT(DISTINCT path) pages, MAX(bot) bot
     FROM pageviews WHERE ${w.col} = ?`,
    w.val,
  );
  if (!x || !num(x.views)) return null;
  return {
    views: num(x.views),
    sessions: num(x.sessions),
    engagedMs: num(x.engaged),
    first: num(x.first),
    last: num(x.last),
    visitors: num(x.visitors),
    ips: num(x.ips),
    pages: num(x.pages),
    bot: num(x.bot) > 0,
  };
}

export type DetailPage = { path: string; title: string; views: number; engagedMs: number; avgMs: number; scroll: number; last: number };
export function detailPages(s: Subject): DetailPage[] {
  const w = where(s);
  return all(
    `SELECT path, MAX(title) title, COUNT(*) views, COALESCE(SUM(engaged_ms), 0) engaged, COALESCE(AVG(engaged_ms), 0) avg_ms, MAX(scroll) scroll, MAX(ts) last
     FROM pageviews WHERE ${w.col} = ? GROUP BY path ORDER BY engaged DESC, views DESC LIMIT 200`,
    w.val,
  ).map((x) => ({ path: str(x.path), title: str(x.title), views: num(x.views), engagedMs: num(x.engaged), avgMs: num(x.avg_ms), scroll: num(x.scroll), last: num(x.last) }));
}

export type DetailIp = { ip: string; views: number; engagedMs: number; first: number; last: number; country: string };
/** Addresses a visitor used. */
export function visitorIps(id: string): DetailIp[] {
  return all(
    `SELECT p.ip, COUNT(*) views, COALESCE(SUM(p.engaged_ms), 0) engaged, MIN(p.ts) first, MAX(p.ts) last,
       (SELECT country FROM sessions WHERE ip = p.ip AND country <> '' LIMIT 1) country
     FROM pageviews p WHERE p.visitor_id = ? GROUP BY p.ip ORDER BY last DESC`,
    id,
  ).map((x) => ({ ip: str(x.ip), views: num(x.views), engagedMs: num(x.engaged), first: num(x.first), last: num(x.last), country: str(x.country) }));
}

export type DetailVisitor = { id: string; views: number; engagedMs: number; first: number; last: number; device: string };
/** Visitors (browsers) seen at an address. */
export function ipVisitors(ip: string): DetailVisitor[] {
  return all(
    `SELECT p.visitor_id id, COUNT(*) views, COALESCE(SUM(p.engaged_ms), 0) engaged, MIN(p.ts) first, MAX(p.ts) last,
       (SELECT device || ' · ' || browser || ' · ' || os FROM sessions WHERE visitor_id = p.visitor_id ORDER BY last DESC LIMIT 1) device
     FROM pageviews p WHERE p.ip = ? GROUP BY p.visitor_id ORDER BY last DESC LIMIT 200`,
    ip,
  ).map((x) => ({ id: str(x.id), views: num(x.views), engagedMs: num(x.engaged), first: num(x.first), last: num(x.last), device: str(x.device) }));
}

export type DetailDevice = {
  device: string;
  model: string;
  browser: string;
  os: string;
  screen: string;
  viewport: string;
  dpr: number;
  touch: number;
  lang: string;
  tz: string;
  country: string;
  ua: string;
  sessions: number;
  last: number;
};
export function detailDevices(s: Subject): DetailDevice[] {
  const w = where(s);
  return all(
    `SELECT device, model, browser || CASE WHEN browser_version <> '' THEN ' ' || browser_version ELSE '' END b,
       os || CASE WHEN os_version <> '' THEN ' ' || os_version ELSE '' END o,
       screen, MAX(viewport) viewport, MAX(dpr) dpr, MAX(touch) touch,
       GROUP_CONCAT(DISTINCT NULLIF(lang, '')) lang, GROUP_CONCAT(DISTINCT NULLIF(tz, '')) tz, GROUP_CONCAT(DISTINCT NULLIF(country, '')) country,
       MAX(ua) ua, COUNT(*) sessions, MAX(last) last
     FROM sessions WHERE ${w.col} = ? GROUP BY device, model, b, o, screen ORDER BY last DESC LIMIT 50`,
    w.val,
  ).map((x) => ({
    device: str(x.device),
    model: str(x.model),
    browser: str(x.b),
    os: str(x.o),
    screen: str(x.screen),
    viewport: str(x.viewport),
    dpr: num(x.dpr),
    touch: num(x.touch),
    lang: str(x.lang).replaceAll(",", ", "),
    tz: str(x.tz).replaceAll(",", ", "),
    country: str(x.country),
    ua: str(x.ua),
    sessions: num(x.sessions),
    last: num(x.last),
  }));
}

export type SessionView = { path: string; title: string; ts: number; engagedMs: number; scroll: number; ip: string };
export type SessionDetail = {
  id: string;
  visitorId: string;
  started: number;
  last: number;
  ip: string;
  device: string;
  browser: string;
  os: string;
  referrer: string;
  refHost: string;
  campaign: string;
  pageviews: number;
  engagedMs: number;
  views: SessionView[];
  events: { name: string; ts: number; path: string; props: string }[];
};

/** The latest sessions, each with its page views in order. */
export function detailSessions(s: Subject, limit = 30): SessionDetail[] {
  const w = where(s);
  const sessions =
    s.kind === "visitor"
      ? all("SELECT * FROM sessions WHERE visitor_id = ? ORDER BY started DESC LIMIT ?", s.id, limit)
      : all("SELECT * FROM sessions WHERE id IN (SELECT DISTINCT session_id FROM pageviews WHERE ip = ?) ORDER BY started DESC LIMIT ?", s.ip, limit);
  return sessions.map((x) => {
    const id = str(x.id);
    const views = all(`SELECT path, title, ts, engaged_ms, scroll, ip FROM pageviews WHERE session_id = ? ORDER BY ts ASC LIMIT 500`, id).map((v) => ({
      path: str(v.path),
      title: str(v.title),
      ts: num(v.ts),
      engagedMs: num(v.engaged_ms),
      scroll: num(v.scroll),
      ip: str(v.ip),
    }));
    const events = all("SELECT name, ts, path, props FROM events WHERE session_id = ? ORDER BY ts ASC LIMIT 100", id).map((e) => ({
      name: str(e.name),
      ts: num(e.ts),
      path: str(e.path),
      props: str(e.props),
    }));
    void w;
    return {
      id,
      visitorId: str(x.visitor_id),
      started: num(x.started),
      last: num(x.last),
      ip: str(x.ip),
      device: [str(x.device), str(x.model)].filter(Boolean).join(" · "),
      browser: [str(x.browser), str(x.browser_version)].filter(Boolean).join(" "),
      os: [str(x.os), str(x.os_version)].filter(Boolean).join(" "),
      referrer: str(x.referrer),
      refHost: str(x.ref_host),
      campaign: [str(x.utm_source), str(x.utm_medium), str(x.utm_campaign)].filter(Boolean).join(" / "),
      pageviews: num(x.pageviews),
      engagedMs: num(x.engaged_ms),
      views,
      events,
    };
  });
}

/** Daily page views for one visitor, address or page over the last `days` days. */
export function dailyFor(filter: { col: "visitor_id" | "ip" | "path"; val: string }, from: string, to: string, bots = 1): PeriodRow[] {
  const rows = all(
    `SELECT day k, COUNT(*) views, COUNT(DISTINCT visitor_id) visitors, COUNT(DISTINCT session_id) sessions, COALESCE(SUM(engaged_ms), 0) engaged
     FROM pageviews WHERE ${filter.col} = ? AND day BETWEEN ? AND ? AND bot <= ? GROUP BY day`,
    filter.val,
    from,
    to,
    bots,
  );
  const by = new Map(rows.map((x) => [str(x.k), x]));
  const out: PeriodRow[] = [];
  for (let d = to; d >= from; d = addDays(d, -1)) {
    const x = by.get(d);
    out.push({ key: d, views: num(x?.views), visitors: num(x?.visitors), sessions: num(x?.sessions), engagedMs: num(x?.engaged), bounces: 0, newVisitors: 0 });
  }
  return out;
}

/* ---------------------------------------------------------------- Detail: one page */

export function pageSummary(path: string, r: Range) {
  const x = get(
    `SELECT COUNT(*) views, COUNT(DISTINCT visitor_id) visitors, COUNT(DISTINCT session_id) sessions, COALESCE(SUM(engaged_ms), 0) engaged,
       COALESCE(AVG(engaged_ms), 0) avg_ms, COALESCE(AVG(scroll), 0) scroll, MAX(title) title
     FROM pageviews WHERE path = ? AND day BETWEEN ? AND ? AND bot <= ?`,
    path,
    r.from,
    r.to,
    botFilter(r),
  );
  const entries = get("SELECT COUNT(*) n FROM sessions WHERE entry_path = ? AND day BETWEEN ? AND ? AND bot <= ?", path, r.from, r.to, botFilter(r));
  const exits = get("SELECT COUNT(*) n FROM sessions WHERE exit_path = ? AND day BETWEEN ? AND ? AND bot <= ?", path, r.from, r.to, botFilter(r));
  const bounces = get("SELECT COUNT(*) n FROM sessions WHERE entry_path = ? AND pageviews = 1 AND day BETWEEN ? AND ? AND bot <= ?", path, r.from, r.to, botFilter(r));
  return {
    title: str(x?.title),
    views: num(x?.views),
    visitors: num(x?.visitors),
    sessions: num(x?.sessions),
    engagedMs: num(x?.engaged),
    avgMs: num(x?.avg_ms),
    scroll: num(x?.scroll),
    entries: num(entries?.n),
    exits: num(exits?.n),
    bounces: num(bounces?.n),
  };
}

export type FlowRow = { path: string; views: number };
/** Where visitors came from before this page (within the site), and where they went next. */
export function pageFlow(path: string, r: Range): { before: FlowRow[]; after: FlowRow[] } {
  const before = all(
    "SELECT prev_path path, COUNT(*) n FROM pageviews WHERE path = ? AND day BETWEEN ? AND ? AND bot <= ? GROUP BY prev_path ORDER BY n DESC LIMIT 10",
    path,
    r.from,
    r.to,
    botFilter(r),
  ).map((x) => ({ path: str(x.path), views: num(x.n) }));
  const after = all(
    "SELECT path, COUNT(*) n FROM pageviews WHERE prev_path = ? AND day BETWEEN ? AND ? AND bot <= ? GROUP BY path ORDER BY n DESC LIMIT 10",
    path,
    r.from,
    r.to,
    botFilter(r),
  ).map((x) => ({ path: str(x.path), views: num(x.n) }));
  return { before, after };
}

export function pageVisitors(path: string, r: Range, limit = 100) {
  return all(
    `SELECT visitor_id id, COUNT(*) views, COALESCE(SUM(engaged_ms), 0) engaged, MAX(ts) last,
       (SELECT ip FROM pageviews q WHERE q.visitor_id = p.visitor_id AND q.path = p.path ORDER BY ts DESC LIMIT 1) ip
     FROM pageviews p WHERE path = ? AND day BETWEEN ? AND ? AND bot <= ? GROUP BY visitor_id ORDER BY engaged DESC LIMIT ?`,
    path,
    r.from,
    r.to,
    botFilter(r),
    limit,
  ).map((x) => ({ id: str(x.id), views: num(x.views), engagedMs: num(x.engaged), last: num(x.last), ip: str(x.ip) }));
}

/* ---------------------------------------------------------------- Export */

export function exportRows(r: Range): Row[] {
  return all(
    `SELECT p.ts, p.day, p.hour, p.path, p.title, p.prev_path, p.ip, p.visitor_id, p.session_id, p.engaged_ms, p.scroll, p.bot,
       s.device, s.model, s.browser, s.browser_version, s.os, s.os_version, s.screen, s.viewport, s.lang, s.tz, s.country,
       s.ref_host, s.referrer, s.utm_source, s.utm_medium, s.utm_campaign
     FROM pageviews p LEFT JOIN sessions s ON s.id = p.session_id
     WHERE p.day BETWEEN ? AND ? AND p.bot <= ? ORDER BY p.ts ASC LIMIT 200000`,
    r.from,
    r.to,
    botFilter(r),
  );
}

export function totalStored(): { views: number; first: string | null } {
  const x = get("SELECT COUNT(*) n, MIN(day) d FROM pageviews");
  return { views: num(x?.n), first: x?.d ? String(x.d) : null };
}
