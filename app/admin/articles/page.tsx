import type { Metadata } from "next";
import Link from "next/link";
import { requireAdmin } from "@/lib/admin/session";
import { INSIGHTS_GATE, insightsGateMet } from "@/content/insights";
import { getArticles } from "@/lib/articles/public";
import { listArticles } from "@/lib/articles/store";
import { storeStatus } from "@/lib/settings/store";
import { newArticle } from "./actions";

export const metadata: Metadata = { title: "Articles" };
export const dynamic = "force-dynamic";

const PROBLEMS: Record<string, string> = {
  full: "There is no room for more articles. Delete drafts you no longer need.",
  busy: "The article was not created: another save was running. Try again.",
};

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" });

export default async function ArticlesPage({ searchParams }: PageProps<"/admin/articles">) {
  await requireAdmin("page");
  const [{ articles, broken }, live, store, query] = await Promise.all([listArticles(), getArticles(), storeStatus(), searchParams]);
  const published = live.filter((a) => !a.fixture);
  const problem = typeof query.problem === "string" ? (PROBLEMS[query.problem] ?? "The article was not created. Try again, and tell the site operator if it continues.") : null;
  // Published, but the website leaves it out because it no longer passes the publication rules.
  const hidden = articles.filter((a) => a.live && !live.some((p) => p.slug === a.live!.draft.slug.trim()));

  return (
    <section className="grid gap-8">
      <div className="grid gap-4">
        <h1 className="text-[34px]">Articles</h1>
        <p>
          Write and publish the articles on the Insights page. Drafts are private until you publish them.{" "}
          <Link href="/insights" className="link">
            View Insights
          </Link>
        </p>
        {problem ? (
          <p className="error-summary" role="alert">
            {problem}
          </p>
        ) : null}
        {!store.ok ? (
          <p className="error-summary" role="alert">
            Articles can&rsquo;t be saved: the storage folder on the server is not available. Tell the site operator.
          </p>
        ) : (
          <form action={newArticle}>
            <button type="submit" className="btn btn-primary">
              New article
            </button>
          </form>
        )}
      </div>

      {broken.length ? (
        <div className="error-summary" role="alert">
          <p className="font-medium">
            {broken.length === 1 ? "One article file is damaged." : `${broken.length} article files are damaged.`}
          </p>
          <p className="mt-2 type-small">The last good copy is used where there is one. The operator can restore the rest from a backup: {broken.join(", ")}.</p>
        </div>
      ) : null}
      {hidden.length ? (
        <div className="error-summary" role="alert">
          <p className="font-medium">Published, but not shown on the website:</p>
          <ul className="mt-2 list-disc pl-5 type-small">
            {hidden.map((a) => (
              <li key={a.id}>
                <Link href={`/admin/articles/${a.id}`}>{a.live!.draft.title}</Link>: open it and publish it again to see what is missing.
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="admin-notice">
        <p className="font-medium">
          {insightsGateMet(live)
            ? `${published.length} articles published. The Insights page is open to search engines.`
            : `${published.length} of ${INSIGHTS_GATE} articles published.`}
        </p>
        {insightsGateMet(live) ? null : (
          <p className="mt-2 type-small">
            Visitors can read each article as soon as you publish it. The Insights list and the sitemap are offered to search engines
            from {INSIGHTS_GATE} articles on, so that the list doesn&rsquo;t look empty.
          </p>
        )}
      </div>

      {articles.length ? (
        <div className="admin-scroll" role="region" aria-label="Articles" tabIndex={0}>
          <table className="admin-table article-list">
            <thead>
              <tr>
                <th scope="col">Title</th>
                <th scope="col">Status</th>
                <th scope="col">Last changed (UTC)</th>
                <th scope="col">On the website</th>
              </tr>
            </thead>
            <tbody>
              {articles.map((a) => {
                const pendingChanges = a.live && JSON.stringify(a.live.draft) !== JSON.stringify(a.draft);
                return (
                  <tr key={a.id}>
                    <th scope="row">
                      <Link href={`/admin/articles/${a.id}`} className="link">
                        {a.draft.title.trim() || "Untitled article"}
                      </Link>
                    </th>
                    <td>{a.live ? (pendingChanges ? "Published, with changes not published yet" : "Published") : "Draft"}</td>
                    <td>{when(a.updatedAt)}</td>
                    <td>
                      {a.live ? (
                        <Link href={`/insights/${a.live.draft.slug}`} className="link">
                          View<span className="visually-hidden"> {a.live.draft.title}</span>
                        </Link>
                      ) : (
                        "Not published"
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p>No articles yet.</p>
      )}
    </section>
  );
}
