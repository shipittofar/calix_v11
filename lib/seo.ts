import type { Metadata } from "next";
import { site } from "@/content/site";
import { TITLE_SUFFIX } from "@/lib/title-suffix";

/**
 * Consistent per-page metadata (docs/seo-audit.md): unique title and
 * description, a self-referencing canonical, Open Graph and Twitter tags.
 * Pages share one social image made from the real logo artwork
 * (public/brand/og-default.png, generated with the calix-logo placement script), unless they pass
 * images of their own (articles and case studies).
 */
type ShareImage = { url: string; width: number; height: number; alt: string };
const defaultShareImage: ShareImage = { url: "/brand/og-default.png", width: 1200, height: 630, alt: "CALIX creative studio logo" };

/** The first image that link previews can show. Several of them do not read AVIF. */
function pickShareImage(images: { src: string; width: number; height: number; alt: string }[]): ShareImage {
  const image = images.find((i) => /\.(png|jpe?g|webp)$/i.test(i.src));
  return image ? { url: image.src, width: image.width, height: image.height, alt: image.alt } : defaultShareImage;
}

export function pageMetadata({
  title,
  description,
  path,
  absoluteTitle = false,
  noindex = false,
  follow = true,
  type = "website",
  publishedTime,
  modifiedTime,
  authors,
  images = [],
}: {
  title: string;
  description: string;
  /** Canonical path, for example "/services". Omit for pages that should have none. */
  path?: string;
  absoluteTitle?: boolean;
  noindex?: boolean;
  follow?: boolean;
  type?: "website" | "article";
  publishedTime?: string;
  modifiedTime?: string;
  authors?: string[];
  /** The page's own images, best first. Without a usable one, the shared logo image is used. */
  images?: { src: string; width: number; height: number; alt: string }[];
}): Metadata {
  const shareImage = pickShareImage(images);
  const fullTitle = absoluteTitle ? title : `${title}${TITLE_SUFFIX}`;
  return {
    title: absoluteTitle ? { absolute: title } : title,
    description,
    alternates: path ? { canonical: path } : undefined,
    openGraph: {
      type,
      siteName: site.name,
      locale: "en_GB",
      title: fullTitle,
      description,
      url: path,
      images: [shareImage],
      ...(type === "article" ? { publishedTime, modifiedTime, authors } : {}),
    },
    twitter: { card: "summary_large_image", title: fullTitle, description, images: [shareImage.url] },
    // Preview deployments (NOINDEX=true) stay noindex on every page. Without this fallback, the
    // page-level `robots` key would override the noindex set in app/layout.tsx.
    robots:
      process.env.NOINDEX === "true"
        ? { index: false, follow: false }
        : noindex
          ? { index: false, follow }
          : undefined,
  };
}
