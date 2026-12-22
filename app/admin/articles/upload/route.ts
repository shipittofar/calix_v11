import type { NextRequest } from "next/server";
import { audit } from "@/lib/admin/audit";
import { Limiter } from "@/lib/admin/rate-limit";
import { sessionForAction } from "@/lib/admin/session";
import { MAX_UPLOAD_BYTES, saveImage } from "@/lib/articles/media";

/**
 * POST /admin/articles/upload: one image as the request body, its file name in X-File-Name.
 * Answers { image: { src, width, height } } or { error }.
 */
export const dynamic = "force-dynamic";

const limiter = new Limiter(60, 10 * 60_000);
const refuse = (status: number, error: string) => Response.json({ error }, { status });

/** The session cookie is SameSite=Strict; this also refuses requests that another site started. */
function sameOrigin(req: NextRequest): boolean {
  const site = req.headers.get("sec-fetch-site");
  if (site) return site === "same-origin";
  const origin = req.headers.get("origin");
  return origin !== null && URL.canParse(origin) && new URL(origin).host === req.headers.get("host");
}

export async function POST(req: NextRequest) {
  const s = await sessionForAction();
  if (!s) return refuse(401, "Your session has ended. Sign in again in a new tab, then add the image again.");
  if (!sameOrigin(req)) return refuse(403, "The upload was refused.");
  if (limiter.record(s.admin.id) > limiter.max) return refuse(429, "That is many images in a short time. Wait a few minutes and try again.");

  const length = Number(req.headers.get("content-length"));
  if (!Number.isInteger(length) || length <= 0) return refuse(411, "The upload was empty.");
  if (length > MAX_UPLOAD_BYTES) return refuse(413, "The image is too large. Save a smaller copy and try again.");

  let name = "image";
  try {
    name = decodeURIComponent(req.headers.get("x-file-name") ?? "").slice(0, 200) || name;
  } catch {
    // keep the default name
  }
  const r = await saveImage(Buffer.from(await req.arrayBuffer()), name);
  await audit({
    adminId: s.admin.id,
    action: "article.image.upload",
    outcome: r.ok ? "success" : "error",
    ip: s.ip,
    ...(r.ok ? { changes: { image: r.image.src, bytes: r.bytes } } : { detail: r.reason }),
  });
  if (r.ok) return Response.json({ image: r.image });
  if (r.reason === "unavailable") return refuse(503, "The storage folder on the server is not available. Tell the site operator.");
  if (r.reason === "size") return refuse(413, "The image is too large. Save a smaller copy and try again.");
  return refuse(415, "This file can't be used. Choose a JPEG, PNG, WebP or AVIF image.");
}
