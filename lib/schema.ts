import { siteUrl } from "@/lib/site-url";

/**
 * Stable JSON-LD identifiers, so every page describes the same entity
 * (calix-geo schema patterns). Structured data describes visible content; it
 * does not guarantee rich results, rankings or AI citations.
 */
export const orgId = `${siteUrl}/#organization`;
export const websiteId = `${siteUrl}/#website`;
export const pageUrl = (path: string) => `${siteUrl}${path === "/" ? "" : path}`;
export const serviceId = (path: string) => `${pageUrl(path)}#service`;
export const webPageId = (path: string) => `${pageUrl(path)}#webpage`;
export const ref = (id: string) => ({ "@id": id });
/** Full address of a file under /public. */
export const assetUrl = (src: string) => `${siteUrl}${src}`;

/** The page itself, tied to the site it belongs to. `about` and `mainEntity` name what it covers. */
export function webPageNode({
  type = "WebPage",
  path,
  name,
  description,
  about,
  mainEntity,
}: {
  type?: "WebPage" | "AboutPage" | "ContactPage" | "CollectionPage";
  path: string;
  name: string;
  description?: string;
  about?: object;
  mainEntity?: object;
}) {
  return {
    "@context": "https://schema.org",
    "@type": type,
    "@id": webPageId(path),
    url: pageUrl(path),
    name,
    ...(description ? { description } : {}),
    inLanguage: "en",
    isPartOf: ref(websiteId),
    ...(about ? { about } : {}),
    ...(mainEntity ? { mainEntity } : {}),
  };
}
