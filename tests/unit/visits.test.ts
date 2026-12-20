// Visit statistics: device parsing, calendar buckets, and recording → reporting end to end in a
// temporary SETTINGS_DIR (sessions, engaged-time limits, ownership checks, periods, erasure).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "calix-visits-"));
process.env.SETTINGS_DIR = dir;
process.env.ANALYTICS_TIMEZONE = "Europe/London";

const { parseAgent, correctForTouch } = await import("../../lib/visits/ua");
const time = await import("../../lib/visits/time");
const rec = await import("../../lib/visits/record");
const report = await import("../../lib/visits/report");
const { deleteVisitorData, deleteIpData } = await import("../../lib/visits/erase");

// The database stays open until the process exits (Windows refuses to delete an open file).
process.on("exit", () => {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    // left in the temp folder
  }
});

const CHROME_WIN = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const SAFARI_IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const SAMSUNG = "Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36";
const IPAD_AS_MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15";

test("user agents: browser, system, device and model", () => {
  assert.deepEqual(
    { ...parseAgent(CHROME_WIN) },
    { browser: "Chrome", browserVersion: "131", os: "Windows", osVersion: "10", device: "desktop", model: "", bot: false },
  );
  const iphone = parseAgent(SAFARI_IPHONE);
  assert.equal(iphone.browser, "Safari");
  assert.equal(iphone.os, "iOS");
  assert.equal(iphone.osVersion, "17.5");
  assert.equal(iphone.device, "mobile");
  assert.equal(iphone.model, "iPhone");
  const samsung = parseAgent(SAMSUNG);
  assert.equal(samsung.browser, "Samsung Internet");
  assert.equal(samsung.model, "SM-S918B");
  assert.equal(samsung.os, "Android");
  assert.equal(correctForTouch(parseAgent(IPAD_AS_MAC), 5).os, "iPadOS");
  assert.equal(correctForTouch(parseAgent(IPAD_AS_MAC), 5).device, "tablet");
});

test("client hints correct what Chromium freezes (Windows 11, Android model)", () => {
  assert.equal(parseAgent(CHROME_WIN, { platform: "Windows", platformVersion: "15.0.0" }).osVersion, "11");
  assert.equal(parseAgent(CHROME_WIN, { platform: "Windows", platformVersion: "10.0.0" }).osVersion, "10");
  assert.equal(parseAgent("Mozilla/5.0 (Linux; Android 10; K) Chrome/131.0 Mobile Safari/537.36", { platform: "Android", platformVersion: "14", model: "Pixel 8" }).model, "Pixel 8");
});

test("bots and automated browsers are flagged", () => {
  assert.equal(parseAgent("Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)").bot, true);
  assert.equal(parseAgent("curl/8.4.0").bot, true);
  assert.equal(parseAgent("").bot, true);
  assert.equal(parseAgent(CHROME_WIN, undefined, true).bot, true);
  assert.equal(parseAgent(CHROME_WIN).bot, false);
});

test("calendar buckets use the reporting time zone", () => {
  // 23:30 UTC on 30 June is 00:30 on 1 July in London (summer time).
  const p = time.dayParts(Date.UTC(2026, 5, 30, 23, 30));
  assert.deepEqual(p, { day: "2026-07-01", hour: 0, weekday: 2 });
  assert.equal(time.weekdayOf("2026-12-21"), 0); // Monday
  assert.equal(time.addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(time.isDay("2026-02-30"), false);
  assert.equal(time.formatDuration(65_000), "1m 05s");
  assert.equal(time.formatDuration(7_380_000), "2h 03m");
});

const view = (id: string, path: string, extra: Partial<Parameters<typeof rec.recordView>[0]> = {}) => ({
  id,
  path,
  title: `Title ${path}`,
  prev: "",
  referrer: "",
  utm: {},
  screen: "1920x1080",
  viewport: "1440x900",
  dpr: 1,
  touch: 0,
  lang: "en-GB",
  tz: "Europe/London",
  webdriver: false,
  ...extra,
});
const ctx = (visitorId: string, now: number, ip = "203.0.113.7", ua = CHROME_WIN) => ({ visitorId, ip, ua, country: "", host: "calix.example", now });

test("views, sessions, engaged time and reports", () => {
  const t0 = Date.now() - 2 * 60 * 60 * 1000; // two hours ago
  const A = "visitorAAAAAAAA";
  const B = "visitorBBBBBBBB";

  // Visitor A: arrives from a search engine, views two pages, comes back after an hour (new session).
  assert.equal(rec.recordView(view("pvA1xxxxxxxx", "/", { referrer: "https://www.google.com/search?q=secret" }), ctx(A, t0)), true);
  rec.recordPing({ id: "pvA1xxxxxxxx", ms: 40_000, scroll: 80, title: "" }, ctx(A, t0 + 45_000));
  rec.recordView(view("pvA2xxxxxxxx", "/work", { prev: "/" }), ctx(A, t0 + 50_000));
  // Claims more engaged time than has passed: capped at elapsed time + 5 s.
  rec.recordPing({ id: "pvA2xxxxxxxx", ms: 999_000, scroll: 50, title: "Work" }, ctx(A, t0 + 80_000));
  rec.recordView(view("pvA3xxxxxxxx", "/work"), ctx(A, t0 + 60 * 60 * 1000, "198.51.100.4"));

  // Visitor B: one page from a phone, a campaign link.
  rec.recordView(view("pvB1xxxxxxxx", "/services", { utm: { source: "newsletter", medium: "email", campaign: "winter" } }), ctx(B, t0 + 1000, "203.0.113.7", SAFARI_IPHONE));
  // B can't report time on A's page view.
  assert.equal(rec.recordPing({ id: "pvA1xxxxxxxx", ms: 1, scroll: 1, title: "" }, ctx(B, t0 + 2000)), false);
  // A bot.
  rec.recordView(view("pvBOTxxxxxxx", "/"), ctx("visitorBOTBOTBO", t0, "192.0.2.1", "Googlebot/2.1"));
  // Same view id twice is counted once.
  rec.recordView(view("pvB1xxxxxxxx", "/services"), ctx(B, t0 + 1500, "203.0.113.7", SAFARI_IPHONE));
  assert.equal(rec.recordEvent({ pv: "pvB1xxxxxxxx", name: "primary_cta_clicked", props: { location: "hero" } }, ctx(B, t0 + 3000)), true);

  const range = report.resolveRange({ range: "7d" });
  const s = report.summary(range).current;
  assert.equal(s.views, 4);
  assert.equal(s.visitors, 2);
  assert.equal(s.newVisitors, 2);
  assert.equal(s.sessions, 3);
  assert.equal(s.bounces, 2); // A's second session and B's session
  assert.equal(s.ips, 2);
  assert.equal(s.engagedMs, 40_000 + 35_000);

  const withBots = report.summary({ ...range, bots: true }).current;
  assert.equal(withBots.views, 5);

  const pages = report.topPages(range);
  assert.deepEqual(pages.map((p) => [p.path, p.views, p.visitors]), [["/work", 2, 1], ["/", 1, 1], ["/services", 1, 1]]);
  assert.equal(pages.find((p) => p.path === "/work")?.title, "Work");

  const sources = report.breakdown("source", range);
  assert.ok(sources.some((r) => r.label === "google.com"));
  const devices = report.breakdown("device", range);
  assert.deepEqual(devices.map((d) => d.label).sort(), ["desktop", "mobile"]);
  assert.equal(report.eventTotals(range)[0]?.count, 1);

  const ips = report.addresses(range, { q: "", sort: "views", page: 1, size: 50 });
  assert.equal(ips.total, 2);
  assert.equal(ips.rows[0].ip, "203.0.113.7");
  assert.equal(ips.rows[0].visitors, 2);

  const list = report.visitors(range, { q: "198.51", sort: "last", page: 1, size: 50 });
  assert.equal(list.total, 1);
  assert.equal(list.rows[0].id, A);
  assert.equal(list.rows[0].ips, 2);

  const sessions = report.detailSessions({ kind: "visitor", id: A });
  assert.equal(sessions.length, 2);
  assert.equal(sessions[1].referrer, "https://www.google.com/search"); // query string dropped
  assert.deepEqual(sessions[1].views.map((v) => v.path), ["/", "/work"]);

  const flow = report.pageFlow("/work", range);
  assert.ok(flow.before.some((f) => f.path === "/"));

  const days = report.periods("day", range.from, range.to, false);
  assert.equal(days.length, 7);
  assert.equal(days.reduce((a, d) => a + d.views, 0), 4);
  const months = report.periods("month", range.from, range.to, false);
  assert.equal(months.reduce((a, d) => a + d.views, 0), 4);
  assert.equal(report.byWeekday(range).reduce((a, d) => a + d.views, 0), 4);
  assert.equal(report.heatmap(range).flat().reduce((a, b) => a + b, 0), 4);

  // Erasure.
  assert.equal(deleteIpData("198.51.100.4"), 1);
  assert.equal(report.summary(range).current.sessions, 2);
  assert.equal(deleteVisitorData(B), 1);
  const after = report.summary(range).current;
  assert.equal(after.visitors, 1);
  assert.equal(report.eventTotals(range).length, 0);
});

test("ranges: presets, custom and previous period", () => {
  const r = report.resolveRange({ from: "2026-03-10", to: "2026-03-01" });
  assert.deepEqual([r.from, r.to, r.preset], ["2026-03-01", "2026-03-10", "custom"]);
  assert.equal(report.rangeQuery(r), "?from=2026-03-01&to=2026-03-10");
  assert.equal(report.resolveRange({ range: "bogus" }).preset, "30d");
});
