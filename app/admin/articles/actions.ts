"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { sessionForAction } from "@/lib/admin/session";
import { audit } from "@/lib/admin/audit";
import { createArticle, deleteArticle, restoreVersion, saveDraft, unpublishArticle, type ArticleResult } from "@/lib/articles/store";
import { publishArticle } from "@/lib/articles/publish";
import { removeUnusedImages } from "@/lib/articles/media";
import type { Check } from "@/lib/articles/guide";
import { ARTICLE_ID, MAX_DRAFT_CHARS, draftSchema, type Draft } from "@/lib/articles/schema";

export type ArticleState =
  | { ok: true; revision: number; savedAt: string; draft?: Draft }
  | { ok: false; error: string; reason: "session" | "conflict" | "problems" | "other"; problems?: Check[] };

const SIGNED_OUT: ArticleState = {
  ok: false,
  reason: "session",
  error: "Your session has ended, so nothing was saved. Your text is still on this page: sign in again in a new tab, then save here.",
};

const MESSAGE: Record<Extract<ArticleResult, { ok: false }>["reason"], string> = {
  unavailable: "Nothing was saved: the storage folder on the server is not available. Tell the site operator.",
  busy: "Nothing was saved: another save is still running. Try again in a moment.",
  missing: "Nothing was changed: this article or version no longer exists. Reload the page.",
  conflict: "This article was changed in another tab or by someone else, so nothing was saved. Copy anything you want to keep, then reload the page.",
  invalid: "Nothing was saved: part of the article is not in the expected form.",
  full: "There is no room for more articles. Delete drafts you no longer need.",
  problems: "Not published yet. Fix the points in the guide first.",
  published: "Take the article off the website before you delete it.",
};

const failure = (r: Extract<ArticleResult, { ok: false }>): ArticleState => ({
  ok: false,
  error: MESSAGE[r.reason],
  reason: r.reason === "conflict" || r.reason === "problems" ? r.reason : "other",
  ...(r.problems ? { problems: r.problems } : {}),
});
const invalid = (error: string): ArticleState => ({ ok: false, reason: "other", error });
const success = (r: Extract<ArticleResult, { ok: true }>, draft?: Draft): ArticleState => ({
  ok: true,
  revision: r.value.revision,
  savedAt: r.value.updatedAt,
  ...(draft ? { draft } : {}),
});

/** Arguments of a Server Action come from the browser and can be anything. */
const validTarget = (id: unknown, revision: unknown) => typeof id === "string" && ARTICLE_ID.test(id) && Number.isInteger(revision);

function readDraft(json: unknown): { draft: Draft } | { error: string } {
  if (typeof json !== "string" || json.length > MAX_DRAFT_CHARS) return { error: "Nothing was saved: the article is too long. Split it into two." };
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return { error: MESSAGE.invalid };
  }
  const r = draftSchema.safeParse(data);
  if (r.success) return { draft: r.data };
  const issue = r.error.issues[0];
  const at = issue.path[0] === "body" && typeof issue.path[1] === "number" ? `Block ${issue.path[1] + 1}: ` : "";
  return { error: `Nothing was saved. ${at}${issue.message}` };
}

/** Published articles appear in the list, the sitemap, the service pages and next to each other. */
function refreshWebsite() {
  revalidatePath("/", "layout");
  revalidatePath("/sitemap.xml");
}

export async function newArticle(): Promise<void> {
  const s = await sessionForAction();
  if (!s) redirect("/admin/login");
  const r = await createArticle(s.admin.id);
  await audit({
    adminId: s.admin.id,
    action: "article.create",
    outcome: r.ok ? "success" : "error",
    ip: s.ip,
    ...(r.ok ? { changes: { article: r.value.id } } : { detail: r.reason }),
  });
  redirect(r.ok ? `/admin/articles/${r.value.id}` : `/admin/articles?problem=${r.reason}`);
}

const EDITING_SESSION_MS = 30 * 60 * 1000;

/** Saves the draft; visitors see nothing of it. Runs every few seconds while someone writes. */
export async function saveArticle(id: string, revision: number, json: string): Promise<ArticleState> {
  const s = await sessionForAction();
  if (!s) return SIGNED_OUT;
  if (!validTarget(id, revision)) return invalid(MESSAGE.missing);
  const parsed = readDraft(json);
  if ("error" in parsed) return invalid(parsed.error);
  const r = await saveDraft(id, parsed.draft, { by: s.admin.id, baseRevision: revision });
  if (!r.ok) return failure(r);
  // One line in the activity log per editing session, not one per automatic save.
  const before = r.previous;
  if (!before || before.updatedBy !== s.admin.id || Date.now() - Date.parse(before.updatedAt) > EDITING_SESSION_MS) {
    await audit({ adminId: s.admin.id, action: "article.edit", outcome: "success", ip: s.ip, changes: { article: id } });
  }
  return success(r);
}

export async function publishArticleNow(id: string, revision: number, json: string, minor: boolean): Promise<ArticleState> {
  const s = await sessionForAction();
  if (!s) return SIGNED_OUT;
  if (!validTarget(id, revision)) return invalid(MESSAGE.missing);
  const parsed = readDraft(json);
  if ("error" in parsed) return invalid(parsed.error);
  const r = await publishArticle(id, parsed.draft, { by: s.admin.id, baseRevision: revision, minor: minor === true });
  await audit({
    adminId: s.admin.id,
    action: "article.publish",
    outcome: r.ok ? "success" : "error",
    ip: s.ip,
    ...(r.ok ? { changes: { article: id, slug: r.value.live?.draft.slug, replaced: Boolean(r.previous?.live) } } : { detail: r.reason }),
  });
  if (!r.ok) return failure(r);
  refreshWebsite();
  await removeUnusedImages().catch(() => 0);
  return success(r);
}

export async function unpublishArticleNow(id: string, revision: number): Promise<ArticleState> {
  const s = await sessionForAction();
  if (!s) return SIGNED_OUT;
  if (!validTarget(id, revision)) return invalid(MESSAGE.missing);
  const r = await unpublishArticle(id, { by: s.admin.id, baseRevision: revision });
  await audit({
    adminId: s.admin.id,
    action: "article.unpublish",
    outcome: r.ok ? "success" : "error",
    ip: s.ip,
    ...(r.ok ? { changes: { article: id, slug: r.previous?.live?.draft.slug } } : { detail: r.reason }),
  });
  if (!r.ok) return failure(r);
  refreshWebsite();
  return success(r);
}

/** Puts a published version back into the draft. The website changes only when the draft is published. */
export async function restoreArticleVersion(id: string, revision: number, at: string): Promise<ArticleState> {
  const s = await sessionForAction();
  if (!s) return SIGNED_OUT;
  if (!validTarget(id, revision) || typeof at !== "string") return invalid(MESSAGE.missing);
  const r = await restoreVersion(id, at, { by: s.admin.id, baseRevision: revision });
  await audit({
    adminId: s.admin.id,
    action: "article.restore-version",
    outcome: r.ok ? "success" : "error",
    ip: s.ip,
    ...(r.ok ? { changes: { article: id, version: at } } : { detail: r.reason }),
  });
  return r.ok ? success(r, r.value.draft) : failure(r);
}

export async function deleteArticleNow(id: string, revision: number): Promise<ArticleState> {
  const s = await sessionForAction();
  if (!s) return SIGNED_OUT;
  if (!validTarget(id, revision)) return invalid(MESSAGE.missing);
  const r = await deleteArticle(id, { baseRevision: revision });
  await audit({
    adminId: s.admin.id,
    action: "article.delete",
    outcome: r.ok ? "success" : "error",
    ip: s.ip,
    ...(r.ok ? { changes: { article: id } } : { detail: r.reason }),
  });
  return r.ok ? success(r) : failure(r);
}
