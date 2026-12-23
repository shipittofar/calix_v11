// The article editor's rules: text format, conversion, the guide, the store, images and restore.
import { after, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { assertArticleValid } from "@/content/insights";
import { toArticle } from "@/lib/articles/convert";
import { publishProblems, reviewArticle, type GuideContext } from "@/lib/articles/guide";
import { parseInline, plain } from "@/lib/articles/inline";
import { isPublished, readImage, removeUnusedImages, saveImage } from "@/lib/articles/media";
import { articleAt, getArticles } from "@/lib/articles/public";
import { publishArticle } from "@/lib/articles/publish";
import { keepArticlesAside, putArticles, readArchived, rollBackArticles } from "@/lib/articles/restore";
import { draftSchema, emptyDraft, slugify, type ArticleFile, type Draft } from "@/lib/articles/schema";
import { createArticle, deleteArticle, listArticles, readArticle, restoreVersion, saveDraft, unpublishArticle, type ArticleResult } from "@/lib/articles/store";
import { siteUrl } from "@/lib/site-url";

const dirs: string[] = [];
const freshDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "calix-articles-"));
  dirs.push(dir);
  return dir;
};
beforeEach(() => {
  process.env.SETTINGS_DIR = freshDir();
});
after(() => {
  delete process.env.SETTINGS_DIR;
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const context: GuideContext = {
  pages: [
    { path: "/", title: "Home" },
    { path: "/contact", title: "Contact" },
    { path: "/services/seo-geo", title: "SEO" },
  ],
  otherTitles: ["Another article"],
  takenSlugs: ["taken"],
};
const image = { src: "/media/a-photo-0123456789abcdef.webp", width: 1600, height: 900, alt: "A desk with paper sketches", caption: "" };
const complete = (change: Partial<Draft> = {}): Draft => ({
  ...emptyDraft(),
  title: "How a small studio plans a website",
  slug: "how-a-small-studio-plans-a-website",
  summary: "What we settle before anyone draws a page: who the site is for, what they need to decide, and what we leave out.",
  author: { name: "Test Person", role: "Test role", url: "" },
  services: ["web"],
  body: [
    { type: "p", text: "Planning comes first. See [how to reach us](/contact)." },
    { type: "h2", text: "What to settle" },
    { type: "p", text: "Three things." },
  ],
  ...change,
});
const ids = (d: Draft, level?: string) => reviewArticle(d, context).filter((c) => !level || c.level === level).map((c) => c.id);
const won = (r: ArticleResult): ArticleFile => {
  assert.ok(r.ok, r.ok ? "" : `${r.reason} ${JSON.stringify(r.problems ?? "")}`);
  return r.value;
};
const lost = (r: ArticleResult) => {
  assert.ok(!r.ok);
  return r.reason;
};
const by = "adm_test";

describe("text format", () => {
  test("bold, italic and links; everything else is plain text", () => {
    assert.equal(parseInline("Just text"), "Just text");
    assert.deepEqual(parseInline("A **b** and *c*, see [d](/e)."), ["A ", { text: "b", strong: true }, " and ", { text: "c", em: true }, ", see ", { text: "d", href: "/e" }, "."]);
    assert.equal(parseInline("2 * 3 * 4 and <script>alert(1)</script>"), "2 * 3 * 4 and <script>alert(1)</script>");
    assert.deepEqual(parseInline("[Wiki](https://en.wikipedia.org/wiki/A_(b))"), [{ text: "Wiki", href: "https://en.wikipedia.org/wiki/A_(b)" }]);
    assert.equal(plain("**Bold** [link](/x) and\nmore"), "Bold link and more");
  });

  test("very long input without a match stays fast", () => {
    const started = performance.now();
    for (const s of ["[".repeat(6000), "*".repeat(6000), "[a](".repeat(1500), "[a](((".repeat(1000)]) parseInline(s);
    assert.ok(performance.now() - started < 1000);
  });

  test("web addresses are made from titles", () => {
    assert.equal(slugify("Why Brand Comes First!"), "why-brand-comes-first");
    assert.equal(slugify("Café & crème: l’été"), "cafe-and-creme-lete");
    assert.ok(slugify("word ".repeat(40)).length <= 70);
    assert.equal(slugify("سلام"), "");
  });
});

describe("conversion", () => {
  test("a complete draft becomes a valid article; empty blocks are left out and own links become paths", () => {
    const d = complete({
      cover: image,
      body: [
        ...complete().body,
        { type: "p", text: "  " },
        { type: "image", image: null },
        { type: "list", ordered: true, text: "One\n\nTwo **strong**\n" },
        { type: "table", caption: "Costs", head: ["Item", "Price"], rows: [["A", `[page](${siteUrl}/contact)`]] },
        { type: "quote", text: "Said so.", source: "Someone" },
      ],
    });
    const a = toArticle(d, { published: "2026-12-01", updated: "2026-12-01" });
    assert.doesNotThrow(() => assertArticleValid(a));
    assert.deepEqual(a.body.map((b) => b.type), ["p", "h2", "p", "list", "table", "quote"]);
    assert.equal(a.updated, undefined, "the same day is not an update");
    const list = a.body[3];
    assert.ok(list.type === "list" && list.items.length === 2 && list.ordered);
    const table = a.body[4];
    assert.ok(table.type === "table");
    assert.deepEqual(table.rows[0][1], [{ text: "page", href: "/contact" }]);
  });

  test("drafts refuse foreign images, extra fields and uneven tables", () => {
    const refused = (d: unknown) => assert.ok(!draftSchema.safeParse(d).success);
    refused({ ...complete(), cover: { ...image, src: "https://example.com/x.webp" } });
    refused({ ...complete(), cover: { ...image, src: "/media/../settings.json" } });
    refused({ ...complete(), extra: 1 });
    refused({ ...complete(), body: [{ type: "table", caption: "", head: ["a", "b"], rows: [["1"]] }] });
    refused({ ...complete(), body: [{ type: "html", text: "<b>x</b>" }] });
    assert.ok(draftSchema.safeParse(emptyDraft()).success, "an empty draft can be saved");
  });
});

describe("guide", () => {
  test("a complete article has nothing to fix; an empty one lists what is missing", () => {
    assert.deepEqual(ids(complete({ cover: image }), "must"), []);
    assert.deepEqual(ids(emptyDraft(), "must"), ["title", "slug", "summary", "author", "services", "body"]);
  });

  test("whatever the guide lets through also passes the publication rules", () => {
    const bad: Partial<Draft>[] = [
      { slug: "Not a slug" },
      { author: { name: "A", role: "B", url: "http://example.com" } },
      { cover: { ...image, alt: " " } },
      { body: [{ type: "h3", text: "Too early" }, { type: "p", text: "Text" }] },
      { body: [{ type: "p", text: "[x](javascript:alert)" }] },
      { body: [{ type: "p", text: "[x](http://example.com)" }] },
      { body: [{ type: "p", text: "T" }, { type: "table", caption: "", head: ["A"], rows: [["1"]] }] },
    ];
    for (const change of bad) {
      const d = complete(change);
      assert.throws(() => assertArticleValid(toArticle(d, { published: "2026-12-01" })), JSON.stringify(change));
      assert.ok(publishProblems(d, context).length > 0, JSON.stringify(change));
    }
  });

  test("addresses in use, links to missing pages and quotes without a source are refused", () => {
    assert.ok(ids(complete({ slug: "taken" }), "must").includes("slug"));
    assert.deepEqual(ids(complete({ body: [{ type: "p", text: "See [this page of ours](/no-such-page)." }] }), "must"), ["link-0-/no-such-page"]);
    assert.deepEqual(ids(complete({ body: [{ type: "p", text: "See [us](/contact?service=web#top) or [home](/)." }] }), "must"), []);
    assert.deepEqual(ids(complete({ body: [{ type: "p", text: "Text" }, { type: "quote", text: "Words", source: "" }] }), "must"), ["quote-source-1"]);
  });

  test("lengths count the suffix; search fields take over from the title and summary", () => {
    const long = "A title that is clearly longer than any search result shows on a phone";
    assert.ok(ids(complete({ title: long }), "should").includes("title-length"));
    assert.ok(ids(complete({ title: long, seoTitle: "How a small studio plans a website" }), "good").includes("title-length"));
    assert.ok(ids(complete({ summary: "Short." }), "should").includes("description-length"));
    assert.ok(ids(complete({ title: "Another article" }), "should").includes("title-unique"));
  });

  test("suggestions for images, link texts and links", () => {
    const withAlt = (alt: string) => ids(complete({ cover: { ...image, alt } }), "should");
    assert.ok(withAlt("IMG_2041.jpg").includes("alt-cover"));
    assert.ok(withAlt("Image of a desk").includes("alt-cover"));
    assert.ok(ids(complete({ cover: { ...image, width: 600 } }), "should").includes("cover-size"));
    assert.ok(ids(complete({ body: [{ type: "p", text: "[Click here](/contact)" }] }), "should").some((id) => id.startsWith("link-text")));
    assert.ok(ids(complete({ body: [{ type: "p", text: "No links at all." }] }), "should").includes("links-internal"));
  });

  test("the topic is looked for in the title and opening, and repeating it is discouraged", () => {
    const summary = "Plans for a website start with who it is for, what they need to decide, and what we leave out.";
    assert.ok(ids(complete({ topic: "website plans", summary }), "good").includes("topic"), "in any order");
    assert.ok(ids(complete({ topic: "logo design" }), "should").includes("topic-title"));
    const stuffed = complete({ topic: "logo design", body: [{ type: "p", text: "Logo design is good. ".repeat(12) }] });
    assert.ok(ids(stuffed, "should").includes("topic-repeat"));
  });
});

describe("store", () => {
  test("draft, publish, change, unpublish: the website only ever shows what was published", async () => {
    const a = won(await createArticle(by));
    assert.equal((await getArticles()).length, 0);
    const b = won(await saveDraft(a.id, complete(), { by, baseRevision: a.revision }));
    assert.equal((await getArticles()).length, 0, "a saved draft is private");

    const c = won(await publishArticle(a.id, complete(), { by, baseRevision: b.revision, now: new Date("2026-12-01T10:00:00Z") }));
    assert.deepEqual((await getArticles()).map((x) => [x.slug, x.published, x.updated]), [["how-a-small-studio-plans-a-website", "2026-12-01", undefined]]);

    const d = won(await saveDraft(a.id, complete({ title: "Changed, not published" }), { by, baseRevision: c.revision }));
    assert.equal((await getArticles())[0].title, complete().title);

    const e = won(await unpublishArticle(a.id, { by, baseRevision: d.revision }));
    assert.equal((await getArticles()).length, 0);
    assert.equal(e.history.length, 1, "the version is kept");
    assert.equal(lost(await unpublishArticle(a.id, { by, baseRevision: e.revision })), "missing");
  });

  test("the first date stays; the updated date moves only when the text changed and it was not a small correction", async () => {
    let a = won(await createArticle(by));
    const publish = async (draft: Draft, day: string, minor = false) => {
      a = won(await publishArticle(a.id, draft, { by, baseRevision: a.revision, minor, now: new Date(`${day}T09:00:00Z`) }));
      return [a.live!.published, a.live!.updated];
    };
    assert.deepEqual(await publish(complete(), "2026-12-01"), ["2026-12-01", undefined]);
    assert.deepEqual(await publish(complete(), "2026-12-02"), ["2026-12-01", undefined], "nothing changed");
    assert.deepEqual(await publish(complete({ title: "How a small studio plans a site" }), "2026-12-03", true), ["2026-12-01", undefined], "small correction");
    assert.deepEqual(await publish(complete({ title: "A new view on planning a website" }), "2026-12-04"), ["2026-12-01", "2026-12-04"]);
    a = won(await unpublishArticle(a.id, { by, baseRevision: a.revision }));
    assert.deepEqual(await publish(complete({ title: "A new view on planning a website" }), "2026-12-09"), ["2026-12-01", "2026-12-04"], "back online unchanged");
  });

  test("an edit based on an older copy is refused and changes nothing", async () => {
    const a = won(await createArticle(by));
    won(await saveDraft(a.id, complete({ title: "First" }), { by, baseRevision: a.revision }));
    assert.equal(lost(await saveDraft(a.id, complete({ title: "Second" }), { by: "adm_other", baseRevision: a.revision })), "conflict");
    assert.equal(lost(await publishArticle(a.id, complete(), { by, baseRevision: a.revision })), "conflict");
    assert.equal((await readArticle(a.id))!.draft.title, "First");
  });

  test("an incomplete article is not published, and two articles can't share an address", async () => {
    const a = won(await createArticle(by));
    const r = await publishArticle(a.id, emptyDraft(), { by, baseRevision: a.revision });
    assert.ok(!r.ok && r.reason === "problems" && r.problems!.length > 3);
    won(await publishArticle(a.id, complete(), { by, baseRevision: a.revision }));
    const b = won(await createArticle(by));
    const clash = await publishArticle(b.id, complete({ title: "Something else entirely here" }), { by, baseRevision: b.revision });
    assert.deepEqual(!clash.ok && clash.problems!.map((p) => p.id), ["slug"]);
  });

  test("a changed address leads from the old one to the new one, only while the article is published", async () => {
    let a = won(await createArticle(by));
    a = won(await publishArticle(a.id, complete({ slug: "first" }), { by, baseRevision: a.revision }));
    a = won(await publishArticle(a.id, complete({ slug: "second" }), { by, baseRevision: a.revision }));
    a = won(await publishArticle(a.id, complete({ slug: "third" }), { by, baseRevision: a.revision }));
    assert.deepEqual([await articleAt("first"), await articleAt("second"), await articleAt("third"), await articleAt("fourth")], ["third", "third", "third", null]);
    a = won(await publishArticle(a.id, complete({ slug: "first" }), { by, baseRevision: a.revision }));
    assert.deepEqual([await articleAt("first"), await articleAt("third")], ["first", "first"], "going back makes no loop");
    won(await unpublishArticle(a.id, { by, baseRevision: a.revision }));
    assert.deepEqual([await articleAt("first"), await articleAt("third")], [null, null]);
  });

  test("earlier versions can be put back into the draft; at most ten are kept", async () => {
    let a = won(await createArticle(by));
    for (let i = 1; i <= 13; i++) {
      a = won(await publishArticle(a.id, complete({ title: `Version number ${i} of this article` }), { by, baseRevision: a.revision, now: new Date(Date.UTC(2026, 11, i)) }));
    }
    assert.equal(a.history.length, 10);
    const oldest = a.history[9];
    const r = won(await restoreVersion(a.id, oldest.at, { by, baseRevision: a.revision }));
    assert.equal(r.draft.title, "Version number 3 of this article");
    assert.equal(r.live!.draft.title, "Version number 13 of this article", "the website did not change");
    assert.equal(lost(await restoreVersion(a.id, "2020-01-01", { by, baseRevision: r.revision })), "missing");
  });

  test("only unpublished articles can be deleted, and the file is kept for the operator", async () => {
    let a = won(await createArticle(by));
    a = won(await publishArticle(a.id, complete(), { by, baseRevision: a.revision }));
    assert.equal(lost(await deleteArticle(a.id, { baseRevision: a.revision })), "published");
    a = won(await unpublishArticle(a.id, { by, baseRevision: a.revision }));
    won(await deleteArticle(a.id, { baseRevision: a.revision }));
    assert.equal((await listArticles()).articles.length, 0);
    assert.ok(existsSync(join(process.env.SETTINGS_DIR!, "articles", "deleted", `${a.id}.json`)));
  });

  test("a damaged file falls back to its last good copy and is reported; ids are never paths", async () => {
    const a = won(await createArticle(by));
    won(await saveDraft(a.id, complete(), { by, baseRevision: a.revision }));
    writeFileSync(join(process.env.SETTINGS_DIR!, "articles", `${a.id}.json`), "{ broken");
    const list = await listArticles();
    assert.deepEqual(list.broken, [a.id]);
    assert.equal(list.articles.length, 1);
    for (const id of ["../settings", "art_", `${a.id}/../x`, "ART_ABCDEFGHIJKL"]) assert.equal(await readArticle(id), null);
  });

  test("without a storage folder nothing is saved and the website still works", async () => {
    delete process.env.SETTINGS_DIR;
    assert.equal(lost(await createArticle(by)), "unavailable");
    assert.deepEqual(await getArticles(), []);
  });
});

describe("images", () => {
  const photo = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: "white" } });

  test("every image is written again as WebP: smaller, without camera data, under a safe name", async () => {
    const jpeg = await photo(3000, 1500).withExif({ IFD0: { Make: "SecretCamera" } }).jpeg().toBuffer();
    assert.ok(jpeg.includes("SecretCamera"));
    const r = await saveImage(jpeg, "../../My Photo (1).JPG");
    assert.ok(r.ok);
    assert.match(r.image.src, /^\/media\/my-photo-1-[a-f0-9]{16}\.webp$/);
    assert.deepEqual([r.image.width, r.image.height], [2400, 1200]);
    const stored = (await readImage(r.image.src.slice(7)))!;
    assert.equal((await sharp(stored).metadata()).format, "webp");
    assert.ok(!stored.includes("SecretCamera"));
    const again = await saveImage(jpeg, "../../My Photo (1).JPG");
    assert.ok(again.ok && again.image.src === r.image.src);
    assert.equal(readdirSync(join(process.env.SETTINGS_DIR!, "media")).length, 1);
  });

  test("a sideways phone photo is stored upright", async () => {
    const r = await saveImage(await photo(400, 200).withMetadata({ orientation: 6 }).jpeg().toBuffer(), "x.jpg");
    assert.ok(r.ok);
    assert.deepEqual([r.image.width, r.image.height], [200, 400]);
  });

  test("other files are refused, whatever they are called", async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><script>alert(1)</script></svg>');
    const gif = await photo(10, 10).gif().toBuffer();
    for (const [bytes, reason] of [[svg, "type"], [gif, "type"], [Buffer.from("<html>"), "type"], [Buffer.alloc(0), "type"], [Buffer.alloc(1_000_001), "size"]] as const) {
      assert.deepEqual(await saveImage(bytes, "photo.jpg"), { ok: false, reason });
    }
    // Small to send, enormous to open.
    const bomb = await sharp({ create: { width: 9000, height: 9000, channels: 3, background: "white" }, limitInputPixels: false }).png().toBuffer();
    assert.ok(bomb.length < 1_000_000);
    assert.deepEqual(await saveImage(bomb, "photo.png"), { ok: false, reason: "type" });
    for (const name of ["../admins.json", "x.webp", "a-0123456789abcdef.webp/../../admins.json"]) assert.equal(await readImage(name), null);
  });

  test("an image is public only while a published article shows it, and unused ones go after a week", async () => {
    const upload = async (width: number) => {
      const r = await saveImage(await photo(width, 100).png().toBuffer(), "shot.png");
      assert.ok(r.ok);
      return { ...r.image, alt: "A white rectangle", caption: "" };
    };
    const used = await upload(1300);
    const unused = await upload(1400);
    const recent = await upload(1500);
    const file = (i: { src: string }) => i.src.slice(7);
    let a = won(await createArticle(by));
    a = won(await saveDraft(a.id, complete({ cover: used }), { by, baseRevision: a.revision }));
    assert.equal(await isPublished(file(used)), false);
    a = won(await publishArticle(a.id, complete({ cover: used }), { by, baseRevision: a.revision }));
    assert.equal(await isPublished(file(used)), true);
    won(await publishArticle(a.id, complete(), { by, baseRevision: a.revision }));
    assert.equal(await isPublished(file(used)), false);

    const old = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
    for (const i of [used, unused]) utimesSync(join(process.env.SETTINGS_DIR!, "media", file(i)), old, old);
    assert.equal(await removeUnusedImages(), 1);
    assert.ok(await readImage(file(used)), "an earlier version still shows it");
    assert.ok(await readImage(file(recent)));
    assert.equal(await readImage(file(unused)), null);
  });
});

describe("restore from a backup", () => {
  test("articles in the backup come back, later ones stay, and a rollback undoes it", async () => {
    const live = process.env.SETTINGS_DIR!;
    const upload = await saveImage(await sharp({ create: { width: 1300, height: 700, channels: 3, background: "white" } }).png().toBuffer(), "cover.png");
    assert.ok(upload.ok);
    const cover = { ...upload.image, alt: "A white rectangle", caption: "" };
    let old = won(await createArticle(by));
    old = won(await publishArticle(old.id, complete({ cover }), { by, baseRevision: old.revision }));

    // What tar would unpack from a backup made now.
    const backup = freshDir();
    for (const d of ["articles", "media"]) cpSync(join(live, d), join(backup, d), { recursive: true, filter: (f) => !/\.(bak|lock)$/.test(f) });

    // Afterwards: the article changes, its image is lost, and a new article is written.
    const changed = won(await saveDraft(old.id, complete({ title: "Changed after the backup" }), { by, baseRevision: old.revision }));
    rmSync(join(live, "media", cover.src.slice(7)));
    const later = won(await createArticle(by));
    const text = (id: string) => readFileSync(join(live, "articles", `${id}.json`), "utf8");
    const [before, laterBefore] = [text(old.id), text(later.id)];

    const archived = await readArchived(backup);
    assert.ok(!("bad" in archived) && archived.articles.length === 1 && archived.images.length === 1);
    const aside = freshDir();
    const kept = await keepArticlesAside(live, aside, [old.id]);
    assert.equal(await putArticles(live, backup, archived, "restore"), "done");
    const restored = (await readArticle(old.id))!;
    assert.equal(restored.draft.title, complete().title);
    assert.ok(restored.revision > changed.revision, "an editor still open on the old copy can't overwrite it");
    assert.ok(await readImage(cover.src.slice(7)));
    assert.equal(text(later.id), laterBefore);

    const undone = await rollBackArticles(live, aside, [old.id], kept);
    assert.ok(undone !== "busy" && undone.putBack.includes(`articles/${old.id}.json`));
    assert.equal(text(old.id), before);
  });

  test("a changed image or a broken article makes the backup invalid", async () => {
    const dir = freshDir();
    mkdirSync(join(dir, "articles"));
    writeFileSync(join(dir, "articles", "art_abcdefghijkl.json"), "{}");
    assert.deepEqual(await readArchived(dir), { bad: "articles/art_abcdefghijkl.json" });
    rmSync(join(dir, "articles"), { recursive: true });
    mkdirSync(join(dir, "media"));
    writeFileSync(join(dir, "media", "x-0123456789abcdef.webp"), "not the image it says");
    assert.deepEqual(await readArchived(dir), { bad: "media/x-0123456789abcdef.webp" });
  });
});
