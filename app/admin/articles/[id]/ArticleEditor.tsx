"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { services } from "@/content/services";
import { ArticleView } from "@/components/insights/ArticleView";
import { toArticle } from "@/lib/articles/convert";
import { reviewArticle, type Check, type GuideContext } from "@/lib/articles/guide";
import { draftSchema, slugify, type Draft, type DraftBlock, type PublishedVersion } from "@/lib/articles/schema";
import { deleteArticleNow, publishArticleNow, restoreArticleVersion, saveArticle, unpublishArticleNow, type ArticleState } from "../actions";
import { BlockEditor, KINDS, blockOf, type Kind } from "./BlockEditor";
import { Dialog } from "./Dialog";
import { Guide } from "./Guide";
import { ImageField } from "./ImageField";
import { GrowingText } from "./TextArea";

type Row = { key: string; block: DraftBlock };
type Fields = Omit<Draft, "body">;
type Problem = { reason: Extract<ArticleState, { ok: false }>["reason"] | "offline"; text: string };
type Question = null | { kind: "publish" | "unpublish" | "delete" } | { kind: "restore"; at: string };

const AUTOSAVE_MS = 2500;
const rowsOf = (body: DraftBlock[]): Row[] => body.map((block, i) => ({ key: `s${i}`, block }));
const fresh = (block: DraftBlock): Row => ({ key: crypto.randomUUID().slice(0, 8), block });
const fieldId = (name: string) => `a-${name.replace(".", "-")}`;
const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
/** The field a writer means by "this block": its text, or the file picker of an empty image. */
const mainField = (box: HTMLElement | null | undefined) => box?.querySelector<HTMLElement>("[data-main]") ?? box?.querySelector<HTMLElement>("input");
const day = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** Text that could not be saved is kept in this browser until a save succeeds. */
const localCopy = {
  key: (id: string) => `calix-article-${id}`,
  read(id: string) {
    try {
      return localStorage.getItem(localCopy.key(id));
    } catch {
      return null;
    }
  },
  write(id: string, json: string | null) {
    try {
      if (json === null) localStorage.removeItem(localCopy.key(id));
      else localStorage.setItem(localCopy.key(id), json);
    } catch {
      // private window or full storage: the text is still on the page
    }
  },
};
const never = () => () => {};

export function ArticleEditor({
  id,
  initialRevision,
  initialDraft,
  savedAt,
  live,
  history,
  context,
  site,
  listed,
}: {
  id: string;
  initialRevision: number;
  initialDraft: Draft;
  savedAt: string;
  live: PublishedVersion | null;
  history: { at: string; title: string }[];
  context: GuideContext;
  site: string;
  /** Whether the Insights list is (or will be, with this article) open to search engines. */
  listed: boolean;
}) {
  const router = useRouter();
  const [fields, setFields] = useState<Fields>(() => {
    const { body: _body, ...rest } = initialDraft;
    void _body;
    return rest;
  });
  const [rows, setRows] = useState<Row[]>(() => rowsOf(initialDraft.body));
  const [ownSlug, setOwnSlug] = useState(() => initialDraft.slug !== "" && initialDraft.slug !== slugify(initialDraft.title));
  const [mode, setMode] = useState<"edit" | "preview">("edit");
  const [question, setQuestion] = useState<Question>(null);
  const [minor, setMinor] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [notice, setNotice] = useState("");
  const [usedCopy, setUsedCopy] = useState(false);
  const [saved, setSaved] = useState(() => ({ json: JSON.stringify(initialDraft), at: savedAt }));

  const draft = useMemo<Draft>(() => ({ ...fields, body: rows.map((r) => r.block) }), [fields, rows]);
  const json = useMemo(() => JSON.stringify(draft), [draft]);
  const dirty = json !== saved.json;
  const later = useDeferredValue(draft);
  const checks = useMemo(() => reviewArticle(later, context), [later, context]);
  const must = checks.filter((c) => c.level === "must");
  const liveJson = useMemo(() => (live ? JSON.stringify(live.draft) : null), [live]);
  const upToDate = liveJson === json;

  // --- Saving. One request at a time: each carries the revision the one before it returned. ---
  const revision = useRef(initialRevision);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const now = useRef({ json, saved: saved.json, stopped: false });
  useEffect(() => {
    now.current.json = json;
    now.current.saved = saved.json;
  }, [json, saved.json]);

  const send = useCallback(
    (action: (revision: number, json: string) => Promise<ArticleState>) => {
      const job = queue.current.then(async (): Promise<ArticleState | null> => {
        const sent = now.current.json;
        setSaving(true);
        let r: ArticleState | null;
        try {
          r = await action(revision.current, sent);
        } catch {
          r = null;
        }
        setSaving(false);
        if (r?.ok) {
          const stored = r.draft ? JSON.stringify(r.draft) : sent;
          revision.current = r.revision;
          now.current.saved = stored;
          setSaved({ json: stored, at: r.savedAt });
          setProblem(null);
          localCopy.write(id, null);
        } else {
          setProblem(r ? { reason: r.reason, text: r.error } : { reason: "offline", text: "Not saved: the website did not answer. Your text is still on this page and will be saved when you go on writing or press Save draft." });
          if (sent !== now.current.saved) localCopy.write(id, sent);
        }
        setUsedCopy(true);
        return r;
      });
      queue.current = job;
      return job;
    },
    [id],
  );
  const save = useCallback(() => send((rev, text) => saveArticle(id, rev, text)), [id, send]);

  // After a conflict or a sign-out, saving again on its own can't succeed: wait for the writer.
  const paused = problem?.reason === "conflict" || problem?.reason === "session";
  useEffect(() => {
    if (!dirty || paused) return;
    const t = setTimeout(() => {
      if (now.current.json !== now.current.saved) void save();
    }, AUTOSAVE_MS);
    return () => clearTimeout(t);
  }, [json, dirty, paused, save]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [dirty]);

  // Leaving through a link inside the admin: save what the timer has not saved yet.
  useEffect(() => {
    const state = now.current;
    return () => {
      if (!state.stopped && state.json !== state.saved) void saveArticle(id, revision.current, state.json).catch(() => localCopy.write(id, state.json));
    };
  }, [id]);

  // --- Text kept in this browser after a failed save, offered when the page opens again. ---
  const copy = useSyncExternalStore(never, () => localCopy.read(id), () => null);
  const recovered = useMemo(() => {
    if (usedCopy || !copy || copy === saved.json) return null;
    try {
      const r = draftSchema.safeParse(JSON.parse(copy));
      return r.success ? r.data : null;
    } catch {
      return null;
    }
  }, [copy, usedCopy, saved.json]);

  const load = (d: Draft) => {
    const { body, ...rest } = d;
    setFields(rest);
    setRows(body.map(fresh));
    setOwnSlug(true);
  };

  // --- Editing ---
  const set = <K extends keyof Fields>(name: K, value: Fields[K]) => {
    setNotice("");
    setFields((f) => ({ ...f, [name]: value }));
  };
  const setTitle = (title: string) => {
    setNotice("");
    // Until it is published or edited by hand, the web address follows the title.
    setFields((f) => ({ ...f, title, ...(ownSlug || live ? {} : { slug: slugify(title) }) }));
  };

  const caret = useRef<null | { key: string; at: number | "end" }>(null);
  useEffect(() => {
    const want = caret.current;
    if (!want) return;
    caret.current = null;
    const el = mainField(document.getElementById(`block-${want.key}`));
    el?.focus();
    if (el instanceof HTMLTextAreaElement) {
      const at = want.at === "end" ? el.value.length : want.at;
      el.setSelectionRange(at, at);
    }
  }, [rows]);

  const put = (next: Row[], focus?: { key: string; at: number | "end" }) => {
    setNotice("");
    if (focus) caret.current = focus;
    setRows(next.length ? next : [fresh(blockOf("p"))]);
  };
  const splice = (i: number, remove: number, ...add: Row[]) => [...rows.slice(0, i), ...add, ...rows.slice(i + remove)];
  const actionsFor = (i: number) => ({
    // By key and on the latest rows: an image can arrive after the writer has moved on.
    change: (block: DraftBlock) => {
      const { key } = rows[i];
      setNotice("");
      setRows((all) => all.map((r) => (r.key === key ? { ...r, block } : r)));
    },
    replace: (blocks: DraftBlock[], focus?: { index: number; start?: boolean }) => {
      const add = blocks.map((block, n) => (n === 0 ? { key: rows[i].key, block } : fresh(block)));
      const at = add[focus?.index ?? add.length - 1];
      put(splice(i, 1, ...add), { key: at.key, at: focus?.start ? 0 : "end" });
    },
    joinPrevious: () => {
      const above = rows[i - 1];
      const { block } = rows[i];
      if (!("text" in block)) return;
      if (!block.text) return put(splice(i, 1), { key: above.key, at: "end" });
      if (above.block.type !== "p") return;
      const start = above.block.text.trimEnd();
      const joined = start ? `${start} ${block.text}` : block.text;
      put(splice(i - 1, 2, { key: above.key, block: { type: "p", text: joined } }), { key: above.key, at: start ? start.length + 1 : 0 });
    },
    addBelow: () => {
      const row = fresh(blockOf("p"));
      put(splice(i + 1, 0, row), { key: row.key, at: 0 });
    },
    remove: () => {
      const next = splice(i, 1);
      const near = next[Math.min(i, next.length - 1)];
      put(next, near ? { key: near.key, at: "end" } : undefined);
    },
    move: (by: -1 | 1) => {
      const next = [...rows];
      [next[i], next[i + by]] = [next[i + by], next[i]];
      setNotice(`Block moved to position ${i + by + 1}.`);
      setRows(next);
    },
  });
  const append = (kind: Kind) => {
    const row = fresh(blockOf(kind));
    const last = rows[rows.length - 1];
    // An empty paragraph at the end gives way to what was asked for.
    const empty = last?.block.type === "p" && !last.block.text.trim();
    put([...(empty ? rows.slice(0, -1) : rows), row], { key: row.key, at: 0 });
  };

  const jump = (target: NonNullable<Check["target"]>) => {
    setMode("edit");
    // After the fields are on the page again.
    setTimeout(() => {
      const box = "field" in target ? document.getElementById(fieldId(target.field)) : document.getElementById(`block-${rows[target.block]?.key}`);
      const details = box?.closest("details");
      if (details) details.open = true;
      const el = "field" in target ? box : mainField(box);
      el?.scrollIntoView({ block: "center" });
      el?.focus({ preventScroll: true });
    });
  };

  // --- Publishing and the rest ---
  const askToPublish = () => {
    setNotice("");
    if (must.length) {
      document.getElementById("guide-title")?.scrollIntoView({ block: "center" });
      if (must[0].target) jump(must[0].target);
      setProblem({ reason: "problems", text: `Not published yet. ${must[0].text}${must.length > 1 ? ` The guide lists ${must.length - 1} more.` : ""}` });
      return;
    }
    setMinor(false);
    setQuestion({ kind: "publish" });
  };

  async function confirm() {
    if (!question) return;
    const { kind } = question;
    if (kind === "delete") now.current.stopped = true;
    const r = await send((rev, text) => {
      if (question.kind === "restore") return restoreArticleVersion(id, rev, question.at);
      if (question.kind === "publish") return publishArticleNow(id, rev, text, minor);
      return question.kind === "unpublish" ? unpublishArticleNow(id, rev) : deleteArticleNow(id, rev);
    });
    setQuestion(null);
    if (!r?.ok) {
      now.current.stopped = false;
      return;
    }
    if (kind === "delete") return router.push("/admin/articles");
    if (r.draft) load(r.draft);
    setNotice(
      kind === "publish" ? "Published. The website shows this version now." : kind === "unpublish" ? "Taken off the website. The draft is still here." : "This version is in the draft now. The website has not changed.",
    );
  }

  const main = fields.services[0] ?? "";
  const status = saving ? "Saving…" : problem && dirty ? "Not saved" : dirty ? "Changes not saved yet" : `Saved at ${clock(saved.at)}`;
  const address = `/insights/${fields.slug}`;
  const moved = live && live.draft.slug !== fields.slug;

  return (
    <>
      <header className="grid gap-2">
        <h1 className="text-[34px]">{fields.title.trim() || "Untitled article"}</h1>
        <p className="type-small text-secondary">
          {live ? (upToDate ? "Published. The website shows this version. " : "Published. Your latest changes are not on the website yet. ") : "Draft. Only administrators can see it. "}
          {live ? (
            <Link href={`/insights/${live.draft.slug}`} className="link" target="_blank">
              View on the website<span className="visually-hidden"> (opens in a new tab)</span>
            </Link>
          ) : null}
        </p>
      </header>

      {recovered ? (
        <div className="admin-notice" role="alert">
          <p className="font-medium">This browser has text from an earlier visit that was never saved.</p>
          <p className="mt-3 flex flex-wrap gap-3">
            <button
              type="button"
              className="btn btn-secondary btn-compact"
              onClick={() => {
                load(recovered);
                setUsedCopy(true);
              }}
            >
              Use that text
            </button>
            <button
              type="button"
              className="tool"
              onClick={() => {
                localCopy.write(id, null);
                setUsedCopy(true);
              }}
            >
              Discard it
            </button>
          </p>
        </div>
      ) : null}
      {problem ? (
        <div className="error-summary" role="alert">
          <p className="font-medium">{problem.text}</p>
          {problem.reason === "session" ? (
            <p className="mt-2">
              <a href="/admin/login" target="_blank" className="link">
                Sign in (opens in a new tab)
              </a>
            </p>
          ) : null}
        </div>
      ) : null}
      <p role="status" className={notice ? "admin-notice" : "visually-hidden"}>
        {notice}
      </p>

      <div className="editor-grid">
        {mode === "preview" ? (
          <div
            className="article-preview"
            onClickCapture={(e) => {
              // Links in the preview are for reading, not for leaving the editor.
              if (e.target instanceof Element && e.target.closest("a")) {
                e.preventDefault();
                e.stopPropagation();
              }
            }}
          >
            <ArticleView preview article={toArticle(draft, live ?? { published: new Date().toISOString().slice(0, 10) })} />
          </div>
        ) : (
          <div className="grid gap-12">
            <section aria-label="Title and summary" className="grid gap-6">
              <div className="field">
                <label htmlFor={fieldId("title")}>Title</label>
                <GrowingText id={fieldId("title")} className="input--h2" value={fields.title} maxLength={200} onText={(v) => setTitle(v.replace(/\n/g, " "))} />
              </div>
              <div className="field">
                <label htmlFor={fieldId("summary")}>Summary</label>
                <span id="a-summary-help" className="field__help">
                  One or two sentences on what the reader gets. Shown under the title, in the list and in search results.
                </span>
                <GrowingText id={fieldId("summary")} aria-describedby="a-summary-help" value={fields.summary} maxLength={500} onText={(v) => set("summary", v.replace(/\n/g, " "))} />
              </div>
              <div className="field">
                <label htmlFor={fieldId("slug")}>Web address</label>
                <span id="a-slug-help" className="field__help">
                  {site.replace(/^https?:\/\//, "")}/insights/{fields.slug || "…"}
                  {live ? ". If you change it, the old address leads to the new one." : ""}
                </span>
                <input
                  id={fieldId("slug")}
                  className="input"
                  aria-describedby="a-slug-help"
                  value={fields.slug}
                  maxLength={100}
                  autoCapitalize="none"
                  spellCheck={false}
                  onChange={(e) => {
                    setOwnSlug(e.target.value !== "");
                    set("slug", e.target.value);
                  }}
                  onBlur={(e) => set("slug", slugify(e.target.value || fields.title, 100))}
                />
              </div>
            </section>

            <section aria-labelledby="cover-title" className="grid gap-4">
              <h2 id="cover-title" className="text-[26px]">
                Cover image
              </h2>
              <ImageField id={fieldId("cover")} label="Cover image" help="Shown under the title and in link previews. At least 1200 pixels wide. Large photos are made smaller for you." image={fields.cover} onChange={(cover) => set("cover", cover)} />
            </section>

            <section aria-labelledby="body-title" className="grid gap-4">
              <h2 id="body-title" className="text-[26px]">
                Article
              </h2>
              <p className="type-small text-secondary">
                Write here, or paste from Word or Google Docs: headings, lists, links and tables are kept. Press Enter for a new paragraph.
                Bold, italic and links show as marks here, such as **bold**, and as formatting in the preview.
              </p>
              <ol className="blocks">
                {rows.map((row, i) => (
                  <BlockEditor key={row.key} id={`block-${row.key}`} index={i} count={rows.length} block={row.block} pages={context.pages} actions={actionsFor(i)} />
                ))}
              </ol>
              <div role="group" aria-label="Add a block at the end" className="add-blocks">
                <span className="type-small">Add</span>
                {(Object.keys(KINDS) as Kind[]).map((k) => (
                  <button key={k} type="button" className="tool" onClick={() => append(k)}>
                    {KINDS[k]}
                  </button>
                ))}
              </div>
            </section>

            <fieldset className="grid gap-6">
              <legend className="text-[26px] font-display">Author</legend>
              <p className="type-small text-secondary">A real person who works at CALIX, with their real role.</p>
              <div className="grid gap-6 md:grid-cols-2">
                <div className="field">
                  <label htmlFor={fieldId("author.name")}>Name</label>
                  <input id={fieldId("author.name")} className="input" maxLength={100} value={fields.author.name} onChange={(e) => set("author", { ...fields.author, name: e.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="a-author-role">Role</label>
                  <input id="a-author-role" className="input" maxLength={100} value={fields.author.role} onChange={(e) => set("author", { ...fields.author, role: e.target.value })} />
                </div>
              </div>
              <div className="field">
                <label htmlFor={fieldId("author.url")}>Profile address (optional)</label>
                <span id="a-author-url-help" className="field__help">
                  The author&rsquo;s own public profile, for example on LinkedIn. It starts with https://
                </span>
                <input id={fieldId("author.url")} type="url" className="input" aria-describedby="a-author-url-help" maxLength={300} value={fields.author.url} onChange={(e) => set("author", { ...fields.author, url: e.target.value })} />
              </div>
            </fieldset>

            <fieldset className="grid gap-4">
              <legend className="text-[26px] font-display">Related services</legend>
              <div className="field">
                <label htmlFor={fieldId("services")}>Main service</label>
                <span id="a-services-help" className="field__help">
                  The article appears on this service&rsquo;s page and links to it.
                </span>
                <select
                  id={fieldId("services")}
                  className="input"
                  aria-describedby="a-services-help"
                  value={main}
                  onChange={(e) => {
                    const next = services.find((s) => s.key === e.target.value)?.key;
                    if (next) set("services", [next, ...fields.services.slice(1).filter((k) => k !== next)]);
                  }}
                >
                  <option value="" disabled>
                    Choose a service
                  </option>
                  {services.map((s) => (
                    <option key={s.key} value={s.key}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              {main ? (
                <div role="group" aria-label="Also related">
                  <p className="type-small">Also related (optional)</p>
                  {services
                    .filter((s) => s.key !== main)
                    .map((s) => (
                      <label key={s.key} className="choice">
                        <input
                          type="checkbox"
                          checked={fields.services.includes(s.key)}
                          onChange={(e) => set("services", e.target.checked ? [...fields.services, s.key] : fields.services.filter((k) => k !== s.key))}
                        />{" "}
                        {s.name}
                      </label>
                    ))}
                </div>
              ) : null}
            </fieldset>

            <details className="more">
              <summary>Search settings (optional)</summary>
              <div className="mt-6 grid gap-6">
                <div className="field">
                  <label htmlFor={fieldId("topic")}>Topic</label>
                  <span id="a-topic-help" className="field__help">
                    The question or phrase a reader would type. Only the guide uses it; it is never published.
                  </span>
                  <input id={fieldId("topic")} className="input" aria-describedby="a-topic-help" maxLength={100} value={fields.topic} onChange={(e) => set("topic", e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor={fieldId("seoTitle")}>Search title</label>
                  <span id="a-seoTitle-help" className="field__help">
                    Leave empty to use the title. &ldquo;— CALIX&rdquo; is added for you.
                  </span>
                  <input id={fieldId("seoTitle")} className="input" aria-describedby="a-seoTitle-help" maxLength={200} value={fields.seoTitle} onChange={(e) => set("seoTitle", e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor={fieldId("seoDescription")}>Search description</label>
                  <span id="a-seoDescription-help" className="field__help">
                    Leave empty to use the summary.
                  </span>
                  <GrowingText id={fieldId("seoDescription")} aria-describedby="a-seoDescription-help" maxLength={500} value={fields.seoDescription} onText={(v) => set("seoDescription", v.replace(/\n/g, " "))} />
                </div>
              </div>
            </details>

            <details className="more">
              <summary>Versions, taking offline, deleting</summary>
              <div className="mt-6 grid gap-6">
                {live || history.length ? (
                  <ul className="versions">
                    {[...(live ? [{ at: live.at, title: live.draft.title, now: true }] : []), ...history.map((h) => ({ ...h, now: false }))].map((v) => (
                      <li key={v.at}>
                        <span>
                          {day(v.at)}: {v.title}
                          {v.now ? " (on the website now)" : ""}
                        </span>
                        <button type="button" className="tool" aria-label={`Put the version of ${day(v.at)} back into the draft`} onClick={() => setQuestion({ kind: "restore", at: v.at })}>
                          Put back into the draft
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="type-small">Every published version is kept here, so you can go back to it.</p>
                )}
                <p>
                  {live ? (
                    <button type="button" className="btn btn-secondary btn-compact" onClick={() => setQuestion({ kind: "unpublish" })}>
                      Take off the website
                    </button>
                  ) : (
                    <button type="button" className="btn btn-secondary btn-compact" onClick={() => setQuestion({ kind: "delete" })}>
                      Delete this article
                    </button>
                  )}
                </p>
              </div>
            </details>
          </div>
        )}
        <Guide draft={later} checks={checks} site={site} onJump={jump} />
      </div>

      <div className="editor-bar">
        <p role="status" className="type-small">
          {status}
        </p>
        <div className="editor-bar__buttons">
          <button type="button" className="btn btn-secondary btn-compact" aria-pressed={mode === "preview"} onClick={() => setMode(mode === "edit" ? "preview" : "edit")}>
            {mode === "edit" ? "Preview" : "Edit"}
          </button>
          <button type="button" className="btn btn-secondary btn-compact" onClick={() => void save()}>
            Save draft
          </button>
          {upToDate ? null : (
            <button type="button" className="btn btn-primary btn-compact" onClick={askToPublish}>
              {live ? "Publish changes" : "Publish"}
            </button>
          )}
        </div>
      </div>

      {question?.kind === "publish" ? (
        <Dialog title={live ? "Publish these changes?" : "Publish this article?"} confirm="Publish now" busy={saving} onConfirm={() => void confirm()} onClose={() => setQuestion(null)}>
          <p>
            Everyone can read it at <strong className="break-words">{`${site}${address}`}</strong> straight away.
          </p>
          {moved ? <p>The address changes. The old one, /insights/{live.draft.slug}, will lead to the new one.</p> : null}
          {live ? (
            <label className="choice">
              <input type="checkbox" checked={minor} onChange={(e) => setMinor(e.target.checked)} /> Small correction: don&rsquo;t show today as the updated date
            </label>
          ) : null}
          {listed ? null : <p className="type-small">The Insights list is offered to search engines from three published articles on.</p>}
        </Dialog>
      ) : question?.kind === "unpublish" ? (
        <Dialog title="Take this article off the website?" confirm="Take it off" busy={saving} onConfirm={() => void confirm()} onClose={() => setQuestion(null)}>
          <p>Its address will show &ldquo;page not found&rdquo;, and links to it from other articles and websites stop working. The draft and all versions are kept, and you can publish it again.</p>
        </Dialog>
      ) : question?.kind === "delete" ? (
        <Dialog title="Delete this article?" confirm="Delete it" busy={saving} onConfirm={() => void confirm()} onClose={() => setQuestion(null)}>
          <p>It disappears from the list. You can&rsquo;t undo this here; the site operator can bring the file back from the server.</p>
        </Dialog>
      ) : question?.kind === "restore" ? (
        <Dialog title="Put this version back into the draft?" confirm="Put it back" busy={saving} onConfirm={() => void confirm()} onClose={() => setQuestion(null)}>
          <p>It replaces the text you are editing now{upToDate ? "" : ", including changes you have not published"}. The website doesn&rsquo;t change until you publish.</p>
        </Dialog>
      ) : null}
    </>
  );
}
