// A small, safe Markdown renderer for blog content.
//
// It intentionally supports a focused subset (headings, bold/italic, links,
// images, lists, quotes, code, rules) and returns React elements instead of an
// HTML string — so text is always escaped by React and article content can never
// inject markup or scripts.
//
// Runs on both the server (article pages) and the client (editor preview), so it
// must stay free of server-only imports.

import type { ReactNode } from "react";

function safeHref(raw: string): string | null {
  const u = raw.trim();
  if (!u) return null;
  return /^(https?:\/\/|mailto:|\/|#)/i.test(u) ? u : null;
}

function safeSrc(raw: string): string | null {
  const u = raw.trim();
  if (!u) return null;
  return /^(https?:\/\/|\/)/i.test(u) ? u : null;
}

const INLINE =
  /(`[^`]+`)|(!\[[^\]]*\]\([^)]+\))|(\[[^\]]*\]\([^)]+\))|(\*\*[^*]+\*\*)|(__[^_]+__)|(\*[^*]+\*)|(_[^_]+_)/;

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let n = 0;
  // A fresh regex per call is essential. The inline renderer recurses (bold
  // inside a link, etc.); a shared global regex would have its lastIndex reset
  // by the nested call and the outer loop would re-match the same token forever
  // (this is what caused the Worker "error 1102" on article pages).
  const re = new RegExp(INLINE.source, "g");
  let match: RegExpExecArray | null;

  while ((match = re.exec(text)) !== null) {
    // Every alternative requires at least one character, but guard anyway so a
    // zero-length match can never spin the loop.
    if (match[0] === "") {
      re.lastIndex++;
      continue;
    }
    if (match.index > last) out.push(text.slice(last, match.index));
    const token = match[0];
    const key = `${keyPrefix}-${n++}`;

    if (token.startsWith("`")) {
      out.push(<code key={key}>{token.slice(1, -1)}</code>);
    } else if (token.startsWith("![")) {
      const m = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(token);
      const src = m ? safeSrc(m[2].split(/\s+/)[0]) : null;
      out.push(
        src ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={key} className="md-img" src={src} alt={m ? m[1] : ""} loading="lazy" />
        ) : (
          <span key={key}>{token}</span>
        ),
      );
    } else if (token.startsWith("[")) {
      const m = /^\[([^\]]*)\]\(([^)]+)\)$/.exec(token);
      const href = m ? safeHref(m[2].split(/\s+/)[0]) : null;
      const external = !!href && /^https?:\/\//i.test(href);
      out.push(
        href ? (
          <a
            key={key}
            href={href}
            {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
          >
            {renderInline(m ? m[1] : "", `${key}-l`)}
          </a>
        ) : (
          <span key={key}>{token}</span>
        ),
      );
    } else if (token.startsWith("**") || token.startsWith("__")) {
      out.push(<strong key={key}>{renderInline(token.slice(2, -2), `${key}-b`)}</strong>);
    } else {
      out.push(<em key={key}>{renderInline(token.slice(1, -1), `${key}-i`)}</em>);
    }

    last = match.index + token.length;
  }

  if (last < text.length) out.push(text.slice(last));
  return out;
}

function Heading({ level, children }: { level: number; children: ReactNode }) {
  switch (level) {
    case 2:
      return <h2>{children}</h2>;
    case 3:
      return <h3>{children}</h3>;
    case 4:
      return <h4>{children}</h4>;
    case 5:
      return <h5>{children}</h5>;
    default:
      return <h6>{children}</h6>;
  }
}

function isBlockStart(line: string): boolean {
  return (
    /^\s*```/.test(line) ||
    /^(#{1,6})\s+/.test(line) ||
    /^\s*>\s?/.test(line) ||
    /^\s*[-*+]\s+/.test(line) ||
    /^\s*\d+\.\s+/.test(line) ||
    /^\s*(---|\*\*\*|___)\s*$/.test(line)
  );
}

export function Markdown({ content }: { content: string }) {
  const lines = content.replace(/\r\n?/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (line.trim() === "") {
      i++;
      continue;
    }

    // Fenced code block
    if (/^\s*```/.test(line)) {
      const lang = line.trim().slice(3).trim();
      i++;
      const buf: string[] = [];
      while (i < lines.length && !/^\s*```/.test(lines[i])) {
        buf.push(lines[i]);
        i++;
      }
      i++; // closing fence
      blocks.push(
        <pre key={key++} className="md-pre">
          <code className={lang ? `language-${lang}` : undefined}>{buf.join("\n")}</code>
        </pre>,
      );
      continue;
    }

    // Horizontal rule
    if (/^\s*(---|\*\*\*|___)\s*$/.test(line)) {
      blocks.push(<hr key={key++} />);
      i++;
      continue;
    }

    // Heading (# maps to h2 — the page title is the h1)
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      const level = Math.min(6, h[1].length + 1);
      blocks.push(
        <Heading key={key++} level={level}>
          {renderInline(h[2], `h${key}`)}
        </Heading>,
      );
      i++;
      continue;
    }

    // Blockquote
    if (/^\s*>\s?/.test(line)) {
      const buf: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        buf.push(lines[i].replace(/^\s*>\s?/, ""));
        i++;
      }
      blocks.push(
        <blockquote key={key++}>
          {buf.map((l, j) => (
            <p key={j}>{renderInline(l, `bq${key}-${j}`)}</p>
          ))}
        </blockquote>,
      );
      continue;
    }

    // Unordered list
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*+]\s+/, ""));
        i++;
      }
      blocks.push(
        <ul key={key++}>
          {items.map((t, j) => (
            <li key={j}>{renderInline(t, `ul${key}-${j}`)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ""));
        i++;
      }
      blocks.push(
        <ol key={key++}>
          {items.map((t, j) => (
            <li key={j}>{renderInline(t, `ol${key}-${j}`)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    // Paragraph
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() !== "" && !isBlockStart(lines[i])) {
      para.push(lines[i].trim());
      i++;
    }
    blocks.push(<p key={key++}>{renderInline(para.join(" "), `p${key}`)}</p>);
  }

  return <div className="markdown">{blocks}</div>;
}