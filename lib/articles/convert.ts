/** Turns a draft into the article the website shows (content/insights.ts). */
import type { Article, ArticleBlock, ArticleImage, RichText } from "@/content/insights";
import { siteUrl } from "@/lib/site-url";
import { parseInline } from "./inline";
import type { Draft, DraftBlock, DraftImage } from "./schema";

const image = (i: DraftImage): ArticleImage => ({
  src: i.src,
  width: i.width,
  height: i.height,
  alt: i.alt.trim(),
  ...(i.caption.trim() ? { caption: i.caption.trim() } : {}),
});

/** Links to this website become plain paths, whichever way the address was pasted. */
export const localHref = (href: string) => {
  for (const origin of [siteUrl, siteUrl.replace("://www.", "://")]) {
    if (href === origin) return "/";
    if (href.startsWith(`${origin}/`)) return href.slice(origin.length);
  }
  return href;
};

const rich = (source: string): RichText => {
  const t = parseInline(source);
  return typeof t === "string" ? t : t.map((p) => (typeof p === "object" && "href" in p ? { ...p, href: localHref(p.href) } : p));
};

export const listItems = (text: string) => text.split("\n").map((l) => l.trim()).filter(Boolean);

/** Blocks nobody filled in are left out rather than published empty. */
export function isEmptyBlock(b: DraftBlock): boolean {
  switch (b.type) {
    case "image":
      return b.image === null;
    case "table":
      return ![b.caption, ...b.head, ...b.rows.flat()].some((c) => c.trim());
    case "quote":
      return !b.text.trim() && !b.source.trim();
    default:
      return !b.text.trim();
  }
}

function block(b: DraftBlock): ArticleBlock {
  switch (b.type) {
    case "h2":
    case "h3":
      return { type: b.type, text: b.text.trim() };
    case "list":
      return { type: "list", items: listItems(b.text).map(rich), ...(b.ordered ? { ordered: true } : {}) };
    case "quote":
      return { type: "quote", text: b.text.replace(/\s+/g, " ").trim(), source: b.source.trim() };
    case "image":
      return { type: "image", ...image(b.image!) };
    case "table":
      return { type: "table", caption: b.caption.trim(), head: b.head.map((c) => c.trim()), rows: b.rows.map((r) => r.map(rich)) };
    default:
      return { type: "p", text: rich(b.text) };
  }
}

export function toArticle(d: Draft, dates: { published: string; updated?: string }): Article {
  return {
    slug: d.slug.trim(),
    title: d.title.trim(),
    summary: d.summary.trim(),
    ...(d.seoTitle.trim() ? { seoTitle: d.seoTitle.trim() } : {}),
    ...(d.seoDescription.trim() ? { seoDescription: d.seoDescription.trim() } : {}),
    author: { name: d.author.name.trim(), role: d.author.role.trim(), ...(d.author.url.trim() ? { url: d.author.url.trim() } : {}) },
    published: dates.published,
    ...(dates.updated && dates.updated > dates.published ? { updated: dates.updated } : {}),
    services: d.services,
    ...(d.cover ? { cover: image(d.cover) } : {}),
    body: d.body.filter((b) => !isEmptyBlock(b)).map(block),
  };
}
