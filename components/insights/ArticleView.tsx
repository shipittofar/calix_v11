import type { ReactNode } from "react";
import type { Article } from "@/content/insights";
import { ArticleBody, ArticleFigure } from "./ArticleBody";

export const formatDate = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${iso}T00:00:00Z`),
  );

/**
 * The article as readers see it: title, summary, author and dates, cover, body. Used by the public
 * page and by the preview in the editor, so the preview can't drift from the real page. `preview`
 * loads images directly, because the image optimizer can't open images that are not published yet.
 */
export function ArticleView({ article: a, top, aside, preview = false }: { article: Article; top?: ReactNode; aside?: ReactNode; preview?: boolean }) {
  return (
    <>
      <header className="container-calix grid-calix gap-y-8 pt-10 pb-12 lg:pt-14">
        {top ? <div className="col-span-4 md:col-span-8 lg:col-span-12">{top}</div> : null}
        <div className="col-span-4 md:col-span-8 lg:col-span-8 lg:col-start-2">
          <h1>{a.title}</h1>
          <p className="type-lead mt-6 measure">{a.summary}</p>
          <p className="type-small mt-6 text-secondary">
            {a.author.url ? (
              <a href={a.author.url} rel="author noopener" className="link">
                {a.author.name}
              </a>
            ) : (
              a.author.name
            )}
            , {a.author.role}. <time dateTime={a.published}>{formatDate(a.published)}</time>
            {a.updated ? (
              <>
                {" "}
                (updated <time dateTime={a.updated}>{formatDate(a.updated)}</time>)
              </>
            ) : null}
          </p>
        </div>
      </header>

      <div className="container-calix grid-calix pb-24">
        <div className="article-body col-span-4 md:col-span-8 lg:col-span-7 lg:col-start-2">
          {a.cover ? <ArticleFigure image={a.cover} lead preview={preview} /> : null}
          <ArticleBody blocks={a.body} preview={preview} />
        </div>
        {aside}
      </div>
    </>
  );
}
