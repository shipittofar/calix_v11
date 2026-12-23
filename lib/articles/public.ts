import "server-only";
import { articles as codeArticles, assertArticleValid, type Article } from "@/content/insights";
import { toArticle } from "./convert";
import { listArticles } from "./store";

/**
 * The published articles, read when a page renders: those written in the admin and those in
 * content/insights.ts. Publishing in the admin therefore needs no build (app/admin/articles/actions.ts
 * refreshes the pages). An article that no longer passes the publication rules is left out and logged;
 * it never breaks a page.
 */
export async function getArticles(): Promise<Article[]> {
  const { articles } = await listArticles();
  const seen = new Set(codeArticles.map((a) => a.slug));
  const written = articles.flatMap((file) => {
    if (!file.live) return [];
    try {
      const a = toArticle(file.live.draft, file.live);
      assertArticleValid(a);
      if (seen.has(a.slug)) throw new Error(`its address "${a.slug}" is already used`);
      seen.add(a.slug);
      return [a];
    } catch (error) {
      console.error(`[articles] ${file.id} is not shown: ${(error as Error).message}`);
      return [];
    }
  });
  return [...codeArticles, ...written].sort((a, b) => b.published.localeCompare(a.published) || a.slug.localeCompare(b.slug));
}

/** The current address of the article published at `slug`: the same one, a new one if it moved, or null. */
export async function articleAt(slug: string): Promise<string | null> {
  if ((await getArticles()).some((a) => a.slug === slug)) return slug;
  const { articles } = await listArticles();
  return articles.find((a) => a.live && a.previousSlugs.includes(slug))?.live?.draft.slug.trim() ?? null;
}
