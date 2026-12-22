import Image from "next/image";
import Link from "next/link";
import type { ArticleBlock, ArticleImage, RichText } from "@/content/insights";

/** Text with links and emphasis. Internal links use the router; external ones are ordinary links. */
function Rich({ text }: { text: RichText }) {
  if (typeof text === "string") return <>{text}</>;
  return (
    <>
      {text.map((part, i) => {
        if (typeof part === "string") return <span key={i}>{part}</span>;
        if ("strong" in part) return <strong key={i}>{part.text}</strong>;
        if ("em" in part) return <em key={i}>{part.text}</em>;
        return part.href.startsWith("/") ? (
          <Link key={i} href={part.href}>
            {part.text}
          </Link>
        ) : (
          <a key={i} href={part.href} rel="noopener">
            {part.text}
          </a>
        );
      })}
    </>
  );
}

export function ArticleFigure({ image, lead = false, preview = false }: { image: ArticleImage; lead?: boolean; preview?: boolean }) {
  return (
    <figure>
      <Image
        src={image.src}
        width={image.width}
        height={image.height}
        alt={image.alt}
        sizes="(min-width: 1200px) 58vw, 100vw"
        unoptimized={preview}
        // The cover is the largest thing on screen when the page opens: never lazy-load it.
        {...(lead ? { loading: "eager" as const, fetchPriority: "high" as const } : {})}
      />
      {image.caption ? <figcaption>{image.caption}</figcaption> : null}
    </figure>
  );
}

/** The article's blocks (content/insights.ts), styled by .article-body in app/components.css. */
export function ArticleBody({ blocks, preview = false }: { blocks: ArticleBlock[]; preview?: boolean }) {
  return blocks.map((block, i) => {
    switch (block.type) {
      case "h2":
        return <h2 key={i}>{block.text}</h2>;
      case "h3":
        return <h3 key={i}>{block.text}</h3>;
      case "list": {
        const List = block.ordered ? "ol" : "ul";
        return (
          <List key={i}>
            {block.items.map((item, j) => (
              <li key={j}>
                <Rich text={item} />
              </li>
            ))}
          </List>
        );
      }
      case "quote":
        return (
          <figure key={i}>
            <blockquote>{block.text}</blockquote>
            <figcaption>{block.source}</figcaption>
          </figure>
        );
      case "image":
        return <ArticleFigure key={i} image={block} preview={preview} />;
      case "table":
        return (
          // Focusable, so a table wider than a phone can be scrolled with the keyboard.
          <div key={i} className="article-table" role="region" aria-label={block.caption} tabIndex={0}>
            <table>
              <caption>{block.caption}</caption>
              <thead>
                <tr>
                  {block.head.map((cell, c) => (
                    <th key={c} scope="col">
                      {cell}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {block.rows.map((row, r) => (
                  <tr key={r}>
                    {row.map((cell, c) => (
                      <td key={c}>
                        <Rich text={cell} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      default:
        return (
          <p key={i}>
            <Rich text={block.text} />
          </p>
        );
    }
  });
}
