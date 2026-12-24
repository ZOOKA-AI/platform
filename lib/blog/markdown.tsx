import Image from "next/image";
import type { ReactNode } from "react";

/**
 * Deliberately small Markdown renderer: the blog stores plain Markdown from the
 * writing workflow, and this covers exactly the constructs it produces
 * (headings, paragraphs, lists, quotes, code fences, bold/italic/code/links and
 * one image line). No raw HTML is ever injected, so untrusted drafts cannot add
 * markup, and images must be https URLs.
 */
function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[[^\]]+\]\([^)\s]+\))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null = pattern.exec(text);
  let index = 0;

  while (match) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    const key = `${keyPrefix}-i${index++}`;

    if (token.startsWith("**")) {
      nodes.push(<strong key={key}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith("`")) {
      nodes.push(
        <code className="bg-muted rounded px-1 py-0.5 text-[0.9em]" key={key}>
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith("[")) {
      const label = token.slice(1, token.indexOf("]"));
      const href = token.slice(token.indexOf("](") + 2, -1);
      const external = href.startsWith("http");
      nodes.push(
        <a
          className="text-primary underline underline-offset-4"
          href={href}
          key={key}
          {...(external
            ? { target: "_blank", rel: "noopener noreferrer nofollow" }
            : {})}
        >
          {label}
        </a>
      );
    } else {
      nodes.push(<em key={key}>{token.slice(1, -1)}</em>);
    }

    lastIndex = match.index + token.length;
    match = pattern.exec(text);
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

const IMAGE_LINE = /^!\[([^\]]*)\]\((https:\/\/[^\s)]+)\)$/;

/**
 * First image line in a post body, as the renderer sees it. Used for og:image so
 * a shared link shows the same cover the article opens with. Only standalone
 * https image lines count; http and inline occurrences are ignored.
 */
export function firstImageUrl(markdown: string): string | null {
  for (const raw of markdown.replace(/\r\n/g, "\n").split("\n")) {
    const match = IMAGE_LINE.exec(raw.trim());
    if (match) {
      return match[2];
    }
  }
  return null;
}

export function renderMarkdown(markdown: string): ReactNode {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let paragraph: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  let quote: string[] = [];
  let code: string[] | null = null;
  let key = 0;

  const flushParagraph = () => {
    if (!paragraph.length) {
      return;
    }
    const text = paragraph.join(" ");
    blocks.push(<p key={`p${key++}`}>{renderInline(text, `p${key}`)}</p>);
    paragraph = [];
  };
  const flushList = () => {
    if (!list) {
      return;
    }
    const occurrences = new Map<string, number>();
    const items = list.items.map((item) => {
      const count = (occurrences.get(item) ?? 0) + 1;
      occurrences.set(item, count);
      const itemKey = `${count}:${item}`;
      return <li key={itemKey}>{renderInline(item, itemKey)}</li>;
    });
    blocks.push(
      list.ordered ? (
        <ol className="list-decimal space-y-2 ps-6" key={`ol${key++}`}>
          {items}
        </ol>
      ) : (
        <ul className="list-disc space-y-2 ps-6" key={`ul${key++}`}>
          {items}
        </ul>
      )
    );
    list = null;
  };
  const flushQuote = () => {
    if (!quote.length) {
      return;
    }
    blocks.push(
      <blockquote
        className="border-primary/40 text-muted-foreground border-s-4 ps-4"
        key={`q${key++}`}
      >
        {renderInline(quote.join(" "), `q${key}`)}
      </blockquote>
    );
    quote = [];
  };
  const flushAll = () => {
    flushParagraph();
    flushList();
    flushQuote();
  };

  for (const raw of lines) {
    const line = raw.trimEnd();

    if (line.startsWith("```")) {
      if (code) {
        blocks.push(
          <pre
            className="bg-muted overflow-x-auto rounded-xl p-4 text-xs"
            dir="ltr"
            key={`c${key++}`}
          >
            <code>{code.join("\n")}</code>
          </pre>
        );
        code = null;
      } else {
        flushAll();
        code = [];
      }
      continue;
    }
    if (code) {
      code.push(raw);
      continue;
    }

    if (!line.trim()) {
      flushAll();
      continue;
    }

    const image = /^!\[([^\]]*)\]\((https:\/\/[^\s)]+)\)$/.exec(line);
    if (image) {
      flushAll();
      blocks.push(
        // Reserve the site's cover ratio until the remote image supplies its own.
        <Image
          alt={image[1]}
          className="border-border my-6 h-auto w-full rounded-xl border object-cover"
          decoding="async"
          height={630}
          key={`img${key++}`}
          loading="lazy"
          src={image[2]}
          unoptimized
          width={1200}
        />
      );
      continue;
    }

    const heading = /^(#{2,4})\s+(.*)$/.exec(line);
    if (heading) {
      flushAll();
      const level = heading[1].length;
      const text = heading[2];
      const className =
        level === 2
          ? "mt-8 text-2xl font-semibold"
          : level === 3
            ? "mt-6 text-xl font-semibold"
            : "mt-5 text-lg font-semibold";
      const Tag = `h${level}` as unknown as "h2";
      blocks.push(
        <Tag className={className} key={`h${key++}`}>
          {renderInline(text, `h${key}`)}
        </Tag>
      );
      continue;
    }

    const bullet = /^[-*]\s+(.*)$/.exec(line);
    if (bullet) {
      flushParagraph();
      flushQuote();
      if (!list || list.ordered) {
        flushList();
        list = { ordered: false, items: [] };
      }
      list.items.push(bullet[1]);
      continue;
    }

    const numbered = /^\d+[.)]\s+(.*)$/.exec(line);
    if (numbered) {
      flushParagraph();
      flushQuote();
      if (!list || !list.ordered) {
        flushList();
        list = { ordered: true, items: [] };
      }
      list.items.push(numbered[1]);
      continue;
    }

    const quoted = /^>\s?(.*)$/.exec(line);
    if (quoted) {
      flushParagraph();
      flushList();
      quote.push(quoted[1]);
      continue;
    }

    flushList();
    flushQuote();
    paragraph.push(line.trim());
  }

  if (code) {
    blocks.push(
      <pre
        className="bg-muted overflow-x-auto rounded-xl p-4 text-xs"
        dir="ltr"
        key={`c${key++}`}
      >
        <code>{code.join("\n")}</code>
      </pre>
    );
  }
  flushAll();

  return <>{blocks}</>;
}
