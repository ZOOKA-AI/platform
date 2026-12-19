import "server-only";
import { type DefaultTreeAdapterTypes, parseFragment } from "parse5";
import { createElement, type ReactNode } from "react";
import { htmlToText, inboxLink, isInboxTag, sanitizeHtml } from "./sanitize";

// Attributes from mail must never become arbitrary React props, even after
// entity decoding or browser-style table repair. Only these attributes survive.
function inboxProps(element: DefaultTreeAdapterTypes.Element) {
  const attributes = new Map(
    element.attrs.map(({ name, value }) => [name, value])
  );
  if (element.tagName === "a") {
    const href = inboxLink(attributes.get("href") ?? "");
    return {
      title: attributes.get("title"),
      ...(href
        ? { href, target: "_blank", rel: "noopener noreferrer nofollow" }
        : {}),
    };
  }
  if (element.tagName === "td" || element.tagName === "th") {
    return {
      colSpan: attributes.get("colspan"),
      rowSpan: attributes.get("rowspan"),
    };
  }
  return {};
}

/** Build safe React children on the server. No raw HTML is passed to the client. */
export function renderMailBody(input: string): ReactNode {
  const cleaned = sanitizeHtml(input);
  const fragment = parseFragment(cleaned);
  let remaining = 5000;
  let tooComplex = false;
  function childrenOf(
    parent: DefaultTreeAdapterTypes.ParentNode,
    depth: number
  ): ReactNode[] {
    const result: ReactNode[] = [];
    for (const child of parent.childNodes) {
      if (tooComplex || depth > 64 || remaining === 0) {
        tooComplex = true;
        break;
      }
      remaining -= 1;
      if ("value" in child) {
        result.push(child.value);
      } else if ("tagName" in child && isInboxTag(child.tagName)) {
        const props = { key: remaining, ...inboxProps(child) };
        const children = childrenOf(child, depth + 1);
        result.push(
          createElement(
            child.tagName,
            props,
            children.length ? children : undefined
          )
        );
      }
    }
    return result;
  }
  const body = childrenOf(fragment, 0);
  // Bound recursive rendering and the per-message React payload for complex mail.
  return tooComplex ? htmlToText(cleaned) : body;
}
