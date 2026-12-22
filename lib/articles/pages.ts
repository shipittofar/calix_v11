import "server-only";
import { services } from "@/content/services";
import { projects } from "@/content/work";
import type { GuideContext, GuidePage } from "./guide";
import { getArticles } from "./public";
import { readArticle } from "./store";

/** The website's pages an article can link to, and what the other articles already use. */
export async function guideContext(articleId: string): Promise<GuideContext> {
  const own = (await readArticle(articleId))?.live?.draft.slug.trim();
  const others = (await getArticles()).filter((a) => a.slug !== own);
  const pages: GuidePage[] = [
    { path: "/", title: "Home" },
    { path: "/services", title: "Services" },
    ...services.map((s) => ({ path: `/services/${s.slug}`, title: s.name })),
    { path: "/work", title: "Work" },
    ...projects.filter((p) => !p.fixture).map((p) => ({ path: `/work/${p.slug}`, title: `Work: ${p.title}` })),
    { path: "/studio", title: "Studio" },
    { path: "/insights", title: "Insights" },
    ...others.map((a) => ({ path: `/insights/${a.slug}`, title: `Article: ${a.title}` })),
    { path: "/contact", title: "Contact" },
    { path: "/privacy", title: "Privacy" },
  ];
  return { pages, otherTitles: others.map((a) => a.title), takenSlugs: others.map((a) => a.slug) };
}
