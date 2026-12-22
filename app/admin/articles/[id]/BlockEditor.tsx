"use client";

import type { ClipboardEvent, KeyboardEvent } from "react";
import type { GuidePage } from "@/lib/articles/guide";
import { plain } from "@/lib/articles/inline";
import { isEmptyBlock } from "@/lib/articles/convert";
import type { DraftBlock } from "@/lib/articles/schema";
import { ImageField } from "./ImageField";
import { GrowingText, RichTextField, insertText } from "./TextArea";
import { readPaste } from "./paste";

export type Kind = "p" | "h2" | "h3" | "list" | "ol" | "quote" | "image" | "table";
export const KINDS: Record<Kind, string> = {
  p: "Paragraph",
  h2: "Main heading",
  h3: "Small heading",
  list: "Bulleted list",
  ol: "Numbered list",
  quote: "Quote",
  image: "Image",
  table: "Table",
};
export const kindOf = (b: DraftBlock): Kind => (b.type === "list" && b.ordered ? "ol" : b.type);

export function blockOf(kind: Kind, text = ""): DraftBlock {
  switch (kind) {
    case "h2":
    case "h3":
      return { type: kind, text: plain(text) };
    case "list":
    case "ol":
      return { type: "list", ordered: kind === "ol", text };
    case "quote":
      return { type: "quote", text: plain(text), source: "" };
    case "image":
      return { type: "image", image: null };
    case "table":
      return { type: "table", caption: "", head: ["", ""], rows: [["", ""], ["", ""]] };
    default:
      return { type: "p", text: text.replace(/\n+/g, " ") };
  }
}

export type BlockActions = {
  change: (block: DraftBlock) => void;
  /** Replaces the block with these; the caret goes to the end of block `focus`, or to its start. */
  replace: (blocks: DraftBlock[], focus?: { index: number; start?: boolean }) => void;
  /** Joins this paragraph to the one above it, or removes it when it is empty. */
  joinPrevious: () => void;
  addBelow: () => void;
  remove: () => void;
  move: (by: -1 | 1) => void;
};

function Table({ id, block, change }: { id: string; block: Extract<DraftBlock, { type: "table" }>; change: BlockActions["change"] }) {
  const columns = block.head.length;
  const setRow = (r: number, row: string[]) => change({ ...block, rows: block.rows.map((x, i) => (i === r ? row : x)) });
  const put = (row: string[], c: number, v: string) => row.map((x, i) => (i === c ? v : x));
  return (
    <div className="grid gap-4">
      <div className="field">
        <label htmlFor={`${id}-caption`}>Caption: what the table shows</label>
        <input id={`${id}-caption`} data-main className="input" maxLength={200} value={block.caption} onChange={(e) => change({ ...block, caption: e.target.value })} />
      </div>
      <div className="admin-scroll">
        <table className="table-edit">
          <thead>
            <tr>
              {block.head.map((cell, c) => (
                <th key={c} scope="col">
                  <input className="input" aria-label={`Heading of column ${c + 1}`} placeholder="Heading" maxLength={600} value={cell} onChange={(e) => change({ ...block, head: put(block.head, c, e.target.value) })} />
                </th>
              ))}
              <td />
            </tr>
          </thead>
          <tbody>
            {block.rows.map((row, r) => (
              <tr key={r}>
                {row.map((cell, c) => (
                  <td key={c}>
                    <input className="input" aria-label={`Row ${r + 1}, column ${c + 1}`} maxLength={600} value={cell} onChange={(e) => setRow(r, put(row, c, e.target.value))} />
                  </td>
                ))}
                <td>
                  <button type="button" className="tool" disabled={block.rows.length === 1} aria-label={`Remove row ${r + 1}`} onClick={() => change({ ...block, rows: block.rows.filter((_, i) => i !== r) })}>
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="flex flex-wrap gap-x-5">
        <button type="button" className="tool" disabled={block.rows.length >= 60} onClick={() => change({ ...block, rows: [...block.rows, block.head.map(() => "")] })}>
          Add row
        </button>
        <button type="button" className="tool" disabled={columns >= 8} onClick={() => change({ ...block, head: [...block.head, ""], rows: block.rows.map((r) => [...r, ""]) })}>
          Add column
        </button>
        <button type="button" className="tool" disabled={columns === 1} onClick={() => change({ ...block, head: block.head.slice(0, -1), rows: block.rows.map((r) => r.slice(0, -1)) })}>
          Remove last column
        </button>
      </p>
    </div>
  );
}

export function BlockEditor({ id, index, count, block, pages, actions }: { id: string; index: number; count: number; block: DraftBlock; pages: GuidePage[]; actions: BlockActions }) {
  const kind = kindOf(block);
  const name = `${KINDS[kind]}, block ${index + 1} of ${count}`;
  const textual = "text" in block;
  // Text can become any other kind of text; an empty block can also become an image or a table.
  const choices = (Object.keys(KINDS) as Kind[]).filter((k) => k === kind || (isEmptyBlock(block) ? true : textual && k !== "image" && k !== "table"));

  /** Enter starts a new paragraph, as in any text editor. Shift+Enter is left to the browser. */
  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.nativeEvent.isComposing || !("text" in block)) return;
    const { selectionStart: from, selectionEnd: to, value } = e.currentTarget;
    if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      actions.replace([{ ...block, text: value.slice(0, from).trimEnd() }, { type: "p", text: value.slice(to).trimStart() }], { index: 1, start: true });
    } else if (e.key === "Backspace" && from === 0 && to === 0 && index > 0 && (block.type === "p" || !value)) {
      e.preventDefault();
      actions.joinPrevious();
    }
  }

  function onPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    if (!("text" in block)) return;
    const pasted = readPaste(e.clipboardData);
    if (!pasted) return;
    e.preventDefault();
    const el = e.currentTarget;
    if ("text" in pasted) return insertText(el, pasted.text);
    const before = el.value.slice(0, el.selectionStart).trim();
    const after = el.value.slice(el.selectionEnd).trim();
    actions.replace([...(before ? [{ ...block, text: before }] : []), ...pasted.blocks, ...(after ? [{ type: "p" as const, text: after }] : [])]);
  }

  return (
    <li className="block-edit" id={id}>
      <div className="block-edit__bar">
        {choices.length > 1 ? (
          <select className="block-edit__kind" aria-label={`Type of block ${index + 1}`} value={kind} onChange={(e) => actions.change(blockOf(e.target.value as Kind, textual ? block.text : ""))}>
            {choices.map((k) => (
              <option key={k} value={k}>
                {KINDS[k]}
              </option>
            ))}
          </select>
        ) : (
          <span className="block-edit__kind">{KINDS[kind]}</span>
        )}
        <span className="block-edit__tools">
          <button type="button" className="tool" aria-label={`Move up: ${name}`} disabled={index === 0} onClick={() => actions.move(-1)}>
            Up
          </button>
          <button type="button" className="tool" aria-label={`Move down: ${name}`} disabled={index === count - 1} onClick={() => actions.move(1)}>
            Down
          </button>
          <button type="button" className="tool" aria-label={`Add below: ${name}`} onClick={actions.addBelow}>
            Add below
          </button>
          <button type="button" className="tool" aria-label={`Delete: ${name}`} onClick={actions.remove}>
            Delete
          </button>
        </span>
      </div>
      {block.type === "p" ? (
        <RichTextField id={`${id}-text`} label={name} value={block.text} pages={pages} maxLength={6000} onText={(text) => actions.change({ ...block, text })} onKeyDown={onKeyDown} onPaste={onPaste} />
      ) : block.type === "h2" || block.type === "h3" ? (
        <GrowingText
          id={`${id}-text`}
          data-main
          aria-label={name}
          className={block.type === "h2" ? "input--h2" : "input--h3"}
          value={block.text}
          maxLength={200}
          onText={(text) => actions.change({ ...block, text: text.replace(/\n/g, " ") })}
          onKeyDown={onKeyDown}
        />
      ) : block.type === "list" ? (
        <>
          <p className="field__help">One item per line.</p>
          <RichTextField id={`${id}-text`} label={name} value={block.text} pages={pages} maxLength={8000} onText={(text) => actions.change({ ...block, text })} />
        </>
      ) : block.type === "quote" ? (
        <div className="grid gap-4">
          <GrowingText id={`${id}-text`} data-main aria-label={name} value={block.text} maxLength={1500} onText={(text) => actions.change({ ...block, text })} />
          <div className="field">
            <label htmlFor={`${id}-source`}>Who said it, and where</label>
            <input id={`${id}-source`} className="input" maxLength={200} value={block.source} onChange={(e) => actions.change({ ...block, source: e.target.value })} />
          </div>
        </div>
      ) : block.type === "image" ? (
        <ImageField id={`${id}-image`} label="Choose an image" image={block.image} onChange={(image) => actions.change({ ...block, image })} />
      ) : (
        <Table id={id} block={block} change={actions.change} />
      )}
    </li>
  );
}
