import "server-only";
import { createHash } from "node:crypto";
import { access, mkdir, readFile, readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { atomicWrite, storeDir, storeStatus } from "@/lib/settings/store";
import { MEDIA_FILE, MEDIA_PATH, slugify, type ArticleFile, type Draft, type DraftImage } from "./schema";
import { deletedArticles, listArticles } from "./store";

/**
 * Images uploaded in the article editor: SETTINGS_DIR/media, served at /media/<name>
 * (app/media/[file]/route.ts).
 *
 * An uploaded file is never stored or served as it came. It is decoded and written again as WebP,
 * at most 2400 px on its longer side, which also drops camera data such as the location. The name is
 * made here from the file's own name and a hash of the new image, so it never needs replacing.
 */

/** The browser shrinks larger photos before sending them (app/admin/articles/upload.ts). Matches Nginx's 1 MB limit. */
export const MAX_UPLOAD_BYTES = 1_000_000;
const MAX_SIDE = 2400;
const MAX_PIXELS = 50_000_000;
const FORMATS = new Set(["jpeg", "png", "webp", "heif"]); // heif: AVIF

const mediaDir = (root: string) => join(root, "media");

export type UploadResult = { ok: true; image: Pick<DraftImage, "src" | "width" | "height">; bytes: number } | { ok: false; reason: "unavailable" | "type" | "size" };

export async function saveImage(input: Buffer, name: string): Promise<UploadResult> {
  if (input.length > MAX_UPLOAD_BYTES) return { ok: false, reason: "size" };
  const status = await storeStatus();
  const root = status.ok ? storeDir() : null;
  if (!root) return { ok: false, reason: "unavailable" };
  let out;
  try {
    const image = sharp(input, { limitInputPixels: MAX_PIXELS, failOn: "error" });
    const meta = await image.metadata();
    if (!FORMATS.has(meta.format)) return { ok: false, reason: "type" };
    out = await image
      .autoOrient() // applies the camera's orientation before it is dropped
      .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 88 })
      .toBuffer({ resolveWithObject: true });
  } catch {
    return { ok: false, reason: "type" };
  }
  const hash = createHash("sha256").update(out.data).digest("hex").slice(0, 16);
  const file = `${slugify(name.replace(/\.[^.]*$/, ""), 60) || "image"}-${hash}.webp`;
  const dir = mediaDir(root);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, file);
  const exists = await access(path).then(
    () => true,
    () => false,
  );
  if (!exists) await atomicWrite(dir, path, out.data);
  return { ok: true, image: { src: `${MEDIA_PATH}${file}`, width: out.info.width, height: out.info.height }, bytes: out.data.length };
}

export async function readImage(file: string): Promise<Buffer | null> {
  const root = storeDir();
  if (!root || !MEDIA_FILE.test(file)) return null;
  return readFile(join(mediaDir(root), file)).catch(() => null);
}

const filesIn = (d: Draft) => [...(d.cover ? [d.cover] : []), ...d.body.flatMap((b) => (b.type === "image" && b.image ? [b.image] : []))].map((i) => i.src.slice(MEDIA_PATH.length));

/** Whether a published article shows this image. Others are visible to signed-in administrators only. */
export async function isPublished(file: string): Promise<boolean> {
  return (await listArticles()).articles.some((a) => a.live && filesIn(a.live.draft).includes(file));
}

const KEEP_UNUSED_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Deletes images that no article uses in its draft, its published version or an earlier one, once
 * they are a week old. Does nothing while any article file is unreadable, since it may use them.
 */
export async function removeUnusedImages(now = Date.now()): Promise<number> {
  const root = storeDir();
  if (!root) return 0;
  const { articles, broken } = await listArticles();
  if (broken.length) return 0;
  const all: ArticleFile[] = [...articles, ...(await deletedArticles())];
  const used = new Set(all.flatMap((a) => [a.draft, ...(a.live ? [a.live.draft] : []), ...a.history.map((h) => h.draft)].flatMap(filesIn)));
  let removed = 0;
  for (const file of await readdir(mediaDir(root)).catch(() => [] as string[])) {
    if (!MEDIA_FILE.test(file) || used.has(file)) continue;
    const path = join(mediaDir(root), file);
    const s = await stat(path).catch(() => null);
    if (!s || now - s.mtimeMs < KEEP_UNUSED_MS) continue;
    await rm(path, { force: true });
    removed++;
  }
  return removed;
}
