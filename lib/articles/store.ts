import "server-only";
import { randomInt } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { atomicWrite, storeDir, storeStatus, withLock } from "@/lib/settings/store";
import type { Check } from "./guide";
import { ARTICLE_ID, HISTORY, articleFile, emptyDraft, type ArticleFile, type Draft, type PublishedVersion } from "./schema";

/**
 * Articles written in the admin: one file per article in SETTINGS_DIR/articles, with the same
 * guarantees as the settings (lib/settings/store.ts): atomic writes that keep the previous file as
 * `.bak`, a revision that refuses edits based on an older copy, and validation on every read.
 *
 * File names are ids made here (art_ and 12 characters); no path ever comes from input. All writes
 * share one lock (articles.lock), because publishing must compare addresses across articles.
 */

const dirOf = (root: string) => join(root, "articles");
const fileOf = (root: string, id: string) => join(dirOf(root), `${id}.json`);
export const MAX_ARTICLES = 500;

export function parseArticle(text: string): ArticleFile | null {
  try {
    const r = articleFile.safeParse(JSON.parse(text));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

const cache = new Map<string, { key: string; value: ArticleFile }>();

async function readFileAt(path: string, id: string): Promise<{ value: ArticleFile | null; broken: boolean }> {
  let key: string;
  try {
    const s = await stat(path);
    key = `${s.mtimeMs}:${s.size}:${s.ino}`;
  } catch {
    cache.delete(path);
    return { value: null, broken: false };
  }
  const hit = cache.get(path);
  if (hit?.key === key) return { value: hit.value, broken: false };
  const valid = async (p: string) => {
    const a = parseArticle(await readFile(p, "utf8").catch(() => ""));
    return a?.id === id ? a : null;
  };
  const value = await valid(path);
  if (value) {
    cache.set(path, { key, value });
    return { value, broken: false };
  }
  console.error(`[articles] ${id}.json is unreadable or invalid; using the last valid copy`);
  return { value: hit?.value ?? (await valid(`${path}.bak`)), broken: true };
}

export type ArticleList = { articles: ArticleFile[]; /** Ids whose file can't be read; `articles` holds their last good copy, if any. */ broken: string[] };

/** Every article, most recently changed first. Never throws: without a store the list is empty. */
export async function listArticles(): Promise<ArticleList> {
  const root = storeDir();
  if (!root) return { articles: [], broken: [] };
  let names: string[];
  try {
    names = await readdir(dirOf(root));
  } catch {
    return { articles: [], broken: [] };
  }
  const ids = names.filter((n) => n.endsWith(".json")).map((n) => n.slice(0, -5)).filter((id) => ARTICLE_ID.test(id));
  const read = await Promise.all(ids.map(async (id) => ({ id, ...(await readFileAt(fileOf(root, id), id)) })));
  return {
    articles: read.flatMap((r) => (r.value ? [r.value] : [])).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    broken: read.filter((r) => r.broken).map((r) => r.id),
  };
}

export async function readArticle(id: string): Promise<ArticleFile | null> {
  const root = storeDir();
  if (!root || !ARTICLE_ID.test(id)) return null;
  return (await readFileAt(fileOf(root, id), id)).value;
}

export type ArticleResult =
  | { ok: true; value: ArticleFile; previous: ArticleFile | null }
  | { ok: false; reason: "unavailable" | "busy" | "missing" | "conflict" | "invalid" | "full" | "problems" | "published"; problems?: Check[] };
type Refusal = Extract<ArticleResult, { ok: false }>;
type Change = Pick<ArticleFile, "draft" | "live" | "history" | "previousSlugs">;

export const refuse = (reason: Refusal["reason"], problems?: Check[]): Refusal => ({ ok: false, reason, ...(problems ? { problems } : {}) });

async function locked<T>(task: (root: string) => Promise<T>): Promise<T | Refusal> {
  const status = await storeStatus();
  const root = status.ok ? storeDir() : null;
  if (!root) return refuse("unavailable");
  await mkdir(dirOf(root), { recursive: true, mode: 0o700 });
  const outcome = await withLock(dirOf(root), () => task(root));
  return outcome === "busy" ? refuse("busy") : (outcome as T);
}

async function write(root: string, next: ArticleFile, previous: ArticleFile | null): Promise<ArticleResult> {
  const parsed = articleFile.safeParse(next);
  if (!parsed.success) return refuse("invalid");
  await atomicWrite(dirOf(root), fileOf(root, next.id), `${JSON.stringify(parsed.data, null, 2)}\n`);
  cache.delete(fileOf(root, next.id));
  return { ok: true, value: parsed.data, previous };
}

/** Changes one article. Refused when it was saved by someone else since `baseRevision`. */
export function changeArticle(
  id: string,
  opts: { by: string; baseRevision: number },
  apply: (current: ArticleFile) => Promise<Change | Refusal> | Change | Refusal,
): Promise<ArticleResult> {
  return locked(async (root) => {
    const current = await readArticle(id);
    if (!current) return refuse("missing");
    if (current.revision !== opts.baseRevision) return refuse("conflict");
    const next = await apply(current);
    if ("ok" in next) return next;
    return write(root, { ...current, ...next, revision: current.revision + 1, updatedAt: new Date().toISOString(), updatedBy: opts.by }, current);
  });
}

const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
const newId = () => `art_${Array.from({ length: 12 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("")}`;

/** Starts an article. The author is carried over from the last one, since it is usually the same person. */
export function createArticle(by: string): Promise<ArticleResult> {
  return locked(async (root) => {
    const { articles } = await listArticles();
    if (articles.length >= MAX_ARTICLES) return refuse("full");
    const at = new Date().toISOString();
    const last = articles.find((a) => a.createdBy === by && a.draft.author.name);
    const draft = { ...emptyDraft(), ...(last ? { author: last.draft.author } : {}) };
    return write(root, { version: 1, revision: 1, id: newId(), createdAt: at, createdBy: by, updatedAt: at, updatedBy: by, draft, live: null, history: [], previousSlugs: [] }, null);
  });
}

export const saveDraft = (id: string, draft: Draft, opts: { by: string; baseRevision: number }) =>
  changeArticle(id, opts, (a) => ({ ...a, draft }));

/** Puts a version at the front of the history. */
export const keepVersion = (version: PublishedVersion | null, history: PublishedVersion[]) =>
  (version ? [version, ...history.filter((h) => h.at !== version.at)] : history).slice(0, HISTORY);

/** Takes the article off the website. The draft and every version are kept. */
export const unpublishArticle = (id: string, opts: { by: string; baseRevision: number }) =>
  changeArticle(id, opts, (a) => (a.live ? { ...a, live: null, history: keepVersion(a.live, a.history) } : refuse("missing")));

/** Puts a published version (the live one or an earlier one) back into the draft. The website does not change. */
export const restoreVersion = (id: string, at: string, opts: { by: string; baseRevision: number }) =>
  changeArticle(id, opts, (a) => {
    const version = [a.live, ...a.history].find((v) => v?.at === at);
    return version ? { ...a, draft: version.draft } : refuse("missing");
  });

/** Removes an unpublished article from the list. Its file moves to articles/deleted/, where the operator can find it. */
export function deleteArticle(id: string, opts: { baseRevision: number }): Promise<ArticleResult> {
  return locked(async (root): Promise<ArticleResult> => {
    const current = await readArticle(id);
    if (!current) return refuse("missing");
    if (current.revision !== opts.baseRevision) return refuse("conflict");
    if (current.live) return refuse("published");
    const bin = join(dirOf(root), "deleted");
    await mkdir(bin, { recursive: true, mode: 0o700 });
    await rename(fileOf(root, id), join(bin, `${id}.json`));
    await rm(`${fileOf(root, id)}.bak`, { force: true });
    cache.delete(fileOf(root, id));
    return { ok: true, value: current, previous: current };
  });
}

/** Articles deleted in the admin: their images are kept as long as the file is. */
export async function deletedArticles(): Promise<ArticleFile[]> {
  const root = storeDir();
  if (!root) return [];
  const bin = join(dirOf(root), "deleted");
  const names = await readdir(bin).catch(() => [] as string[]);
  const read = await Promise.all(names.filter((n) => n.endsWith(".json")).map(async (n) => parseArticle(await readFile(join(bin, n), "utf8").catch(() => ""))));
  return read.filter((a) => a !== null);
}
