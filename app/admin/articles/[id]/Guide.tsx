"use client";

import Image from "next/image";
import { useMemo } from "react";
import { LIMITS, articleStats, searchDescription, searchTitle, type Check } from "@/lib/articles/guide";
import type { Draft } from "@/lib/articles/schema";
import { TITLE_SUFFIX } from "@/lib/title-suffix";

/** Shortens text the way a search result does: at a word, with an ellipsis. */
function cut(text: string, max: number) {
  if (text.length <= max) return text;
  const part = text.slice(0, max);
  return `${part.slice(0, Math.max(part.lastIndexOf(" "), max - 20)).trimEnd()}…`;
}

function List({ title, checks, onJump }: { title: string; checks: Check[]; onJump: (target: NonNullable<Check["target"]>) => void }) {
  if (!checks.length) return null;
  return (
    <div>
      <h3 className="guide__title">
        {title} ({checks.length})
      </h3>
      <ul className="guide__list">
        {checks.map((c) => (
          <li key={c.id} data-level={c.level}>
            {c.text}{" "}
            {c.target && c.level !== "good" ? (
              <button type="button" className="tool" aria-label={`Go to it: ${c.text}`} onClick={() => onJump(c.target!)}>
                Go to it
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Guide({ draft, checks, site, onJump }: { draft: Draft; checks: Check[]; site: string; onJump: (target: NonNullable<Check["target"]>) => void }) {
  const by = (level: Check["level"]) => checks.filter((c) => c.level === level);
  const must = by("must");
  const should = by("should");
  const stats = useMemo(() => articleStats(draft), [draft]);
  const title = searchTitle(draft);
  const description = searchDescription(draft);
  const host = site.replace(/^https?:\/\//, "");
  return (
    <aside className="guide" aria-labelledby="guide-title">
      <h2 id="guide-title" className="text-[26px]">
        Guide
      </h2>
      <p role="status" className="font-medium">
        {must.length ? `${must.length} to fix before publishing` : "Ready to publish"}
        {should.length ? `, ${should.length} suggestion${should.length > 1 ? "s" : ""}` : ""}
      </p>

      <List title="Fix before publishing" checks={must} onJump={onJump} />
      <List title="Suggestions" checks={should} onJump={onJump} />
      <List title="Done" checks={by("good")} onJump={onJump} />

      <div>
        <h3 className="guide__title">In search results</h3>
        <div className="serp">
          <p className="serp__url">
            {host} › insights › {draft.slug || "…"}
          </p>
          <p className="serp__title">{title ? cut(`${title}${TITLE_SUFFIX}`, LIMITS.title.max) : "The title appears here"}</p>
          <p className="serp__text">{description ? cut(description, LIMITS.description.max) : "The description appears here"}</p>
        </div>
        <p className="field__help">An approximation. Search engines choose the final title and text themselves.</p>
      </div>

      <div>
        <h3 className="guide__title">When someone shares the link</h3>
        <div className="serp">
          {draft.cover ? <Image src={draft.cover.src} width={draft.cover.width} height={draft.cover.height} alt="" unoptimized className="serp__img" /> : <p className="serp__noimg">CALIX logo (no cover image)</p>}
          <p className="serp__title">{title || "The title appears here"}</p>
        </div>
      </div>

      <p className="type-small text-secondary">
        {stats.words} words, about {stats.minutes} minute{stats.minutes > 1 ? "s" : ""} to read.
      </p>

      <div>
        <h3 className="guide__title">Only you can check</h3>
        <ul className="guide__list">
          <li>Every fact, figure and quote is true, and you can show where it comes from.</li>
          <li>The author wrote or approved the text.</li>
          <li>You may use every image, and nobody in it objects.</li>
        </ul>
      </div>
      <p className="field__help">The guide makes a page clearer for readers and search engines. It can&rsquo;t promise a position in search results.</p>
    </aside>
  );
}
