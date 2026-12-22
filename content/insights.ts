/**
 * Insights articles (gate G3: at least three substantive articles by named
 * CALIX authors). Authors must be real people with their real roles.
 *
 * Articles are normally written in the admin (Admin → Articles, lib/articles). `approvedArticles`
 * below is for articles kept in the code; it may stay empty. Pages read both through
 * getArticles() (lib/articles/public.ts), never from this file directly.
 */

import type { ServiceKey } from "./services";
import { fixtureArticles, fixturesEnabled } from "./fixtures";

/** Plain text, or parts: ["See our ", { text: "SEO service", href: "/services/seo-geo" }, " for ", { text: "all", strong: true }, "."] */
export type RichPart = string | { text: string; href: string } | { text: string; strong: true } | { text: string; em: true };
export type RichText = string | RichPart[];

export interface ArticleImage {
  /** Path under /public, for example /insights/my-article/cover.webp, or /media/… for images uploaded in the admin. */
  src: string;
  width: number;
  height: number;
  /** What the image shows, for people who can't see it. */
  alt: string;
  caption?: string;
}

export type ArticleBlock =
  | { type: "p"; text: RichText }
  | { type: "h2" | "h3"; text: string }
  | { type: "list"; items: RichText[]; ordered?: boolean }
  | { type: "quote"; text: string; source: string }
  | ({ type: "image" } & ArticleImage)
  | { type: "table"; caption: string; head: string[]; rows: RichText[][] };

export interface Article {
  slug: string;
  title: string;
  summary: string;
  /** Shown in search results and link previews instead of the title and summary. */
  seoTitle?: string;
  seoDescription?: string;
  /** `url`: the author's own public profile, for example on LinkedIn. */
  author: { name: string; role: string; url?: string };
  published: string; // ISO date
  updated?: string;
  /** The first one is the article's main related service. */
  services: ServiceKey[];
  /** Shown under the title and used in link previews (PNG, JPEG or WebP; at least 1200 px wide). */
  cover?: ArticleImage;
  body: ArticleBlock[];
  fixture?: true;
}

/** Every image in the article, cover first. */
export const articleImages = (a: Article): ArticleImage[] => [
  ...(a.cover ? [a.cover] : []),
  ...a.body.filter((b) => b.type === "image"),
];

const isoDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(`${s}T00:00:00Z`).toJSON()?.startsWith(s) === true;
const secureUrl = (s: string) => /^https:\/\/[^\s/]+/.test(s);

/**
 * Checked at build time, like projects in content/work.ts: a broken article fails the build. Articles
 * from the admin pass the same check before they are published and each time they are read.
 */
export function assertArticleValid(a: Article): void {
  const fail = (rule: string) => {
    throw new Error(`Article "${a.slug}" breaks a publication rule: ${rule}`);
  };
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(a.slug)) fail("the slug may use only lower-case letters, digits and single hyphens");
  if (!a.title.trim() || !a.summary.trim()) fail("a title and a summary are required");
  if (!a.author.name.trim() || !a.author.role.trim()) fail("a named author with a role is required");
  if (a.author.url !== undefined && !secureUrl(a.author.url)) fail("the author's profile must be an https:// address");
  if (!isoDate(a.published)) fail("the published date must be a real date, YYYY-MM-DD");
  if (a.updated !== undefined && (!isoDate(a.updated) || a.updated < a.published)) {
    fail("the updated date must be a real date on or after the published one");
  }
  if (!a.services.length) fail("at least one related service is required");
  if (!a.body.length) fail("the body is empty");

  for (const image of articleImages(a)) {
    if (!/^\/[^/]/.test(image.src)) fail(`image ${image.src} must be a path under /public`);
    if (!image.alt.trim()) fail(`image ${image.src} needs alt text`);
    if (!(image.width > 0 && image.height > 0)) fail(`image ${image.src} needs its width and height`);
  }

  const checkLinks = (text: RichText) => {
    if (typeof text === "string") return;
    for (const part of text) {
      if (typeof part === "string" || !("href" in part)) continue;
      if (!part.text.trim()) fail(`the link to ${part.href} has no text`);
      if (!/^\/([^/]|$)/.test(part.href) && !secureUrl(part.href)) fail(`the link "${part.text}" must start with / or https://`);
    }
  };
  let section = false;
  for (const block of a.body) {
    if (block.type === "h2") section = true;
    if (block.type === "h3" && !section) fail(`the subheading "${block.text}" comes before any h2`);
    if (block.type === "p") checkLinks(block.text);
    if (block.type === "list") block.items.forEach(checkLinks);
    if (block.type === "table") {
      if (!block.caption.trim()) fail("every table needs a caption");
      if (block.rows.some((row) => row.length !== block.head.length)) fail(`table "${block.caption}": every row needs ${block.head.length} cells`);
      block.rows.flat().forEach(checkLinks);
    }
  }
}

const approvedArticles: Article[] = [];

export const articles: Article[] = [...approvedArticles, ...(fixturesEnabled ? fixtureArticles : [])].sort((a, b) =>
  b.published.localeCompare(a.published),
);

articles.forEach(assertArticleValid);

/** Gate G3: the archive is open to search engines from this many published articles (fixtures do not count). */
export const INSIGHTS_GATE = 3;
export const insightsGateMet = (list: Article[]) => list.filter((a) => !a.fixture).length >= INSIGHTS_GATE;
