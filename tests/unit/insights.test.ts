import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { articleImages, articles, assertArticleValid, type Article } from "@/content/insights";
import { fixtureArticles } from "@/content/fixtures";
import { pageMetadata } from "@/lib/seo";
import { siteUrl } from "@/lib/site-url";
import { orgId, ref, webPageNode, websiteId } from "@/lib/schema";
import sitemap from "@/app/sitemap";
import { MOTION_BOOT_SCRIPT } from "@/lib/motion";

// Articles come from the code only: no admin store here.
delete process.env.SETTINGS_DIR;

const valid: Article = {
  slug: "a-real-slug",
  title: "Title",
  summary: "Summary",
  author: { name: "Name", role: "Role" },
  published: "2026-10-01",
  services: ["seo"],
  body: [{ type: "p", text: "Text" }],
};
const refused = (change: Partial<Article>, rule: RegExp) => assert.throws(() => assertArticleValid({ ...valid, ...change }), rule);

describe("article rules", () => {
  test("a minimal article and the fixture that uses every block are accepted", () => {
    assert.doesNotThrow(() => assertArticleValid(valid));
    for (const a of fixtureArticles) assert.doesNotThrow(() => assertArticleValid(a));
    const used = new Set(fixtureArticles.flatMap((a) => a.body.map((b) => b.type)));
    assert.deepEqual([...used].sort(), ["h2", "h3", "image", "list", "p", "quote", "table"]);
  });

  test("a named author is required", () => {
    refused({ author: { name: " ", role: "Role" } }, /named author/);
    refused({ author: { name: "Name", role: "Role", url: "http://example.com" } }, /https/);
  });

  test("dates must be real and in order", () => {
    refused({ published: "2026-02-30" }, /published date/);
    refused({ published: "1 October" }, /published date/);
    refused({ updated: "2026-09-30" }, /updated date/);
  });

  test("slugs, services and the body are checked", () => {
    refused({ slug: "Not a slug" }, /slug/);
    refused({ services: [] }, /related service/);
    refused({ body: [] }, /body is empty/);
  });

  test("images need alt text, a local path and a size", () => {
    const image = { src: "/insights/x.webp", width: 10, height: 10, alt: "What it shows" };
    refused({ cover: { ...image, alt: " " } }, /alt text/);
    refused({ body: [{ type: "image", ...image, src: "https://example.com/x.png" }] }, /under \/public/);
    refused({ body: [{ type: "image", ...image, width: 0 }] }, /width and height/);
  });

  test("links go to this site or to an https address", () => {
    for (const href of ["javascript:alert(1)", "http://example.com", "//example.com", "contact"]) {
      refused({ body: [{ type: "p", text: [{ text: "Link", href }] }] }, /must start with/);
      refused({ body: [{ type: "list", items: [[{ text: "Link", href }]] }] }, /must start with/);
      refused({ body: [{ type: "table", caption: "T", head: ["A"], rows: [[[{ text: "Link", href }]]] }] }, /must start with/);
    }
    for (const href of ["/", "/contact", "https://example.com/a"]) {
      assert.doesNotThrow(() => assertArticleValid({ ...valid, body: [{ type: "p", text: [{ text: "Link", href }] }] }));
    }
  });

  test("headings keep their order and table rows match the header", () => {
    refused({ body: [{ type: "h3", text: "Too early" }] }, /before any h2/);
    refused({ body: [{ type: "table", caption: "T", head: ["A", "B"], rows: [["1"]] }] }, /2 cells/);
  });
});

describe("article metadata", () => {
  const images = (m: ReturnType<typeof pageMetadata>) => (m.openGraph?.images as { url: string }[]).map((i) => i.url);
  const base = { title: "T", description: "D", path: "/x" };

  test("a page's own image is used in link previews; AVIF and pages without one fall back to the logo", () => {
    const img = (src: string) => ({ src, width: 1200, height: 630, alt: "A" });
    assert.deepEqual(images(pageMetadata({ ...base, images: [img("/a.avif"), img("/b.webp")] })), ["/b.webp"]);
    assert.deepEqual(images(pageMetadata({ ...base, images: [img("/a.avif")] })), ["/brand/og-default.png"]);
    assert.deepEqual(images(pageMetadata(base)), ["/brand/og-default.png"]);
  });

  test("the cover comes before the body images", () => {
    assert.deepEqual(articleImages(fixtureArticles[0]).map((i) => i.alt), ["Fixture cover image", "Fixture body image"]);
  });
});

describe("structured data and sitemap", () => {
  test("a page node points at the site and carries only what it is given", () => {
    const node = webPageNode({ path: "/studio", name: "Studio", about: ref(orgId) });
    assert.equal(node["@id"], `${siteUrl}/studio#webpage`);
    assert.deepEqual(node.isPartOf, { "@id": websiteId });
    assert.ok(!("description" in node) && !("mainEntity" in node));
  });

  test("the sitemap lists unique addresses, no fixtures, and no guessed dates", async () => {
    const entries = await sitemap();
    const urls = entries.map((e) => e.url);
    assert.equal(new Set(urls).size, urls.length);
    assert.equal(urls[0], siteUrl);
    assert.ok(!urls.some((u) => /fixture|thank-you|admin/.test(u)));
    // No articles in the code and no store in this test, so the archive is still closed.
    assert.ok(!urls.some((u) => u.includes("/insights")));
    for (const e of entries) if (!e.url.includes("/insights")) assert.equal(e.lastModified, undefined);
    assert.ok(articles.every((a) => !a.fixture));
  });
});

describe("home page loading screen", () => {
  test("it covers the headline for about two seconds at most, and the leaving time matches everywhere", () => {
    const [, out, cap] = /dataset\.loader="done"\},(\d+)\)\}\},(\d+)\)/.exec(MOTION_BOOT_SCRIPT) ?? [];
    assert.ok(Number(cap) + Number(out) <= 2100);
    const player = readFileSync("components/home/story/StoryPlayer.tsx", "utf8");
    assert.equal(/LOADER_OUT_MS = (\d+)/.exec(player)?.[1], out);
    assert.ok(Number(/LOADER_MIN_MS = (\d+)/.exec(player)?.[1]) < Number(cap));
    const css = Number(/cx-loader-out ([\d.]+)s/.exec(readFileSync("app/cinema.css", "utf8"))?.[1]) * 1000;
    assert.ok(css <= Number(out));
  });
});
