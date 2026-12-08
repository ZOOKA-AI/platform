import { defaultMarkdownSerializer } from "prosemirror-markdown";
import type { EditorState, Transaction } from "prosemirror-state";
import { act, type ComponentProps, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Editor } from "@/components/text-editor";
import { documentSchema } from "@/lib/editor/config";
import { createClientComponentRoot } from "../support/client-component-dom";

interface EditorBoundary {
  state: EditorState;
  transactions: Transaction[];
  editable: () => boolean;
  dispatch: (transaction: Transaction) => void;
  destroy: ReturnType<typeof vi.fn>;
}

const mocks = vi.hoisted(() => ({
  views: [] as EditorBoundary[],
  project: vi.fn(() => []),
  decorations: vi.fn(),
}));

// Use real React mounting/effects and real ProseMirror state/transactions. Only
// the DOM parser, layout view and suggestion widgets are outside this fixture.
vi.mock("prosemirror-view", async (importOriginal) => {
  const actual = await importOriginal<typeof import("prosemirror-view")>();
  return {
    ...actual,
    EditorView: class implements EditorBoundary {
      state: EditorState;
      readonly transactions: Transaction[] = [];
      readonly destroy = vi.fn();
      editable = () => true;
      private dispatchTransaction?: (transaction: Transaction) => void;

      constructor(_container: unknown, { state }: { state: EditorState }) {
        this.state = state;
        mocks.views.push(this);
      }

      setProps(props: {
        dispatchTransaction?: (transaction: Transaction) => void;
        editable?: () => boolean;
      }) {
        this.dispatchTransaction = props.dispatchTransaction;
        if (props.editable) {
          this.editable = props.editable;
        }
      }

      updateState(state: EditorState) {
        this.state = state;
      }

      dispatch(transaction: Transaction) {
        this.transactions.push(transaction);
        this.dispatchTransaction?.(transaction);
      }
    },
  };
});
vi.mock("@/lib/editor/functions", () => ({
  buildDocumentFromContent: (content: string) =>
    documentSchema.nodes.doc.create(null, [
      documentSchema.nodes.paragraph.create(
        null,
        content ? documentSchema.text(content) : undefined
      ),
    ]),
  buildContentFromDocument: (document: import("prosemirror-model").Node) =>
    defaultMarkdownSerializer.serialize(document),
  createDecorations: mocks.decorations,
}));
vi.mock("@/lib/editor/suggestions", async () => {
  const { Plugin, PluginKey } = await import("prosemirror-state");
  const key = new PluginKey("fixture-suggestions");
  return {
    projectWithPositions: mocks.project,
    suggestionsPlugin: new Plugin({ key }),
    suggestionsPluginKey: key,
  };
});

let root: Awaited<ReturnType<typeof createClientComponentRoot>>;
let props: ComponentProps<typeof Editor>;

beforeEach(async () => {
  vi.clearAllMocks();
  mocks.views.length = 0;
  root = await createClientComponentRoot();
  props = {
    content: "محتوى محفوظ سابق",
    onSaveContent: vi.fn(),
    status: "idle",
    isCurrentVersion: true,
    currentVersionIndex: 0,
    suggestions: [],
  };
  await root.render(createElement(Editor, props));
});

afterEach(async () => {
  await root?.unmount();
  vi.unstubAllGlobals();
});

describe("persistent Editor component content lifecycle", () => {
  it("updates editability when only streaming status changes", async () => {
    const view = mocks.views[0];
    expect(view.editable()).toBe(true);

    await root.render(createElement(Editor, { ...props, status: "streaming" }));
    expect(view.editable()).toBe(false);
    await root.render(createElement(Editor, props));
    expect(view.editable()).toBe(true);

    expect(mocks.views).toEqual([view]);
    expect(view.destroy).not.toHaveBeenCalled();
    expect(props.onSaveContent).not.toHaveBeenCalled();
  });

  it.each(["idle", "streaming"] as const)(
    "syncs nonempty → empty → nonempty on the same view (%s)",
    async (status) => {
      const view = mocks.views[0];
      expect(view.state.doc.textContent).toBe("محتوى محفوظ سابق");
      mocks.project.mockClear();
      await root.render(
        createElement(Editor, { ...props, content: "", status })
      );

      expect(mocks.views).toEqual([view]);
      expect(view.destroy).not.toHaveBeenCalled();
      expect(view.state.doc.textContent).toBe("");
      expect(mocks.project).toHaveBeenCalledWith(view.state.doc, []);
      const clearing = view.transactions
        .filter((transaction) => transaction.docChanged)
        .at(-1);
      expect(clearing?.getMeta("no-save")).toBe(true);
      expect(clearing?.getMeta("addToHistory")).toBe(false);
      expect(props.onSaveContent).not.toHaveBeenCalled();

      await root.render(
        createElement(Editor, { ...props, content: "محتوى جديد" })
      );
      expect(mocks.views).toEqual([view]);
      expect(view.state.doc.textContent).toBe("محتوى جديد");
      expect(props.onSaveContent).not.toHaveBeenCalled();
      await act(async () =>
        view.dispatch(view.state.tr.insertText("تعديل ", 1))
      );
      expect(props.onSaveContent).toHaveBeenCalledWith(
        "تعديل محتوى جديد",
        true
      );

      await root.unmount();
      expect(view.destroy).toHaveBeenCalledTimes(1);
    }
  );
});
