"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/admin/session";
import { audit } from "@/lib/admin/audit";
import { IGNORE_COOKIE } from "@/lib/visits/cookies";
import { deleteIpData, deleteVisitorData } from "@/lib/visits/erase";

/** "Don't count this browser": a first-party cookie that /api/visit honours, signed in or not. */
export async function setIgnoreBrowser(form: FormData) {
  const s = await requireAdmin();
  const ignore = form.get("ignore") === "1";
  const jar = await cookies();
  jar.set(IGNORE_COOKIE, ignore ? "1" : "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: ignore ? 400 * 24 * 60 * 60 : 0,
  });
  await audit({ adminId: s.admin.id, action: "analytics.ignore-browser", outcome: "success", changes: { ignore } });
  redirect("/admin/analytics");
}

/** Deletes everything recorded for one visitor (a request to erase their data, for example). */
export async function deleteVisitor(form: FormData) {
  const s = await requireAdmin();
  const id = String(form.get("id") ?? "");
  if (form.get("confirm") !== "yes" || !/^[A-Za-z0-9_-]{8,40}$/.test(id)) redirect(`/admin/analytics/visitors/${encodeURIComponent(id)}?confirm=missing`);
  const removed = deleteVisitorData(id);
  await audit({ adminId: s.admin.id, action: "analytics.delete-visitor", outcome: "success", changes: { pageViews: removed } });
  redirect(`/admin/analytics/visitors?deleted=${removed}`);
}

/** Deletes every page view recorded from one IP address. */
export async function deleteIp(form: FormData) {
  const s = await requireAdmin();
  const ip = String(form.get("ip") ?? "").slice(0, 64);
  if (form.get("confirm") !== "yes" || !ip) redirect(`/admin/analytics/ips/${encodeURIComponent(ip)}?confirm=missing`);
  const removed = deleteIpData(ip);
  await audit({ adminId: s.admin.id, action: "analytics.delete-ip", outcome: "success", changes: { pageViews: removed } });
  redirect(`/admin/analytics/ips?deleted=${removed}`);
}
