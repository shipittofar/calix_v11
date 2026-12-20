import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { clientIp } from "@/lib/client-ip";
import { Limiter } from "@/lib/admin/rate-limit";
import { SESSION_COOKIE, sessionFresh, verifyToken, type SessionPayload } from "@/lib/admin/session-token";
import { newId, recordEvent, recordPing, recordView } from "@/lib/visits/record";
import { VISITOR_COOKIE, IGNORE_COOKIE } from "@/lib/visits/cookies";

/**
 * POST /api/visit: page views, engaged time and conversion events from
 * components/analytics/VisitTracker.tsx (sent with navigator.sendBeacon as text/plain).
 *
 * - Same-origin requests only; at most 4 KB; 240 requests a minute per address.
 * - Signed-in administrators and browsers marked "don't count" in the admin are not recorded.
 * - The visitor is identified by a first-party cookie (calix_vid). If the browser refuses cookies,
 *   the ID the page keeps in localStorage is used instead.
 * - Always answers 204, so the page never learns whether or why a request was dropped.
 */
export const dynamic = "force-dynamic";

const limiter = new Limiter(240, 60_000, 20_000);
const ID = z.string().regex(/^[A-Za-z0-9_-]{8,40}$/);
const text = (max: number) => z.string().max(2000).transform((s) => s.replace(/[\u0000-\u001f\u007f]/g, "").slice(0, max));
const path = z
  .string()
  .max(2000)
  .transform((s) => s.split(/[?#]/)[0].slice(0, 300))
  .refine((s) => s.startsWith("/"));

const View = z.object({
  t: z.literal("view"),
  id: ID,
  vid: ID.optional(),
  path,
  title: text(200).default(""),
  prev: z.union([path, z.literal("")]).default(""),
  ref: text(1000).default(""),
  utm: z.partialRecord(z.enum(["source", "medium", "campaign", "term", "content"]), text(120)).default({}),
  screen: text(20).default(""),
  viewport: text(20).default(""),
  dpr: z.number().min(0.5).max(8).default(1),
  touch: z.number().int().min(0).max(20).default(0),
  lang: text(35).default(""),
  tz: text(64).default(""),
  wd: z.boolean().default(false),
  ch: z
    .object({
      platform: text(40).optional(),
      platformVersion: text(40).optional(),
      model: text(60).optional(),
      mobile: z.boolean().optional(),
      brands: z.array(z.object({ brand: text(60), version: text(40) })).max(10).optional(),
    })
    .optional(),
});
const Ping = z.object({ t: z.literal("ping"), id: ID, vid: ID.optional(), ms: z.number().min(0).max(86_400_000), scroll: z.number().min(0).max(100), title: text(200).default("") });
const Event = z.object({
  t: z.literal("event"),
  pv: ID,
  vid: ID.optional(),
  name: z.enum(["primary_cta_clicked", "service_page_viewed", "case_study_opened", "project_form_started", "project_form_submitted"]),
  props: z.partialRecord(z.enum(["location", "label", "service", "services", "timeline", "slug"]), text(120)).default({}),
});
const Body = z.discriminatedUnion("t", [View, Ping, Event]);

const done = () => new NextResponse(null, { status: 204, headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });

function sameOrigin(req: NextRequest): boolean {
  const site = req.headers.get("sec-fetch-site");
  if (site) return site === "same-origin";
  const origin = req.headers.get("origin");
  return !origin || origin === req.nextUrl.origin;
}

function isAdmin(req: NextRequest): boolean {
  const s = verifyToken<SessionPayload>(req.cookies.get(SESSION_COOKIE)?.value, "s");
  return Boolean(s && sessionFresh(s));
}

function countryOf(req: NextRequest): string {
  const name = process.env.ANALYTICS_COUNTRY_HEADER?.trim().toLowerCase();
  if (!name || !/^[a-z0-9-]{1,64}$/.test(name)) return "";
  const v = (req.headers.get(name) ?? "").trim().toUpperCase();
  return /^[A-Z]{2}$/.test(v) && v !== "XX" ? v : "";
}

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return done();
  if (req.cookies.get(IGNORE_COOKIE)?.value === "1" || isAdmin(req)) return done();
  const ip = clientIp(req.headers);
  if (limiter.record(ip) > limiter.max) return done();

  const raw = await req.text().catch(() => "");
  if (!raw || raw.length > 4096) return done();
  let parsed: z.infer<typeof Body>;
  try {
    const r = Body.safeParse(JSON.parse(raw));
    if (!r.success) return done();
    parsed = r.data;
  } catch {
    return done();
  }
  if (parsed.t === "view" && parsed.path.startsWith("/admin")) return done();

  const cookieId = req.cookies.get(VISITOR_COOKIE)?.value;
  const visitorId = ID.safeParse(cookieId).success ? cookieId! : (parsed.vid ?? newId());
  const ctx = { visitorId, ip, ua: req.headers.get("user-agent") ?? "", country: countryOf(req), host: req.nextUrl.hostname, now: Date.now() };

  try {
    if (parsed.t === "view") {
      recordView(
        {
          id: parsed.id,
          path: parsed.path,
          title: parsed.title,
          prev: parsed.prev,
          referrer: parsed.ref,
          utm: parsed.utm,
          screen: parsed.screen,
          viewport: parsed.viewport,
          dpr: parsed.dpr,
          touch: parsed.touch,
          lang: parsed.lang,
          tz: parsed.tz,
          webdriver: parsed.wd,
          hints: parsed.ch,
        },
        ctx,
      );
    } else if (parsed.t === "ping") {
      recordPing(parsed, ctx);
    } else {
      recordEvent(parsed, ctx);
    }
  } catch (error) {
    console.error(`[visits] could not record a visit: ${error instanceof Error ? error.message : error}`);
  }

  const res = done();
  if (cookieId !== visitorId) {
    res.cookies.set(VISITOR_COOKIE, visitorId, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 400 * 24 * 60 * 60,
    });
  }
  return res;
}
