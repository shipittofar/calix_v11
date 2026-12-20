import { currentBuildId } from "@/lib/build-id";

/**
 * GET /api/version → { build: string | null }
 *
 * Polled by components/layout/UpdateBanner.tsx: when the build ID differs from the one the open
 * page first saw, a new release has gone live and the banner offers a refresh. Never cached, so a
 * restart after a deploy is seen at once.
 */
export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json(
    { build: await currentBuildId() },
    { headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } },
  );
}
