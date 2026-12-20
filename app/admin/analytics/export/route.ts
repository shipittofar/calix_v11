import type { NextRequest } from "next/server";
import { AdminAuthError, requireAdmin } from "@/lib/admin/session";
import { audit } from "@/lib/admin/audit";
import { exportRows, resolveRange } from "@/lib/visits/report";

/** GET /admin/analytics/export?range=… → every page view in the range as CSV (UTF-8, for Excel or Sheets). */
export const dynamic = "force-dynamic";

const cell = (v: unknown) => {
  const s = v == null ? "" : String(v);
  // Quote everything; neutralise leading characters spreadsheets would treat as a formula.
  return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
};

export async function GET(req: NextRequest) {
  let session;
  try {
    session = await requireAdmin();
  } catch (e) {
    if (e instanceof AdminAuthError) return new Response("Not signed in", { status: 401 });
    throw e;
  }
  const range = resolveRange(Object.fromEntries(req.nextUrl.searchParams));
  const rows = exportRows(range);
  const cols = [
    "ts", "day", "hour", "path", "title", "prev_path", "ip", "visitor_id", "session_id", "engaged_ms", "scroll", "bot",
    "device", "model", "browser", "browser_version", "os", "os_version", "screen", "viewport", "lang", "tz", "country",
    "ref_host", "referrer", "utm_source", "utm_medium", "utm_campaign",
  ];
  const lines = [["time_utc", ...cols.slice(1)].map(cell).join(",")];
  for (const r of rows) lines.push(cols.map((c) => (c === "ts" ? cell(new Date(Number(r.ts)).toISOString()) : cell(r[c]))).join(","));
  await audit({ adminId: session.admin.id, action: "analytics.export", outcome: "success", changes: { from: range.from, to: range.to, rows: rows.length } });
  return new Response(`﻿${lines.join("\r\n")}\r\n`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="calix-visits-${range.from}-to-${range.to}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
