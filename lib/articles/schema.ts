/**
 * Articles written in the admin (docs/admin-panel-runbook.md §13). Shared by the editor in the
 * browser and by the server, so nothing here may import server code.
 *
 * A draft may be incomplete: these rules only bound its size and shape. What an article needs
 * before it can be published is in publishProblems() (lib/articles/guide.ts) and, as the last gate,
 * assertArticleValid() (content/insights.ts).
 */
import { z } from "zod";
import { services, type ServiceKey } from "@/content/services";

const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const text = (max: number) =>
  z
    .string()
    .max(max, `Keep this under ${max} characters.`)
    .refine((v) => !CONTROL.test(v), "Use plain text.");
const line = (max: number) => text(max).refine((v) => !/[\r\n]/.test(v), "Use a single line of plain text.");

export const SERVICE_KEYS = services.map((s) => s.key) as [ServiceKey, ...ServiceKey[]];

/** Uploaded images only: the name is chosen by the server (lib/articles/media.ts). */
export const MEDIA_FILE = /^[a-z0-9]+(?:-[a-z0-9]+)*-[a-f0-9]{16}\.webp$/;
export const MEDIA_PATH = "/media/";

export const draftImage = z
  .object({
    src: z.string().refine((v) => v.startsWith(MEDIA_PATH) && MEDIA_FILE.test(v.slice(MEDIA_PATH.length)), "Upload the image first."),
    width: z.number().int().min(1).max(10_000),
    height: z.number().int().min(1).max(10_000),
    alt: line(300),
    caption: line(300),
  })
  .strict();
export type DraftImage = z.infer<typeof draftImage>;

const cell = line(600);

/** Text in p, list, quote and table cells may use **bold**, *italic* and [links](/address): lib/articles/inline.ts. */
export const draftBlock = z.discriminatedUnion("type", [
  z.object({ type: z.literal("p"), text: text(6000) }).strict(),
  z.object({ type: z.literal("h2"), text: line(200) }).strict(),
  z.object({ type: z.literal("h3"), text: line(200) }).strict(),
  /** One item per line. */
  z.object({ type: z.literal("list"), ordered: z.boolean(), text: text(8000) }).strict(),
  z.object({ type: z.literal("quote"), text: text(1500), source: line(200) }).strict(),
  z.object({ type: z.literal("image"), image: draftImage.nullable() }).strict(),
  z
    .object({
      type: z.literal("table"),
      caption: line(200),
      head: z.array(cell).min(1).max(8),
      rows: z.array(z.array(cell).min(1).max(8)).min(1).max(60),
    })
    .strict()
    .refine((t) => t.rows.every((r) => r.length === t.head.length), "Every row needs the same number of cells."),
]);
export type DraftBlock = z.infer<typeof draftBlock>;

export const draftSchema = z
  .object({
    title: line(200),
    slug: line(100),
    summary: line(500),
    /** Title and description for search results, when they should differ from the title and summary. */
    seoTitle: line(200),
    seoDescription: line(500),
    /** The phrase readers would search for. Used by the writing guide only; never published. */
    topic: line(100),
    author: z.object({ name: line(100), role: line(100), url: line(300) }).strict(),
    services: z.array(z.enum(SERVICE_KEYS)).max(SERVICE_KEYS.length),
    cover: draftImage.nullable(),
    body: z.array(draftBlock).max(400, "An article can have at most 400 blocks."),
  })
  .strict();
export type Draft = z.infer<typeof draftSchema>;

export const MAX_DRAFT_CHARS = 400_000;

export const emptyDraft = (): Draft => ({
  title: "",
  slug: "",
  summary: "",
  seoTitle: "",
  seoDescription: "",
  topic: "",
  author: { name: "", role: "", url: "" },
  services: [],
  cover: null,
  body: [{ type: "p", text: "" }],
});

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const ARTICLE_ID = /^art_[a-z0-9]{12}$/;

/** A published version: the text as it was published, with its dates. */
export const publishedVersion = z
  .object({ at: z.string(), by: z.string(), published: isoDay, updated: isoDay.optional(), draft: draftSchema })
  .strict();
export type PublishedVersion = z.infer<typeof publishedVersion>;

export const HISTORY = 10;

export const articleFile = z
  .object({
    version: z.literal(1),
    revision: z.number().int().positive(),
    id: z.string().regex(ARTICLE_ID),
    createdAt: z.string(),
    createdBy: z.string(),
    updatedAt: z.string(),
    updatedBy: z.string(),
    draft: draftSchema,
    /** What visitors see, or null while the article is not published. */
    live: publishedVersion.nullable(),
    /** Earlier published versions, newest first. */
    history: z.array(publishedVersion).max(HISTORY),
    /** Addresses the article was published at before: they redirect to the current one. */
    previousSlugs: z.array(z.string().regex(SLUG)).max(30),
  })
  .strict();
export type ArticleFile = z.infer<typeof articleFile>;

/** "Why Brand Comes First!" → "why-brand-comes-first" */
export function slugify(input: string, max = 70): string {
  const s = input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f'’]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (s.length <= max) return s;
  const cut = s.slice(0, max + 1);
  return cut.slice(0, Math.max(cut.lastIndexOf("-"), 1)).replace(/-+$/g, "");
}
