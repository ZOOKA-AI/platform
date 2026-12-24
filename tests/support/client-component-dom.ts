import { act, type ReactNode } from "react";
import { vi } from "vitest";

// A deliberately small host boundary for React DOM in Node. React itself owns
// reconciliation, refs, state, subscriptions and effect cleanup in these tests.
// This is not a browser/HTML parser; browser-only editor layout is tested elsewhere.
interface ClientEvent {
  type: string;
  target: ClientNode;
  currentTarget: ClientNode;
  bubbles: boolean;
  defaultPrevented: boolean;
  stopped: boolean;
  preventDefault: () => void;
  stopPropagation: () => void;
}

interface Listener {
  capture: boolean;
  callback: (event: ClientEvent) => void;
}

export function requireFixture<T>(value: T | undefined | null): T {
  if (value === undefined || value === null) {
    throw new Error("Missing component fixture value");
  }
  return value;
}

export class ClientNode {
  readonly nodeType: number;
  readonly nodeName: string;
  readonly ownerDocument: ClientDocument;
  readonly namespaceURI = "http://www.w3.org/1999/xhtml";
  readonly attributes = new Map<string, string>();
  readonly style = { setProperty: vi.fn(), removeProperty: vi.fn() };
  readonly childNodes: ClientNode[] = [];
  readonly listeners = new Map<string, Listener[]>();
  parentNode: ClientNode | null = null;
  nodeValue: string | null = null;
  defaultValue = "";
  checked = false;
  type = "text";
  private inputValue = "";

  constructor(
    nodeType: number,
    nodeName: string,
    ownerDocument: ClientDocument
  ) {
    this.nodeType = nodeType;
    this.nodeName = nodeName;
    this.ownerDocument = ownerDocument;
  }

  get tagName() {
    return this.nodeName;
  }

  get value() {
    return this.inputValue;
  }

  set value(value: string) {
    this.inputValue = String(value);
  }

  get firstChild() {
    return this.childNodes[0] ?? null;
  }

  get lastChild() {
    return this.childNodes.at(-1) ?? null;
  }

  get textContent(): string {
    return this.nodeType === 3
      ? (this.nodeValue ?? "")
      : this.childNodes.map((node) => node.textContent).join("");
  }

  set textContent(value: string) {
    if (this.nodeType === 3) {
      this.nodeValue = value;
      return;
    }
    for (const node of this.childNodes) {
      node.parentNode = null;
    }
    this.childNodes.length = 0;
    if (value) {
      this.appendChild(this.ownerDocument.createTextNode(value));
    }
  }

  appendChild(node: ClientNode) {
    node.parentNode?.removeChild(node);
    node.parentNode = this;
    this.childNodes.push(node);
    return node;
  }

  insertBefore(node: ClientNode, before: ClientNode) {
    node.parentNode?.removeChild(node);
    const index = this.childNodes.indexOf(before);
    if (index < 0) {
      throw new Error("Missing insertion target");
    }
    node.parentNode = this;
    this.childNodes.splice(index, 0, node);
    return node;
  }

  removeChild(node: ClientNode) {
    const index = this.childNodes.indexOf(node);
    if (index < 0) {
      throw new Error("Missing removal target");
    }
    this.childNodes.splice(index, 1);
    node.parentNode = null;
    return node;
  }

  setAttribute(name: string, value: string) {
    this.attributes.set(name, String(value));
    if (name === "type") {
      this.type = String(value);
    }
  }

  getAttribute(name: string) {
    return this.attributes.get(name) ?? null;
  }

  removeAttribute(name: string) {
    this.attributes.delete(name);
  }

  addEventListener(
    type: string,
    callback: Listener["callback"],
    options?: boolean | { capture?: boolean }
  ) {
    const capture = typeof options === "boolean" ? options : !!options?.capture;
    const listeners = this.listeners.get(type) ?? [];
    listeners.push({ callback, capture });
    this.listeners.set(type, listeners);
  }

  removeEventListener(type: string, callback: Listener["callback"]) {
    this.listeners.set(
      type,
      (this.listeners.get(type) ?? []).filter(
        (entry) => entry.callback !== callback
      )
    );
  }

  dispatch(type: string, value?: string) {
    // User input updates the native value without React's controlled-input setter.
    if (value !== undefined) {
      this.inputValue = value;
    }
    const path: ClientNode[] = [];
    for (let node: ClientNode | null = this; node; node = node.parentNode) {
      path.push(node);
    }
    const event: ClientEvent = {
      type,
      target: this,
      currentTarget: this,
      bubbles: true,
      defaultPrevented: false,
      stopped: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      stopPropagation() {
        this.stopped = true;
      },
    };
    for (const capture of [true, false]) {
      for (const node of capture ? [...path].reverse() : path) {
        event.currentTarget = node;
        for (const listener of node.listeners.get(type) ?? []) {
          if (listener.capture === capture && !event.stopped) {
            listener.callback(event);
          }
        }
      }
    }
  }

  find(predicate: (node: ClientNode) => boolean): ClientNode | undefined {
    if (predicate(this)) {
      return this;
    }
    for (const node of this.childNodes) {
      const found = node.find(predicate);
      if (found) {
        return found;
      }
    }
  }
}

class ClientDocument extends ClientNode {
  readonly oninput = null;
  readonly documentElement = this.createElement("html");
  readonly body = this.createElement("body");
  readonly activeElement = null;
  readonly defaultView = {
    document: this,
    navigator: { userAgent: "node" },
    HTMLIFrameElement: class {},
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };

  constructor() {
    super(9, "#document", undefined as unknown as ClientDocument);
    this.appendChild(this.documentElement);
    this.documentElement.appendChild(this.body);
  }

  createElement(tagName: string) {
    return new ClientNode(1, tagName.toUpperCase(), this);
  }

  createTextNode(text: string) {
    const node = new ClientNode(3, "#text", this);
    node.nodeValue = text;
    return node;
  }
}

export async function createClientComponentRoot() {
  const document = new ClientDocument();
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", document.defaultView);
  // React DOM reads navigator during import; Node 20 has no host navigator.
  vi.stubGlobal("navigator", document.defaultView.navigator);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const { createRoot } = await import("react-dom/client");
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container as unknown as HTMLElement);
  return {
    container,
    async render(element: ReactNode) {
      await act(async () => root.render(element));
    },
    async unmount() {
      await act(async () => root.unmount());
    },
  };
}
