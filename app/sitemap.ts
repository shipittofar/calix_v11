import type { MetadataRoute } from "next";
import { services } from "@/content/services";
import { projects, workGateMet } from "@/content/work";
import { articleImages, insightsGateMet } from "@/content/insights";
import { getArticles } from "@/lib/articles/public";
import { assetUrl, pageUrl } from "@/lib/schema";

/** Articles can be published after the build: refreshed on publishing, and at least this often (seconds). */
export const revalidate = 300;

/**
 * Indexable routes only. Gated archives and fixtures are excluded. Only articles carry a last-modified
 * date, because only they have a real one; a guessed date is worse than none.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const articles = await getArticles();
  const page = (path: string) => ({ url: pageUrl(path) });
  const approved = articles.filter((a) => !a.fixture);
  const changed = approved.map((a) => a.updated ?? a.published).sort();
  return [
    ...["/", "/services", ...services.map((s) => `/services/${s.slug}`), "/studio", "/contact", "/privacy"].map(page),
    ...(workGateMet
      ? [
          page("/work"),
          ...projects
            .filter((p) => !p.fixture)
            .map((p) => ({ ...page(`/work/${p.slug}`), images: p.visuals.map((v) => assetUrl(v.src)) })),
        ]
      : []),
    ...(insightsGateMet(articles)
      ? [
          { ...page("/insights"), lastModified: changed[changed.length - 1] },
          ...approved.map((a) => ({
            ...page(`/insights/${a.slug}`),
            lastModified: a.updated ?? a.published,
            images: articleImages(a).map((i) => assetUrl(i.src)),
          })),
        ]
      : []),
  ];
}
