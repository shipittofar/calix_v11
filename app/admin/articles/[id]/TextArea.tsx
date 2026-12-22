"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent, type TextareaHTMLAttributes } from "react";
import type { GuidePage } from "@/lib/articles/guide";

function fit(el: HTMLTextAreaElement) {
  el.style.height = "auto";
  el.style.height = `${el.scrollHeight + 2}px`;
}

/** A text field that grows with its text. */
export function GrowingText({
  value,
  onText,
  fieldRef,
  className = "",
  ...rest
}: { value: string; onText: (value: string) => void; fieldRef?: React.RefObject<HTMLTextAreaElement | null> } & Omit<
  TextareaHTMLAttributes<HTMLTextAreaElement>,
  "value" | "onChange"
>) {
  const own = useRef<HTMLTextAreaElement>(null);
  const ref = fieldRef ?? own;
  useLayoutEffect(() => {
    if (ref.current) fit(ref.current);
  }, [ref, value]);
  // A narrower field needs more lines: turned phones, resized windows.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      fit(el);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return <textarea ref={ref} rows={1} className={`input input--grow ${className}`} value={value} onChange={(e) => onText(e.target.value)} {...rest} />;
}

/** Replaces the selection the way typing does, so the browser's undo keeps working. */
export function insertText(el: HTMLTextAreaElement, text: string) {
  el.focus();
  if (document.execCommand("insertText", false, text)) return;
  el.setRangeText(text, el.selectionStart, el.selectionEnd, "end");
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function wrap(el: HTMLTextAreaElement, sign: string, sample: string) {
  let { selectionStart: from, selectionEnd: to } = el;
  while (to > from && /\s/.test(el.value[to - 1])) to--;
  while (from < to && /\s/.test(el.value[from])) from++;
  const chosen = el.value.slice(from, to);
  const n = sign.length;
  if (chosen && el.value.slice(from - n, from) === sign && el.value.slice(to, to + n) === sign) {
    el.setSelectionRange(from - n, to + n); // already marked: take the marks away
    insertText(el, chosen);
    el.setSelectionRange(from - n, to - n);
    return;
  }
  const text = chosen || sample;
  el.setSelectionRange(from, to);
  insertText(el, `${sign}${text}${sign}`);
  el.setSelectionRange(from + n, from + n + text.length);
}

/** Text with bold, italic and link buttons (Ctrl or Cmd with B, I and K). */
export function RichTextField({
  id,
  label,
  value,
  onText,
  pages,
  onKeyDown,
  onPaste,
  maxLength,
}: {
  id: string;
  label: string;
  value: string;
  onText: (value: string) => void;
  pages: GuidePage[];
  onKeyDown?: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
  onPaste?: (e: ClipboardEvent<HTMLTextAreaElement>) => void;
  maxLength: number;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const [link, setLink] = useState<null | { from: number; to: number; text: string; page: string; address: string; error: string }>(null);

  function openLink() {
    const el = field.current;
    if (!el) return;
    const { selectionStart: from, selectionEnd: to } = el;
    setLink({ from, to, text: el.value.slice(from, to).replace(/[[\]\n*]/g, "").trim(), page: "", address: "", error: "" });
  }
  function format(name: "Bold" | "Italic" | "Link") {
    const el = field.current;
    if (!el) return;
    if (name === "Link") openLink();
    else if (name === "Bold") wrap(el, "**", "bold words");
    else wrap(el, "*", "italic words");
  }
  function addLink() {
    const el = field.current;
    if (!el || !link) return;
    const href = link.page || link.address.trim();
    const text = link.text.trim() || pages.find((p) => p.path === link.page)?.title || "";
    if (!text) return setLink({ ...link, error: "Write the words that carry the link." });
    if (!/^(https:\/\/[^\s]+|\/(?!\/)\S*)$/.test(href)) return setLink({ ...link, error: "Choose a page, or write an address that starts with https://" });
    el.focus();
    el.setSelectionRange(link.from, link.to);
    insertText(el, `[${text}](${href.replace(/\(/g, "%28").replace(/\)/g, "%29")})`);
    setLink(null);
  }

  return (
    <div className="rich">
      <div className="rich__bar" role="group" aria-label={`Formatting: ${label}`}>
        {(["Bold", "Italic", "Link"] as const).map((name) => (
          // Keeps the selection in the text while the button is pressed.
          <button key={name} type="button" className="tool" onMouseDown={(e) => e.preventDefault()} onClick={() => format(name)}>
            {name}
          </button>
        ))}
      </div>
      <GrowingText
        id={id}
        fieldRef={field}
        data-main
        aria-label={label}
        value={value}
        onText={onText}
        maxLength={maxLength}
        onPaste={onPaste}
        onKeyDown={(e) => {
          const command = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey ? e.key.toLowerCase() : "";
          if (command === "b" || command === "i" || command === "k") {
            e.preventDefault();
            return format(command === "k" ? "Link" : command === "b" ? "Bold" : "Italic");
          }
          onKeyDown?.(e);
        }}
      />
      {link ? (
        <div
          className="link-panel"
          role="group"
          aria-label="Add a link"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setLink(null);
              field.current?.focus();
            }
            if (e.key === "Enter" && e.target instanceof HTMLInputElement) {
              e.preventDefault();
              addLink();
            }
          }}
        >
          <div className="field">
            <label htmlFor={`${id}-link-text`}>Words that carry the link</label>
            <input id={`${id}-link-text`} className="input" autoFocus value={link.text} onChange={(e) => setLink({ ...link, text: e.target.value.replace(/[[\]]/g, "") })} />
          </div>
          <div className="field">
            <label htmlFor={`${id}-link-page`}>A page on this website</label>
            <select id={`${id}-link-page`} className="input" value={link.page} onChange={(e) => setLink({ ...link, page: e.target.value, address: "" })}>
              <option value="">Choose a page</option>
              {pages.map((p) => (
                <option key={p.path} value={p.path}>
                  {p.title}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor={`${id}-link-address`}>Or another address (https://…)</label>
            <input id={`${id}-link-address`} type="url" className="input" value={link.address} onChange={(e) => setLink({ ...link, address: e.target.value, page: "" })} />
          </div>
          {link.error ? (
            <p className="field__error" role="alert">
              {link.error}
            </p>
          ) : null}
          <p className="flex flex-wrap gap-3">
            <button type="button" className="btn btn-secondary btn-compact" onClick={addLink}>
              Add link
            </button>
            <button type="button" className="tool" onClick={() => setLink(null)}>
              Cancel
            </button>
          </p>
        </div>
      ) : null}
    </div>
  );
}
