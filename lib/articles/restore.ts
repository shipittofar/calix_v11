import "server-only";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, readdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { atomicWrite, withLock } from "@/lib/settings/store";
import { MEDIA_FILE, type ArticleFile } from "./schema";
import { parseArticle } from "./store";

/**
 * Articles and their images inside a settings backup (lib/admin/restore.ts, runbook §5).
 *
 * An article in the backup replaces the live one, which is kept aside like the settings files.
 * Articles written after the backup, and all images, stay: a restore never loses writing. Images
 * are only added, because their name says what is in them.
 */

export const ARCHIVED_ARTICLE = /^(?:\.\/)?(?:articles\/art_[a-z0-9]{12}\.json|media\/[a-z0-9-]+-[a-f0-9]{16}\.webp)$/;
export type ArchivedArticles = { articles: ArticleFile[]; images: string[] };

const names = (dir: string) => readdir(dir).catch(() => [] as string[]);

/** Reads and checks what was unpacked. Returns the name of the first bad file instead when there is one. */
export async function readArchived(scratch: string): Promise<ArchivedArticles | { bad: string }> {
  const articles: ArticleFile[] = [];
  for (const name of await names(join(scratch, "articles"))) {
    const a = parseArticle(await readFile(join(scratch, "articles", name), "utf8"));
    if (!a || `${a.id}.json` !== name) return { bad: `articles/${name}` };
    articles.push(a);
  }
  const images: string[] = [];
  for (const name of await names(join(scratch, "media"))) {
    const hash = createHash("sha256").update(await readFile(join(scratch, "media", name))).digest("hex").slice(0, 16);
    if (!MEDIA_FILE.test(name) || !name.endsWith(`-${hash}.webp`)) return { bad: `media/${name}` };
    images.push(name);
  }
  return { articles, images };
}

const filesOf = (id: string) => [`${id}.json`, `${id}.json.bak`];
const exists = (path: string) => stat(path).then(() => true, () => false);

/** Copies the live files the restore will replace into `aside/articles`. Returns the names it found. */
export async function keepArticlesAside(root: string, aside: string, ids: string[]): Promise<string[]> {
  const kept: string[] = [];
  for (const file of ids.flatMap(filesOf)) {
    if (!(await exists(join(root, "articles", file)))) continue;
    await mkdir(join(aside, "articles"), { recursive: true, mode: 0o700 });
    await copyFile(join(root, "articles", file), join(aside, "articles", file));
    kept.push(file);
  }
  return kept;
}

export async function putArticles(root: string, scratch: string, archived: ArchivedArticles, by: string): Promise<"done" | "busy"> {
  if (!archived.articles.length && !archived.images.length) return "done";
  const dir = join(root, "articles");
  const media = join(root, "media");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await mkdir(media, { recursive: true, mode: 0o700 });
  return withLock(dir, async () => {
    // Images first, so no article ever points at one that is not there yet.
    for (const name of archived.images) {
      if (!(await exists(join(media, name)))) await atomicWrite(media, join(media, name), await readFile(join(scratch, "media", name)));
    }
    for (const a of archived.articles) {
      const path = join(dir, `${a.id}.json`);
      const live = parseArticle(await readFile(path, "utf8").catch(() => ""));
      const revision = Math.max(live?.revision ?? 0, a.revision) + 1; // an editor still open elsewhere must not overwrite this
      await atomicWrite(dir, path, `${JSON.stringify({ ...a, revision, updatedAt: new Date().toISOString(), updatedBy: by }, null, 2)}\n`);
    }
    return "done" as const;
  });
}

/** Undoes putArticles from the copies kept aside. Added images stay; unused ones are cleared later. */
export async function rollBackArticles(root: string, aside: string, ids: string[], kept: string[]): Promise<{ putBack: string[]; removed: string[] } | "busy"> {
  const putBack: string[] = [];
  const removed: string[] = [];
  if (!ids.length) return { putBack, removed };
  const dir = join(root, "articles");
  return withLock(dir, async () => {
    for (const file of ids.flatMap(filesOf)) {
      if (kept.includes(file)) {
        await copyFile(join(aside, "articles", file), join(dir, `.${file}.tmp`));
        await rename(join(dir, `.${file}.tmp`), join(dir, file));
        putBack.push(`articles/${file}`);
      } else if (await exists(join(dir, file))) {
        await rm(join(dir, file), { force: true });
        removed.push(`articles/${file}`);
      }
    }
    return { putBack, removed };
  });
}
