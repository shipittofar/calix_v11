import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import Link from "next/link";
import { notFound } from "next/navigation";
import { serviceByKey } from "@/content/services";
import { articleImages } from "@/content/insights";
import { getArticles } from "@/lib/articles/public";
import { Breadcrumbs, CtaBand, FixtureBanner } from "@/components/ui/PageParts";
import { JsonLd } from "@/components/seo/JsonLd";
import { ArticleView } from "@/components/insights/ArticleView";
import { assetUrl, orgId, pageUrl, ref, serviceId, webPageId, webPageNode } from "@/lib/schema";

/** Articles published in the admin after the build are rendered on their first visit, then kept like the others. */
export async function generateStaticParams() {
  return (await getArticles()).map((a) => ({ slug: a.slug }));
}

const findArticle = async (slug: string) => (await getArticles()).find((a) => a.slug === slug);

export async function generateMetadata({ params }: PageProps<"/insights/[slug]">): Promise<Metadata> {
  const a = await findArticle((await params).slug);
  if (!a) return {};
  return pageMetadata({
    title: a.seoTitle ?? a.title,
    description: a.seoDescription ?? a.summary,
    path: `/insights/${a.slug}`,
    noindex: Boolean(a.fixture),
    follow: !a.fixture,
    type: "article",
    publishedTime: a.published,
    modifiedTime: a.updated ?? a.published,
    authors: [a.author.name],
    images: articleImages(a),
  });
}

/** Article template: title and summary, named author, cover, body, one related service, related articles. */
export default async function ArticlePage({ params }: PageProps<"/insights/[slug]">) {
  const { slug } = await params;
  const articles = await getArticles();
  const a = articles.find((x) => x.slug === slug);
  if (!a) notFound(); // proxy.ts answers for unknown and moved addresses before this
  const related = articles.filter((x) => x.slug !== a.slug && x.services.some((s) => a.services.includes(s))).slice(0, 2);
  const service = serviceByKey(a.services[0]);
  const path = `/insights/${a.slug}`;
  const articleId = `${pageUrl(path)}#article`;
  const images = articleImages(a);

  return (
    <article>
      {a.fixture ? <FixtureBanner /> : null}
      <ArticleView
        article={a}
        top={
          <Breadcrumbs
            trail={[
              { label: "Insights", href: "/insights" },
              { label: a.title, href: path },
            ]}
          />
        }
        aside={
          <aside className="col-span-4 md:col-span-8 lg:col-span-3 lg:col-start-10 mt-12 lg:mt-0" aria-label="Related">
            <div className="border-t border-espresso pt-4">
              <p className="type-label text-secondary">Related service</p>
              <Link href={`/services/${service.slug}`} className="mt-2 inline-block font-medium link">
                {service.name}
              </Link>
            </div>
            {related.length ? (
              <div className="mt-10 border-t border-espresso pt-4">
                <p className="type-label text-secondary">Related articles</p>
                <ul className="mt-2 grid gap-2">
                  {related.map((r) => (
                    <li key={r.slug}>
                      <Link href={`/insights/${r.slug}`} className="link">
                        {r.title}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </aside>
        }
      />

      <CtaBand
        title={`Talk to us about ${service.name}.`}
        cta={{ label: service.cta.label, href: service.cta.href }}
      />

      {/* Emitted for fixtures too (noindex, never deployed) so the template can be tested. */}
      <JsonLd
        data={[
          webPageNode({ path, name: a.title, description: a.summary, mainEntity: ref(articleId) }),
          {
            "@context": "https://schema.org",
            "@type": "Article",
            "@id": articleId,
            headline: a.title,
            description: a.summary,
            url: pageUrl(path),
            mainEntityOfPage: ref(webPageId(path)),
            ...(images.length ? { image: images.map((i) => assetUrl(i.src)) } : {}),
            inLanguage: "en",
            datePublished: a.published,
            dateModified: a.updated ?? a.published,
            author: {
              "@type": "Person",
              name: a.author.name,
              jobTitle: a.author.role,
              ...(a.author.url ? { url: a.author.url } : {}),
            },
            publisher: ref(orgId),
            about: a.services.map((k) => ref(serviceId(`/services/${serviceByKey(k).slug}`))),
          },
        ]}
      />
    </article>
  );
}
