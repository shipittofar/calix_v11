import "server-only";
import { randomBytes } from "node:crypto";
import { dayParts } from "./time";
import { correctForTouch, parseAgent, type ClientHints } from "./ua";
import { inTransaction, tidy, visitsDb, type DatabaseSyncType, type StatementSync } from "./db";

/**
 * Writes what the page reports (components/analytics/VisitTracker.tsx through /api/visit):
 *
 * - `view`: a page was opened. Joins the visitor's open session (activity within the last 30
 *   minutes) or starts a new one, which records the device, referrer and campaign.
 * - `ping`: engaged time and scroll depth for an open page view, sent every 15 s while the page is
 *   in use and when it is left. Engaged time counts only while the tab is visible and the visitor
 *   has interacted within the last two minutes, and can never exceed the time since the view began.
 * - `event`: a conversion event from lib/analytics.ts (closed, non-personal properties).
 *
 * Every write checks that the page view belongs to the visitor sending it.
 */

export const SESSION_GAP_MS = 30 * 60 * 1000;
const PING_WINDOW_MS = 12 * 60 * 60 * 1000;

/** Raw IP addresses and visits are kept this long (ANALYTICS_RETENTION_DAYS, default 395 = 13 months). */
export const RETENTION_DAYS = (() => {
  const n = Number(process.env.ANALYTICS_RETENTION_DAYS);
  return Number.isInteger(n) && n >= 1 && n <= 3650 ? n : 395;
})();

export type ViewInput = {
  id: string;
  path: string;
  title: string;
  prev: string;
  referrer: string;
  utm: Partial<Record<"source" | "medium" | "campaign" | "term" | "content", string>>;
  screen: string;
  viewport: string;
  dpr: number;
  touch: number;
  lang: string;
  tz: string;
  webdriver: boolean;
  hints?: ClientHints;
};

export type Context = { visitorId: string; ip: string; ua: string; country: string; host: string; now: number };

export const newId = () => randomBytes(12).toString("base64url");

type Statements = Record<
  | "visitorGet"
  | "visitorInsert"
  | "visitorTouch"
  | "openSession"
  | "sessionInsert"
  | "sessionView"
  | "viewGet"
  | "viewInsert"
  | "viewPing"
  | "sessionPing"
  | "eventInsert",
  StatementSync
>;
let cached: { db: DatabaseSyncType; st: Statements } | null = null;

function statements(db: DatabaseSyncType): Statements {
  if (cached?.db === db) return cached.st;
  const st: Statements = {
    visitorGet: db.prepare("SELECT id FROM visitors WHERE id = ?"),
    visitorInsert: db.prepare("INSERT INTO visitors (id, first_seen, first_day, last_seen) VALUES (?, ?, ?, ?)"),
    visitorTouch: db.prepare("UPDATE visitors SET last_seen = MAX(last_seen, ?) WHERE id = ?"),
    openSession: db.prepare("SELECT id, bot FROM sessions WHERE visitor_id = ? AND last >= ? ORDER BY last DESC LIMIT 1"),
    sessionInsert: db.prepare(
      `INSERT INTO sessions (id, visitor_id, started, last, day, ip, country, ua, browser, browser_version, os, os_version, device, model,
         screen, viewport, dpr, touch, lang, tz, referrer, ref_host, utm_source, utm_medium, utm_campaign, utm_term, utm_content,
         entry_path, exit_path, pageviews, engaged_ms, bot)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?)`,
    ),
    sessionView: db.prepare("UPDATE sessions SET last = MAX(last, ?), exit_path = ?, pageviews = pageviews + 1 WHERE id = ?"),
    viewGet: db.prepare("SELECT id, session_id, ts, path, bot FROM pageviews WHERE id = ? AND visitor_id = ?"),
    viewInsert: db.prepare(
      `INSERT OR IGNORE INTO pageviews (id, session_id, visitor_id, ts, last, day, hour, weekday, path, title, prev_path, ip, engaged_ms, scroll, bot)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?)`,
    ),
    viewPing: db.prepare(
      `UPDATE pageviews SET engaged_ms = MAX(engaged_ms, ?), scroll = MAX(scroll, ?), last = MAX(last, ?),
         title = CASE WHEN ? <> '' THEN ? ELSE title END
       WHERE id = ?`,
    ),
    sessionPing: db.prepare(
      "UPDATE sessions SET last = MAX(last, ?), engaged_ms = (SELECT COALESCE(SUM(engaged_ms), 0) FROM pageviews WHERE session_id = ?) WHERE id = ?",
    ),
    eventInsert: db.prepare(
      "INSERT INTO events (pageview_id, session_id, visitor_id, ts, day, name, path, props, bot) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ),
  };
  cached = { db, st };
  return st;
}

function refHost(referrer: string, ownHost: string): string {
  if (!referrer) return "";
  try {
    const u = new URL(referrer);
    const host = u.hostname.replace(/^www\./, "").toLowerCase();
    return host === ownHost.replace(/^www\./, "").toLowerCase() ? "" : host.slice(0, 120);
  } catch {
    return "";
  }
}

function stripReferrer(referrer: string): string {
  // Only the origin and path: query strings can carry search terms, emails or tokens.
  try {
    const u = new URL(referrer);
    return `${u.origin}${u.pathname}`.slice(0, 300);
  } catch {
    return "";
  }
}

export function recordView(input: ViewInput, ctx: Context): boolean {
  const db = visitsDb();
  if (!db) return false;
  const st = statements(db);
  const { day, hour, weekday } = dayParts(ctx.now);
  const agent = correctForTouch(parseAgent(ctx.ua, input.hints, input.webdriver), input.touch);
  const bot = agent.bot ? 1 : 0;

  inTransaction(db, () => {
    if (st.visitorGet.get(ctx.visitorId)) st.visitorTouch.run(ctx.now, ctx.visitorId);
    else st.visitorInsert.run(ctx.visitorId, ctx.now, day, ctx.now);

    const open = st.openSession.get(ctx.visitorId, ctx.now - SESSION_GAP_MS);
    // An external referrer or a new campaign starts a new session, as in common analytics tools.
    const host = refHost(input.referrer, ctx.host);
    const campaign = Boolean(input.utm.source || input.utm.campaign);
    let sessionId = open && !host && !campaign ? String(open.id) : "";
    if (!sessionId) {
      sessionId = newId();
      st.sessionInsert.run(
        sessionId,
        ctx.visitorId,
        ctx.now,
        ctx.now,
        day,
        ctx.ip,
        ctx.country,
        ctx.ua.slice(0, 512),
        agent.browser,
        agent.browserVersion,
        agent.os,
        agent.osVersion,
        agent.device,
        agent.model,
        input.screen,
        input.viewport,
        input.dpr,
        input.touch,
        input.lang,
        input.tz,
        host ? stripReferrer(input.referrer) : "",
        host,
        input.utm.source ?? "",
        input.utm.medium ?? "",
        input.utm.campaign ?? "",
        input.utm.term ?? "",
        input.utm.content ?? "",
        input.path,
        input.path,
        bot,
      );
    }
    const inserted = st.viewInsert.run(
      input.id,
      sessionId,
      ctx.visitorId,
      ctx.now,
      ctx.now,
      day,
      hour,
      weekday,
      input.path,
      input.title,
      input.prev,
      ctx.ip,
      bot,
    );
    if (Number(inserted.changes) > 0) st.sessionView.run(ctx.now, input.path, sessionId);
  });
  maybePrune(db, ctx.now);
  return true;
}

export function recordPing(p: { id: string; ms: number; scroll: number; title: string }, ctx: Context): boolean {
  const db = visitsDb();
  if (!db) return false;
  const st = statements(db);
  const view = st.viewGet.get(p.id, ctx.visitorId);
  if (!view || ctx.now - Number(view.ts) > PING_WINDOW_MS) return false;
  // Engaged time can't exceed the time since the view began (plus a little clock slack).
  const ms = Math.min(Math.max(0, Math.round(p.ms)), ctx.now - Number(view.ts) + 5000);
  const scroll = Math.min(100, Math.max(0, Math.round(p.scroll)));
  inTransaction(db, () => {
    st.viewPing.run(ms, scroll, ctx.now, p.title, p.title, p.id);
    st.sessionPing.run(ctx.now, String(view.session_id), String(view.session_id));
    st.visitorTouch.run(ctx.now, ctx.visitorId);
  });
  return true;
}

export function recordEvent(e: { pv: string; name: string; props: Record<string, string> }, ctx: Context): boolean {
  const db = visitsDb();
  if (!db) return false;
  const st = statements(db);
  const view = st.viewGet.get(e.pv, ctx.visitorId);
  if (!view || ctx.now - Number(view.ts) > PING_WINDOW_MS) return false;
  st.eventInsert.run(e.pv, String(view.session_id), ctx.visitorId, ctx.now, dayParts(ctx.now).day, e.name, String(view.path), JSON.stringify(e.props), Number(view.bot));
  return true;
}

let lastPrune = 0;
/** Deletes visits older than RETENTION_DAYS, at most every six hours. */
function maybePrune(db: DatabaseSyncType, now: number) {
  if (now - lastPrune < 6 * 60 * 60 * 1000) return;
  lastPrune = now;
  try {
    const cutoff = now - RETENTION_DAYS * 86_400_000;
    inTransaction(db, () => {
      const touched = db.prepare("SELECT DISTINCT session_id FROM pageviews WHERE ts < ?").all(cutoff).map((r) => String(r.session_id));
      db.prepare("DELETE FROM pageviews WHERE ts < ?").run(cutoff);
      db.prepare("DELETE FROM events WHERE ts < ?").run(cutoff);
      tidy(db, touched);
    });
  } catch (error) {
    console.error(`[visits] retention clean-up failed: ${error instanceof Error ? error.message : error}`);
  }
}
