/**
 * The small text format of the article editor: **bold**, *italic* and [link text](address).
 * Anything else, HTML included, is ordinary text. Shared by the browser and the server.
 */
import type { RichPart, RichText } from "@/content/insights";

// An address may contain one level of brackets, as Wikipedia's do.
const TOKEN = /\[([^[\]\n]+)\]\(\s*((?:[^()\s]|\([^()\s]*\))*)\s*\)|\*\*([^*\n]+)\*\*|\*([^*\s](?:[^*\n]*[^*\s])?)\*/g;

/** Turns the editor's text into the article format. Plain text stays a plain string. */
export function parseInline(source: string): RichText {
  const input = source.replace(/\s+/g, " ").trim();
  const parts: RichPart[] = [];
  let at = 0;
  for (const m of input.matchAll(TOKEN)) {
    if (m.index > at) parts.push(input.slice(at, m.index));
    if (m[1] !== undefined) parts.push({ text: m[1].replace(/\*+/g, "").trim(), href: m[2] });
    else if (m[3] !== undefined) parts.push({ text: m[3], strong: true });
    else parts.push({ text: m[4], em: true });
    at = m.index + m[0].length;
  }
  if (!parts.length) return input;
  if (at < input.length) parts.push(input.slice(at));
  return parts;
}

export const partsOf = (t: RichText): RichPart[] => (typeof t === "string" ? (t ? [t] : []) : t);
export const linksIn = (source: string) =>
  partsOf(parseInline(source)).filter((p): p is { text: string; href: string } => typeof p === "object" && "href" in p);
/** The words a reader sees. */
export const plain = (source: string) =>
  partsOf(parseInline(source))
    .map((p) => (typeof p === "string" ? p : p.text))
    .join("");
