// Articles from the admin to the website: who may do what, what visitors see, and what stays private.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import http from "node:http";
import { resolve } from "node:path";
import sharp from "sharp";
import { emptyDraft, type Draft } from "@/lib/articles/schema";
import { createArticle, readArticle } from "@/lib/articles/store";
import { publishArticle } from "@/lib/articles/publish";
import { startApp, type RunningApp } from "../helpers/app";
import { adminEnv, browser, cli, enrolAndSignIn, EMAIL } from "../helpers/admin";
import type { Client } from "../helpers/http";

const { dir, env } = adminEnv();
let app: RunningApp;
let admin: Client;

before(async () => {
  cli(env, "add", EMAIL);
  app = await startApp(env);
  admin = (await enrolAndSignIn(app.base)).client;
  process.env.SETTINGS_DIR = dir; // the store functions below write where the site reads
});
after(async () => {
  delete process.env.SETTINGS_DIR;
  await app?.stop();
});

const cookies = () => [...admin.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
const picture = () => sharp({ create: { width: 1300, height: 700, channels: 3, background: "white" } }).png().toBuffer();
const upload = async (body: Buffer | string, headers: Record<string, string> = {}) =>
  fetch(`${app.base}/admin/articles/upload`, { method: "POST", body: new Uint8Array(Buffer.from(body)), headers: { origin: app.base, "x-file-name": "Studio%20desk.png", ...headers } });

const draft = (change: Partial<Draft>): Draft => ({
  ...emptyDraft(),
  title: "Test article for the integration test",
  slug: "test-article",
  summary: "A summary that is only here to test the page.",
  author: { name: "Test Person", role: "Test role", url: "" },
  services: ["web"],
  body: [{ type: "p", text: "Some **strong** words and [a link](/contact). <script>alert(1)</script>" }],
  ...change,
});
async function publish(change: Partial<Draft>, id?: string) {
  const made = id ? null : await createArticle("adm_test");
  const base = made?.ok ? made.value : await readArticle(id ?? "");
  assert.ok(base, "the article to publish exists");
  const r = await publishArticle(base.id, draft(change), { by: "adm_test", baseRevision: base.revision });
  assert.ok(r.ok, JSON.stringify(r));
  return r.value.id;
}
/** Status and headers exactly as sent: fetch() would merge a header that is sent twice. */
const raw = (path: string) =>
  new Promise<{ status: number; location: string[] }>((done, fail) => {
    http
      .get(app.base + path, (r) => {
        r.resume();
        const at = r.rawHeaders.flatMap((h, i) => (i % 2 === 0 && h.toLowerCase() === "location" ? [r.rawHeaders[i + 1]] : []));
        r.on("end", () => done({ status: r.statusCode ?? 0, location: at }));
      })
      .on("error", fail);
  });

describe("access", () => {
  test("the article pages need a session", async () => {
    for (const path of ["/admin/articles", "/admin/articles/art_abcdefghijkl"]) {
      const { res } = await browser(app.base).get(path);
      assert.equal(res.status, 307);
      assert.match(res.headers.get("location") ?? "", /\/admin\/login$/);
    }
    assert.equal((await admin.get("/admin/articles")).res.status, 200);
    assert.equal((await admin.get("/admin/articles/art_abcdefghijkl")).res.status, 404);
  });

  test("uploads need a session, the site's own page, and a real image", async () => {
    const png = await picture();
    assert.equal((await upload(png)).status, 401);
    assert.equal((await upload(png, { cookie: cookies(), origin: "https://example.com" })).status, 403);
    assert.equal((await upload(png, { cookie: cookies(), "sec-fetch-site": "cross-site" })).status, 403);
    assert.equal((await upload("<svg xmlns='http://www.w3.org/2000/svg'/>", { cookie: cookies() })).status, 415);
    assert.equal((await upload(Buffer.alloc(1_000_001), { cookie: cookies() })).status, 413);
    assert.ok(!existsSync(resolve(dir, "media")), "nothing was stored");
  });

  test("a new article opens in the editor", async () => {
    const r = await admin.submit("/admin/articles", {}, { index: 1 });
    assert.equal(r.res.status, 303);
    const { res, html } = await admin.get(new URL(r.location!, app.base).pathname);
    assert.equal(res.status, 200);
    assert.match(html, /Untitled article/);
    assert.match(res.headers.get("content-security-policy") ?? "", /script-src 'self' 'nonce-/);
  });
});

describe("the website", () => {
  test("an image is private until its article is published; then the page shows it", async () => {
    const res = await upload(await picture(), { cookie: cookies() });
    assert.equal(res.status, 200);
    const { image } = (await res.json()) as { image: { src: string; width: number; height: number } };
    assert.match(image.src, /^\/media\/studio-desk-[a-f0-9]{16}\.webp$/);
    assert.equal((await fetch(app.base + image.src)).status, 404);
    const own = await fetch(app.base + image.src, { headers: { cookie: cookies() } });
    assert.deepEqual([own.status, own.headers.get("cache-control")], [200, "private, no-store"]);

    await publish({ cover: { ...image, alt: "A white rectangle", caption: "" } });
    const shown = await fetch(app.base + image.src);
    assert.deepEqual([shown.status, shown.headers.get("content-type"), shown.headers.get("cache-control")], [200, "image/webp", "public, max-age=31536000, immutable"]);
    assert.equal((await fetch(`${app.base}/_next/image?url=${encodeURIComponent(image.src)}&w=1200&q=75`)).status, 200);

    const page = await fetch(`${app.base}/insights/test-article`);
    const html = await page.text();
    assert.equal(page.status, 200);
    assert.match(html, /<strong>strong<\/strong>/);
    assert.match(html, /<a href="\/contact">a link<\/a>/);
    assert.ok(!html.includes("<script>alert(1)"), "text is never markup");
    assert.match(html, new RegExp(`property="og:image" content="[^"]*${image.src}"`));
    assert.match(html, /"@type":"Article"/);
    assert.ok(!/name="robots" content="noindex/.test(html));
  });

  test("a moved article redirects once; made-up addresses are not found and leave nothing on the disk", async () => {
    const id = await publish({ slug: "first-address", title: "An article that will move elsewhere" });
    await publish({ slug: "second-address", title: "An article that will move elsewhere" }, id);
    const moved = await raw("/insights/first-address");
    assert.equal(moved.status, 308);
    assert.equal(moved.location.length, 1);
    assert.match(moved.location[0], /\/insights\/second-address$/);
    assert.equal((await raw("/insights/second-address")).status, 200);

    for (const path of ["made-up-1", "made-up-2", "x".repeat(300), "%2e%2e%2fadmin", "a%00b", "%E0%A4%A"]) {
      const r = await raw(`/insights/${path}`);
      assert.ok([400, 404].includes(r.status), `${path.slice(0, 20)}: ${r.status}`);
    }
    assert.match(await (await fetch(`${app.base}/insights/made-up-1`)).text(), /noindex/);
    const server = resolve(import.meta.dirname, "../../.next/server");
    for (const place of ["app", "route-cache"]) {
      const kept = existsSync(resolve(server, place)) ? readdirSync(resolve(server, place), { recursive: true }).map(String) : [];
      assert.deepEqual(kept.filter((f) => /made-up|xxxx|%2F/i.test(f)), []);
    }
  });

  test("from the third article on, the list and the sitemap are offered to search engines", async () => {
    const refresh = () => admin.submit("/admin/status", {}, { index: 1 });
    await refresh();
    const list = async () => (await fetch(`${app.base}/insights`)).text();
    const map = async () => (await fetch(`${app.base}/sitemap.xml`)).text();
    assert.match(await list(), /noindex/);
    assert.ok(!(await map()).includes("/insights"));
    await publish({ slug: "third-article", title: "The third article opens the list" });
    await refresh();
    const html = await list();
    assert.ok(!/name="robots" content="noindex/.test(html));
    assert.match(html, /The third article opens the list/);
    const xml = await map();
    for (const slug of ["test-article", "second-address", "third-article"]) assert.ok(xml.includes(`/insights/${slug}</loc>`), slug);
    assert.ok(!xml.includes("first-address"));
    assert.match(await (await fetch(`${app.base}/services/web-design-development`)).text(), /The third article opens the list/);
  });
});
