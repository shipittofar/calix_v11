import type { DraftBlock } from "@/lib/articles/schema";

/**
 * Turns text copied from Word, Google Docs or a web page into article blocks: headings, paragraphs,
 * lists, tables, links, bold and italic. Everything else (fonts, colours, images) is left behind.
 * The copied HTML is only read in a separate, inert document; it is never put on the page.
 */

const squash = (s: string) => s.replace(/[\s\u00a0]+/g, " ");
const clean = (s: string) => squash(s).trim();
const BLOCKS = "p,h1,h2,h3,h4,h5,h6,ul,ol,table,blockquote,pre,div,section,article,figure,header,footer,main";

const styleOf = (el: Element) => (el.getAttribute("style") ?? "").toLowerCase();
/** Google Docs wraps a whole copy in <b style="font-weight:normal"> and marks bold words with a style. */
function weight(el: Element): boolean {
  const m = /font-weight:\s*(\w+)/.exec(styleOf(el));
  if (m) return m[1] === "bold" || Number(m[1]) >= 600;
  return /^(B|STRONG)$/.test(el.tagName);
}
function slant(el: Element): boolean {
  const m = /font-style:\s*(\w+)/.exec(styleOf(el));
  return m ? m[1] === "italic" : /^(I|EM)$/.test(el.tagName);
}

/** Puts the marks around the words, not around the spaces next to them. */
function mark(text: string, sign: string): string {
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(text)!;
  return m[2] && !/[*[\]]/.test(m[2]) ? `${m[1]}${sign}${m[2]}${sign}${m[3]}` : text;
}

function inline(node: Node, bold = false, italic = false): string {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = squash(node.textContent ?? "").replace(/\*/g, "");
    if (!text.trim()) return text;
    return bold ? mark(text, "**") : italic ? mark(text, "*") : text;
  }
  if (!(node instanceof Element) && node.nodeType !== Node.ELEMENT_NODE) return "";
  const el = node as Element;
  if (/^(STYLE|SCRIPT|META|TITLE|IMG|SVG)$/i.test(el.tagName)) return "";
  if (el.tagName === "BR") return " ";
  const href = el.tagName === "A" ? (el.getAttribute("href") ?? "") : "";
  if (/^(https:\/\/|\/(?!\/))[^\s()]*$/.test(href)) {
    const text = clean(el.textContent ?? "").replace(/[[\]*]/g, "");
    return text ? `[${text}](${href})` : "";
  }
  return [...el.childNodes].map((c) => inline(c, bold || weight(el), italic || slant(el))).join("");
}

const inlineText = (el: Element) => clean(inline(el)).replace(/\*\*\s?\*\*/g, "");

function table(el: Element): DraftBlock[] {
  const rows = [...el.querySelectorAll("tr")].map((tr) => [...tr.querySelectorAll("th,td")].map(inlineText)).filter((r) => r.length);
  const width = Math.min(8, Math.max(0, ...rows.map((r) => r.length)));
  if (rows.length < 2 || width < 2) return rows.flat().filter(Boolean).map((text) => ({ type: "p", text }));
  const fit = (r: string[]) => Array.from({ length: width }, (_, i) => r[i] ?? "");
  const [head, ...body] = rows.map(fit);
  return [{ type: "table", caption: clean(el.querySelector("caption")?.textContent ?? ""), head: head.map((c) => c.replace(/\*/g, "")), rows: body.slice(0, 60) }];
}

function walk(el: Element): DraftBlock[] {
  const tag = el.tagName;
  const heading = /^H([1-6])$/.exec(tag);
  if (heading) {
    const text = clean(el.textContent ?? "");
    return text ? [{ type: Number(heading[1]) <= 2 ? "h2" : "h3", text }] : [];
  }
  if (tag === "UL" || tag === "OL") {
    const items = [...el.querySelectorAll("li")].map((li) => {
      const own = li.cloneNode(true) as Element;
      own.querySelectorAll("ul,ol").forEach((n) => n.remove());
      return inlineText(own);
    });
    const text = items.filter(Boolean).join("\n");
    return text ? [{ type: "list", ordered: tag === "OL", text }] : [];
  }
  if (tag === "TABLE") return table(el);
  if (tag === "BLOCKQUOTE") {
    const text = clean(el.textContent ?? "");
    return text ? [{ type: "quote", text, source: "" }] : [];
  }
  if (el.querySelector(BLOCKS)) {
    const out: DraftBlock[] = [];
    let loose = "";
    const flush = () => {
      if (clean(loose)) out.push({ type: "p", text: clean(loose) });
      loose = "";
    };
    for (const child of el.childNodes) {
      const e = child.nodeType === Node.ELEMENT_NODE ? (child as Element) : null;
      if (e && (e.matches(BLOCKS) || e.querySelector(BLOCKS))) {
        flush();
        out.push(...walk(e));
      } else loose += inline(child, weight(el), slant(el));
    }
    flush();
    return out;
  }
  const text = inlineText(el);
  return text ? [{ type: "p", text }] : [];
}

/** What a paste should insert: blocks, a piece of text for inside the current one, or null for the browser's own paste. */
export function readPaste(data: DataTransfer): { blocks: DraftBlock[] } | { text: string } | null {
  const html = data.getData("text/html");
  if (html) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const blocks = walk(doc.body);
    if (blocks.length > 1 || (blocks[0] && blocks[0].type !== "p")) return { blocks };
    if (blocks[0]?.type === "p") return { text: blocks[0].text };
    return null;
  }
  const paragraphs = data
    .getData("text/plain")
    .split(/\r?\n\s*\r?\n/)
    .map(clean)
    .filter(Boolean);
  return paragraphs.length > 1 ? { blocks: paragraphs.map((text) => ({ type: "p", text })) } : null;
}
