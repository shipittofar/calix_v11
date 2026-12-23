import "server-only";
import { assertArticleValid } from "@/content/insights";
import { toArticle } from "./convert";
import { publishProblems } from "./guide";
import { guideContext } from "./pages";
import { draftSchema, type Draft, type PublishedVersion } from "./schema";
import { changeArticle, keepVersion, refuse, type ArticleResult } from "./store";

const sameDraft = (a: Draft, b: Draft) => JSON.stringify(draftSchema.parse(a)) === JSON.stringify(draftSchema.parse(b));

/**
 * Publishes the draft. The first publication date never changes. The "updated" date moves to today
 * when the text changed, unless `minor` says it was only a small correction.
 */
export function publishArticle(
  id: string,
  draft: Draft,
  opts: { by: string; baseRevision: number; minor?: boolean; now?: Date },
): Promise<ArticleResult> {
  return changeArticle(id, opts, async (a) => {
    // Checked inside the write lock, so two articles can't take the same address.
    const problems = publishProblems(draft, await guideContext(id));
    if (problems.length) return refuse("problems", problems);

    const now = (opts.now ?? new Date()).toISOString();
    const today = now.slice(0, 10);
    const before = a.live ?? a.history[0] ?? null;
    const published = before?.published ?? today;
    const updated = !before ? undefined : opts.minor || sameDraft(before.draft, draft) ? before.updated : today;
    const live: PublishedVersion = { at: now, by: opts.by, published, ...(updated && updated > published ? { updated } : {}), draft };
    try {
      assertArticleValid(toArticle(draft, live));
    } catch (error) {
      return refuse("problems", [{ id: "rule", level: "must", text: (error as Error).message }]);
    }
    const slug = draft.slug.trim();
    const old = a.live && a.live.draft.slug.trim() !== slug ? [a.live.draft.slug.trim()] : [];
    return {
      draft,
      live,
      history: keepVersion(a.live, a.history),
      previousSlugs: [...new Set([...old, ...a.previousSlugs])].filter((s) => s !== slug).slice(0, 30),
    };
  });
}
