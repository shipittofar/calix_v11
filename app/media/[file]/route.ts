import { currentAdmin } from "@/lib/admin/session";
import { isPublished, readImage } from "@/lib/articles/media";

/**
 * GET /media/<name>.webp: images uploaded in the article editor (lib/articles/media.ts).
 *
 * Public once a published article shows them; until then only signed-in administrators see them.
 * The name contains a hash of the content, so browsers may keep an image for good.
 */
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: RouteContext<"/media/[file]">) {
  const { file } = await params;
  const open = await isPublished(file);
  const data = open || (await currentAdmin()) ? await readImage(file) : null;
  if (!data) return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
  return new Response(new Uint8Array(data), {
    headers: {
      "Content-Type": "image/webp",
      "Content-Length": String(data.length),
      "Cache-Control": open ? "public, max-age=31536000, immutable" : "private, no-store",
    },
  });
}
