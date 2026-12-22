/**
 * The writing guide of the article editor: what must be fixed before an article can be published,
 * and what would make it clearer for readers and search engines. Runs live in the browser and again
 * on the server when publishing (lib/articles/store.ts), so both always agree.
 *
 * The guide covers what a page controls. It makes no promise about rankings, and it has no score:
 * a score invites writing for the score (docs/seo-audit.md).
 */
import { serviceByKey } from "@/content/services";
import { TITLE_SUFFIX } from "@/lib/title-suffix";
import { isEmptyBlock, listItems, localHref } from "./convert";
import { linksIn, plain } from "./inline";
import { SLUG, type Draft, type DraftImage } from "./schema";

export type GuidePage = { path: string; title: string };
export type GuideContext = {
  /** Every public page an article may link to. */
  pages: GuidePage[];
  /** Titles and addresses of the other published articles. */
  otherTitles: string[];
  takenSlugs: string[];
};
/** `must` blocks publishing; `should` is a suggestion; `good` is done. */
export type Check = {
  id: string;
  level: "must" | "should" | "good";
  text: string;
  /** Where to fix it: a field, or a block by its position in the body. */
  target?: { field: string } | { block: number };
};

export const LIMITS = {
  title: { min: 30, max: 60 }, // the suffix " — CALIX" included
  description: { min: 70, max: 160 },
  slug: 75,
  alt: 160,
  paragraphWords: 150,
  sectionWords: 350,
  coverWidth: 1200,
} as const;

const wordsOf = (s: string) => s.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w));
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const GENERIC = /^(click )?here$|^(read|learn|find out|see) more$|^(this )?(link|page|article)$|^more$/i;
const FILE_NAME = /\.(jpe?g|png|webp|gif|avif)$|^(img|dsc|image|screenshot|photo)[-_ ]?\d+/i;
const https = (s: string) => /^https:\/\/[^\s/]+/.test(s);

/** The title and description as search results get them. */
export const searchTitle = (d: Draft) => d.seoTitle.trim() || d.title.trim();
export const searchDescription = (d: Draft) => d.seoDescription.trim() || d.summary.trim();

type Piece = { block: number; text: string };

/** The texts that may hold links, block by block. */
function linkedTexts(d: Draft): Piece[] {
  return d.body.flatMap((b, block) => {
    if (b.type === "p") return [{ block, text: b.text }];
    if (b.type === "list") return listItems(b.text).map((text) => ({ block, text }));
    if (b.type === "table") return b.rows.flat().map((text) => ({ block, text }));
    return [];
  });
}

/** The words a reader sees in the body, block by block (image descriptions left out). */
function visibleTexts(d: Draft): Piece[] {
  return d.body.flatMap((b, block): Piece[] => {
    switch (b.type) {
      case "image":
        return [{ block, text: b.image?.caption ?? "" }];
      case "list":
        return listItems(b.text).map((t) => ({ block, text: plain(t) }));
      case "table":
        return [b.caption, ...b.head, ...b.rows.flat().map(plain)].map((text) => ({ block, text }));
      case "quote":
        return [{ block, text: b.text }];
      case "p":
        return [{ block, text: plain(b.text) }];
      default:
        return [{ block, text: b.text }];
    }
  });
}

export function articleStats(d: Draft) {
  const words = visibleTexts(d).reduce((n, t) => n + wordsOf(t.text).length, 0);
  return { words, minutes: Math.max(1, Math.round(words / 220)) };
}

export function reviewArticle(d: Draft, ctx: GuideContext): Check[] {
  const out: Check[] = [];
  const add = (id: string, level: Check["level"], text: string, target?: Check["target"]) => out.push({ id, level, text, ...(target ? { target } : {}) });
  const field = (name: string) => ({ field: name });

  // --- What every article needs ---
  if (!d.title.trim()) add("title", "must", "Add a title.", field("title"));
  const slug = d.slug.trim();
  if (!slug) add("slug", "must", "Add a web address (it is filled in from the title).", field("slug"));
  else if (!SLUG.test(slug)) add("slug", "must", "The web address may use only lower-case letters, digits and single hyphens.", field("slug"));
  else if (ctx.takenSlugs.includes(slug)) add("slug", "must", "Another article already uses this web address.", field("slug"));
  else if (slug.length > LIMITS.slug) add("slug", "should", "The web address is long. A few plain words are easier to read and share.", field("slug"));
  if (!d.summary.trim()) add("summary", "must", "Add a summary: one or two sentences on what the reader gets.", field("summary"));
  if (!d.author.name.trim() || !d.author.role.trim()) add("author", "must", "Name the author and their real role.", field("author.name"));
  if (d.author.url.trim() && !https(d.author.url.trim())) add("author-url", "must", "The author's profile must be an https:// address.", field("author.url"));
  if (!d.services.length) add("services", "must", "Choose at least one related service.", field("services"));

  const filled = d.body.filter((b) => !isEmptyBlock(b));
  if (!filled.some((b) => b.type === "p" || b.type === "list")) add("body", "must", "Write the article.", { block: 0 });

  // --- Search result ---
  const title = searchTitle(d);
  if (title) {
    const length = title.length + TITLE_SUFFIX.length;
    const at = field(d.seoTitle.trim() ? "seoTitle" : "title");
    if (length > LIMITS.title.max) add("title-length", "should", `The title is ${length} characters with "${TITLE_SUFFIX.trim()}" and may be cut off in search results. Aim for ${LIMITS.title.max} or fewer, or write a shorter search title.`, at);
    else if (length < LIMITS.title.min) add("title-length", "should", "The title is short. Say what the article answers, and for whom.", at);
    else add("title-length", "good", "The title fits in search results.");
    if (ctx.otherTitles.some((t) => norm(t) === norm(title))) add("title-unique", "should", "Another article has the same title. Make clear how this one differs.", at);
  }
  const description = searchDescription(d);
  if (description) {
    const at = field(d.seoDescription.trim() ? "seoDescription" : "summary");
    if (description.length > LIMITS.description.max) add("description-length", "should", `The description is ${description.length} characters and will be cut off in search results. Aim for ${LIMITS.description.max} or fewer, or write a shorter search description.`, at);
    else if (description.length < LIMITS.description.min) add("description-length", "should", "The description is short. Add what the reader will learn.", at);
    else add("description-length", "good", "The description fits in search results.");
  }

  // --- Structure ---
  let section = false;
  let sinceHeading = 0;
  let headings = 0;
  let longSection = -1;
  d.body.forEach((b, block) => {
    if (b.type === "h2" || b.type === "h3") {
      if (!b.text.trim()) return;
      headings++;
      if (b.type === "h3" && !section) add(`h3-${block}`, "must", `The small heading "${b.text.trim()}" comes before any main heading. Make it a main heading, or add one above it.`, { block });
      if (b.type === "h2") section = true;
      sinceHeading = 0;
      return;
    }
    const n = visibleTexts({ ...d, body: [b] }).reduce((sum, t) => sum + wordsOf(t.text).length, 0);
    sinceHeading += n;
    if (sinceHeading > LIMITS.sectionWords && longSection < 0) longSection = block;
    if (b.type === "p" && n > LIMITS.paragraphWords) add(`long-${block}`, "should", `This paragraph has ${n} words. Shorter ones are easier to read on a phone.`, { block });
    if (b.type === "quote" && !isEmptyBlock(b)) {
      if (!b.text.trim()) add(`quote-${block}`, "must", "This quote has no text.", { block });
      if (!b.source.trim()) add(`quote-source-${block}`, "must", "Say who said this quote.", { block });
    }
    if (b.type === "table" && !isEmptyBlock(b)) {
      if (!b.caption.trim()) add(`table-${block}`, "must", "Give this table a caption that says what it shows.", { block });
      if (b.head.some((c) => !c.trim())) add(`table-head-${block}`, "must", "Every table column needs a heading.", { block });
    }
  });
  const { words } = articleStats(d);
  if (longSection >= 0) add("sections", "should", "There is a long stretch without a heading. Headings let readers find the part they came for.", { block: longSection });
  else if (headings) add("sections", "good", "Headings divide the article.");
  if (words > 0 && words < 250) add("depth", "should", `${words} words so far. There is no ideal length, but check that the article answers its question fully.`);

  // --- Links ---
  const paths = new Set(ctx.pages.map((p) => p.path));
  const internal = new Set<string>();
  let external = 0;
  for (const { block, text } of linkedTexts(d)) {
    for (const link of linksIn(text)) {
      const href = localHref(link.href);
      if (!link.text.trim()) add(`link-${block}-${href}`, "must", `The link to ${href} has no text.`, { block });
      if (/^\/([^/]|$)/.test(href)) {
        const path = href.split(/[?#]/)[0].replace(/(.)\/$/, "$1");
        if (paths.has(path)) internal.add(path);
        else add(`link-${block}-${href}`, "must", `The link "${link.text}" goes to ${path}, which is not a page on this website.`, { block });
      } else if (https(href)) external++;
      else add(`link-${block}-${href}`, "must", `The link "${link.text}" needs an address that starts with https:// or, for a page on this website, with /.`, { block });
      if (GENERIC.test(link.text.trim())) add(`link-text-${block}-${href}`, "should", `The link text "${link.text}" doesn't say where it goes. Name the page or the subject.`, { block });
    }
  }
  if (words > 0) {
    if (!internal.size) add("links-internal", "should", "No links to other pages of the website yet. Link to a page that helps the reader go further.");
    else add("links-internal", "good", `Links to ${internal.size} other page${internal.size > 1 ? "s" : ""} of the website.`);
    const main = d.services[0];
    if (main && internal.size && ![...internal].some((p) => p.startsWith("/services/"))) add("links-service", "should", `Consider a link to the ${serviceByKey(main).name} page where the article touches on it.`);
    if (!external && /\d+(\.\d+)?\s?%|\b(study|survey|research|according to|statistics)\b/i.test(visibleTexts(d).map((t) => t.text).join(" "))) {
      add("sources", "should", "The article mentions figures or research. Link to the source so readers can check it.");
    }
  }

  // --- Images ---
  const images: { image: DraftImage; target: Check["target"]; id: string }[] = [
    ...(d.cover ? [{ image: d.cover, target: field("cover.alt"), id: "cover" }] : []),
    ...d.body.flatMap((b, block) => (b.type === "image" && b.image ? [{ image: b.image, target: { block }, id: String(block) }] : [])),
  ];
  let described = 0;
  const seen = new Set<string>();
  for (const { image, target, id } of images) {
    const alt = image.alt.trim();
    if (!alt) add(`alt-${id}`, "must", id === "cover" ? "Describe the cover image for people who can't see it." : "Describe this image for people who can't see it.", target);
    else if (FILE_NAME.test(alt)) add(`alt-${id}`, "should", "The image description looks like a file name. Say what the image shows.", target);
    else if (/^(an? )?(image|picture|photo|photograph|graphic) of\b/i.test(alt)) add(`alt-${id}`, "should", 'Leave out "image of": screen readers already say it is an image.', target);
    else if (alt.length > LIMITS.alt) add(`alt-${id}`, "should", "The image description is long. One sentence is enough; put details in the text.", target);
    else if (seen.has(norm(alt))) add(`alt-${id}`, "should", "Two images have the same description. Say what is different.", target);
    else described++;
    seen.add(norm(alt));
  }
  if (images.length && described === images.length) add("alt", "good", images.length > 1 ? "Every image has a description." : "The image has a description.");
  if (!d.cover) add("cover", "should", "No cover image. Without one, shared links show the CALIX logo.", field("cover"));
  else if (d.cover.width < LIMITS.coverWidth) add("cover-size", "should", `The cover is ${d.cover.width} pixels wide. Link previews look best from ${LIMITS.coverWidth}.`, field("cover"));

  // --- Topic (optional) ---
  const topic = norm(d.topic);
  if (topic) {
    const terms = topic.split(" ").filter((w) => w.length > 2);
    const covers = (text: string) => {
      const t = ` ${norm(text)} `;
      return t.includes(` ${topic} `) || (terms.length > 0 && terms.every((w) => t.includes(` ${w}`)));
    };
    const firstParagraph = filled.find((b) => b.type === "p");
    const inTitle = covers(title);
    const inOpening = covers(`${d.summary} ${firstParagraph?.type === "p" ? plain(firstParagraph.text) : ""}`);
    if (!inTitle) add("topic-title", "should", `The title doesn't mention the topic "${d.topic.trim()}".`, field("title"));
    if (!inOpening) add("topic-opening", "should", "The summary and first paragraph don't mention the topic. Say early what the article is about.", field("summary"));
    if (inTitle && inOpening) add("topic", "good", "The title and the opening say what the article is about.");
    const all = ` ${norm(visibleTexts(d).map((t) => t.text).join(" "))} `;
    const times = all.split(` ${topic} `).length - 1;
    if (times >= 6 && times / Math.max(words, 1) > 0.025) add("topic-repeat", "should", `"${d.topic.trim()}" appears ${times} times. Repeating a phrase reads badly and doesn't help in search: use natural wording.`);
  }
  return out;
}

export const publishProblems = (d: Draft, ctx: GuideContext) => reviewArticle(d, ctx).filter((c) => c.level === "must");
