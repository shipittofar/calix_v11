import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/admin/session";
import { guideContext } from "@/lib/articles/pages";
import { readArticle } from "@/lib/articles/store";
import { INSIGHTS_GATE } from "@/content/insights";
import { siteUrl } from "@/lib/site-url";
import { ArticleEditor } from "./ArticleEditor";

export const metadata: Metadata = { title: "Edit article" };
export const dynamic = "force-dynamic";

export default async function EditArticlePage({ params }: PageProps<"/admin/articles/[id]">) {
  await requireAdmin("page");
  const { id } = await params;
  const file = await readArticle(id);
  if (!file) notFound();
  const context = await guideContext(id);
  return (
    <div className="article-editor grid gap-6">
      <p>
        <Link href="/admin/articles" className="link">
          All articles
        </Link>
      </p>
      <ArticleEditor
        id={file.id}
        initialRevision={file.revision}
        initialDraft={file.draft}
        savedAt={file.updatedAt}
        live={file.live}
        history={file.history.map((h) => ({ at: h.at, title: h.draft.title }))}
        context={context}
        site={siteUrl}
        listed={context.takenSlugs.length + 1 >= INSIGHTS_GATE}
      />
    </div>
  );
}
