"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import type { DraftImage } from "@/lib/articles/schema";
import { ACCEPT, uploadImage } from "./upload";

/** An image with its description and caption, for the cover and for image blocks. */
export function ImageField({
  id,
  label,
  help,
  image,
  onChange,
}: {
  id: string;
  label: string;
  help?: string;
  image: DraftImage | null;
  onChange: (image: DraftImage | null) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // The description may be written while the image is still on its way.
  const latest = useRef(image);
  useEffect(() => {
    latest.current = image;
  }, [image]);

  async function choose(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    setBusy(true);
    setError("");
    const r = await uploadImage(file);
    setBusy(false);
    if ("error" in r) setError(r.error);
    else onChange({ ...r.image, alt: latest.current?.alt ?? "", caption: latest.current?.caption ?? "" });
  }

  return (
    <div className="image-field grid gap-4">
      {image ? (
        // Loaded directly: the optimizer can't open an image that is not published yet.
        <Image src={image.src} width={image.width} height={image.height} alt={image.alt} unoptimized className="image-field__img" />
      ) : null}
      <div className="field">
        <label htmlFor={id}>{image ? `Replace ${label.toLowerCase()}` : label}</label>
        {help ? (
          <span id={`${id}-help`} className="field__help">
            {help}
          </span>
        ) : null}
        <input
          id={id}
          type="file"
          accept={ACCEPT}
          className="input image-field__file"
          disabled={busy}
          aria-describedby={[help ? `${id}-help` : "", `${id}-state`].filter(Boolean).join(" ")}
          onChange={(e) => void choose(e.currentTarget)}
        />
        <span id={`${id}-state`} role="status" className={error ? "field__error" : "field__help"}>
          {busy ? "Adding the image…" : error}
        </span>
      </div>
      {image ? (
        <>
          <div className="field">
            <label htmlFor={`${id}-alt`}>Image description</label>
            <span id={`${id}-alt-help`} className="field__help">
              One sentence on what the image shows, for people who can&rsquo;t see it.
            </span>
            <input
              id={`${id}-alt`}
              className="input"
              data-main
              value={image.alt}
              maxLength={300}
              aria-describedby={`${id}-alt-help`}
              onChange={(e) => onChange({ ...image, alt: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor={`${id}-caption`}>Caption (optional)</label>
            <input id={`${id}-caption`} className="input" value={image.caption} maxLength={300} onChange={(e) => onChange({ ...image, caption: e.target.value })} />
          </div>
          <p>
            <button type="button" className="btn btn-secondary btn-compact" onClick={() => onChange(null)}>
              Remove image
            </button>
          </p>
        </>
      ) : null}
    </div>
  );
}
