/**
 * Browser side of the visit statistics (server side: app/api/visit/route.ts, lib/visits/*).
 *
 * One page view per route: a "view" when a page opens, then "ping"s with the engaged time and
 * scroll depth every 15 s while it is in use and once more when it is left (another route, tab
 * hidden or closed). Engaged time runs only while the tab is visible and the visitor has used
 * mouse, keyboard, touch or scroll within the last two minutes.
 *
 * Sent with navigator.sendBeacon (text/plain, same origin), so leaving a page is never delayed.
 * Nothing is sent from admin pages. No query strings are sent except campaign (utm_*) values.
 */

const ENDPOINT = "/api/visit";
const IDLE_MS = 2 * 60 * 1000;
const PING_EVERY_MS = 15_000;
const STORAGE_KEY = "calix_vid";

type Current = { id: string; path: string; ms: number; scroll: number; sentMs: number; sentScroll: number; sent: boolean };
type Pending = { path: string; name: string; props: Record<string, string> };

let current: Current | null = null;
let lastPath = "";
let lastInput = 0;
let lastTick = 0;
let ticker: number | null = null;
let listening = false;
let pending: Pending[] = [];
let hintsPromise: Promise<Record<string, unknown> | undefined> | null = null;

function randomId(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function storedVisitorId(): string | undefined {
  try {
    let id = localStorage.getItem(STORAGE_KEY);
    if (!id || !/^[A-Za-z0-9_-]{8,40}$/.test(id)) {
      id = randomId();
      localStorage.setItem(STORAGE_KEY, id);
    }
    return id;
  } catch {
    return undefined;
  }
}

function send(body: Record<string, unknown>) {
  const json = JSON.stringify({ ...body, vid: storedVisitorId() });
  try {
    if (navigator.sendBeacon?.(ENDPOINT, new Blob([json], { type: "text/plain" }))) return;
  } catch {
    // fall through to fetch
  }
  fetch(ENDPOINT, { method: "POST", body: json, keepalive: true, credentials: "same-origin", headers: { "Content-Type": "text/plain" } }).catch(() => {});
}

function scrollDepth(): number {
  const doc = document.documentElement;
  const height = Math.max(doc.scrollHeight, document.body?.scrollHeight ?? 0);
  if (height <= 0) return 0;
  return Math.min(100, Math.round(((window.scrollY + window.innerHeight) / height) * 100));
}

function tick() {
  const now = Date.now();
  const elapsed = Math.min(now - lastTick, 2000);
  lastTick = now;
  if (!current) return;
  if (document.visibilityState === "visible" && now - lastInput < IDLE_MS) current.ms += elapsed;
  current.scroll = Math.max(current.scroll, scrollDepth());
}

function flush(force = false) {
  if (!current?.sent) return;
  tick();
  const c = current;
  if (!force && c.ms - c.sentMs < 1000 && c.scroll === c.sentScroll) return;
  c.sentMs = c.ms;
  c.sentScroll = c.scroll;
  send({ t: "ping", id: c.id, ms: c.ms, scroll: c.scroll, title: document.title.slice(0, 200) });
}

function onInput() {
  lastInput = Date.now();
}

function listen() {
  if (listening) return;
  listening = true;
  for (const type of ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "scroll"]) {
    window.addEventListener(type, onInput, { passive: true, capture: true });
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flush(true);
    else {
      lastTick = Date.now();
      lastInput = Date.now();
    }
  });
  window.addEventListener("pagehide", () => flush(true));
  lastTick = Date.now();
  ticker = window.setInterval(tick, 1000);
  window.setInterval(() => {
    if (document.visibilityState === "visible") flush();
  }, PING_EVERY_MS);
}

function clientHints(): Promise<Record<string, unknown> | undefined> {
  type UAData = { getHighEntropyValues?: (h: string[]) => Promise<Record<string, unknown>> };
  const data = (navigator as Navigator & { userAgentData?: UAData }).userAgentData;
  if (!data?.getHighEntropyValues) return Promise.resolve(undefined);
  hintsPromise ??= data
    .getHighEntropyValues(["platformVersion", "model", "fullVersionList"])
    .then((h) => ({
      platform: h.platform,
      platformVersion: h.platformVersion,
      model: h.model || undefined,
      mobile: h.mobile,
      brands: (h.fullVersionList as { brand: string; version: string }[] | undefined)?.slice(0, 10),
    }))
    .catch(() => undefined);
  return Promise.race([hintsPromise, new Promise<undefined>((r) => setTimeout(() => r(undefined), 300))]);
}

function utmParams(): Record<string, string> {
  const out: Record<string, string> = {};
  const params = new URLSearchParams(window.location.search);
  for (const key of ["source", "medium", "campaign", "term", "content"]) {
    const v = params.get(`utm_${key}`);
    if (v) out[key] = v.slice(0, 120);
  }
  return out;
}

/** Starts a page view for `path` (ending the previous one). */
export async function startView(path: string) {
  if (typeof window === "undefined" || path.startsWith("/admin")) return;
  if (current?.path === path) return;
  listen();
  flush(true);
  const first = !lastPath;
  const prev = lastPath;
  lastPath = path;
  lastInput = Date.now();
  lastTick = Date.now();
  const id = randomId();
  current = { id, path, ms: 0, scroll: 0, sentMs: 0, sentScroll: -1, sent: false };
  const ch = await clientHints();
  if (current?.id !== id) return; // navigated again while waiting
  send({
    t: "view",
    id,
    path,
    title: document.title.slice(0, 200),
    prev,
    ref: first ? document.referrer : "",
    utm: utmParams(),
    screen: `${screen.width}x${screen.height}`,
    viewport: `${window.innerWidth}x${window.innerHeight}`,
    dpr: Math.round((window.devicePixelRatio || 1) * 100) / 100,
    touch: Math.min(20, navigator.maxTouchPoints || 0),
    lang: (navigator.language || "").slice(0, 35),
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone?.slice(0, 64) ?? "",
    wd: navigator.webdriver === true,
    ...(ch ? { ch } : {}),
  });
  current.sent = true;
  // Events raised while this view was starting (page components mount before the tracker).
  const mine = pending.filter((e) => e.path === path);
  pending = pending.filter((e) => e.path !== path).slice(-20);
  for (const e of mine) send({ t: "event", pv: id, name: e.name, props: e.props });
}

/** Records a conversion event against the open page view. */
export function sendVisitEvent(name: string, props: Record<string, string | undefined>) {
  if (typeof window === "undefined") return;
  const path = window.location.pathname;
  const clean = Object.fromEntries(Object.entries(props).filter(([k, v]) => v && k !== "path")) as Record<string, string>;
  if (current?.sent && current.path === path) send({ t: "event", pv: current.id, name, props: clean });
  else pending.push({ path, name, props: clean });
}

/** For tests: stops the timers. */
export function stopVisits() {
  if (ticker) window.clearInterval(ticker);
}
