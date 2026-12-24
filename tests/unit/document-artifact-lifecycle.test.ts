import { act, type ComponentProps, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Artifact, type UIArtifact } from "@/components/artifact";
import type { DocumentDraft } from "@/lib/artifacts/document-save";
import { applyDocumentDelta } from "@/lib/artifacts/stream-state";
import type { Document } from "@/lib/db/schema";
import {
  createClientComponentRoot,
  requireFixture,
} from "../support/client-component-dom";

interface ContentProps {
  content: string;
  onSaveContent: (content: string, debounce: boolean) => void;
}

const mocks = vi.hoisted(() => ({
  artifact: {} as UIArtifact,
  listeners: new Set<() => void>(),
  versions: new Map<string, Document[]>(),
  contentProps: null as ContentProps | null,
  setArtifact: vi.fn(),
  setMetadata: vi.fn(),
  mutate: vi.fn(),
}));

vi.mock("@/hooks/use-artifact", async () => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (listener: () => void) => {
    mocks.listeners.add(listener);
    return () => mocks.listeners.delete(listener);
  };
  return {
    useArtifact: () => ({
      artifact: useSyncExternalStore(subscribe, () => mocks.artifact),
      setArtifact: mocks.setArtifact,
      metadata: {},
      setMetadata: mocks.setMetadata,
    }),
  };
});
vi.mock("swr", () => ({
  default: (key: string | null) => ({
    data: key ? mocks.versions.get(key) : undefined,
    isLoading: false,
    error: undefined,
    mutate: vi.fn(),
  }),
  useSWRConfig: () => ({ mutate: mocks.mutate }),
}));
vi.mock("framer-motion", async () => ({
  AnimatePresence: (await import("react")).Fragment,
  motion: {
    div: ({ children }: { children: import("react").ReactNode }) =>
      createElement("div", null, children),
  },
}));
vi.mock("usehooks-ts", () => ({
  useWindowSize: () => ({ width: 800, height: 900 }),
}));
vi.mock("@/components/ui/sidebar", () => ({
  useSidebar: () => ({ open: false }),
}));
vi.mock("@/components/artifact-actions", () => ({
  ArtifactActions: () => null,
}));
vi.mock("@/components/artifact-close-button", () => ({
  ArtifactCloseButton: () => null,
}));
vi.mock("@/components/artifact-messages", () => ({
  ArtifactMessages: () => null,
}));
vi.mock("@/components/multimodal-input", () => ({
  MultimodalInput: () => null,
}));
vi.mock("@/components/toolbar", () => ({ Toolbar: () => null }));
vi.mock("@/components/version-footer", () => ({ VersionFooter: () => null }));
vi.mock("@/artifacts/code/client", () => ({ codeArtifact: { kind: "code" } }));
vi.mock("@/artifacts/image/client", () => ({
  imageArtifact: { kind: "image" },
}));
vi.mock("@/artifacts/sheet/client", () => ({
  sheetArtifact: { kind: "sheet" },
}));
vi.mock("@/artifacts/text/client", () => ({
  textArtifact: {
    kind: "text",
    content: (props: ContentProps) => {
      mocks.contentProps = props;
      return createElement("pre", { "data-testid": "body" }, props.content);
    },
  },
}));

const A = "33333333-3333-4333-8333-333333333333";
const B = "44444444-4444-4444-8444-444444444444";
const fetchMock = vi.fn<typeof fetch>();
const serverVersions = new Map<string, Document[]>();
let root: Awaited<ReturnType<typeof createClientComponentRoot>>;
let artifactProps: ComponentProps<typeof Artifact>;

function version(
  id: string,
  title: string,
  content: string,
  revision = 1
): Document {
  return {
    id,
    title,
    content,
    kind: "text",
    createdAt: new Date(Date.UTC(2026, 11, 8, 0, 0, revision)),
    organizationId: "55555555-5555-4555-8555-555555555555",
    userId: "66666666-6666-4666-8666-666666666666",
  };
}

function initialArtifact(id: string): UIArtifact {
  const document = requireFixture(serverVersions.get(id))[0];
  return {
    documentId: id,
    title: document.title,
    content: document.content ?? "",
    kind: document.kind,
    isVisible: true,
    status: "idle",
    boundingBox: { top: 0, left: 0, width: 800, height: 900 },
  };
}

function titleInput() {
  const input = root.container.find(
    (node) =>
      node.getAttribute("aria-label") === "عنوان المستند / Document title"
  );
  if (!input) {
    throw new Error("Missing title input");
  }
  return input;
}

function bodyText() {
  return root.container.find(
    (node) => node.getAttribute("data-testid") === "body"
  )?.textContent;
}

async function clickButton(label: string) {
  const button = root.container.find(
    (node) => node.tagName === "BUTTON" && node.textContent.includes(label)
  );
  if (!button) {
    throw new Error(`Missing button: ${label}`);
  }
  await act(async () => button.dispatch("click"));
}

async function select(id: string) {
  await act(async () => mocks.setArtifact(initialArtifact(id)));
}

async function edit(title: string, content: string) {
  await act(async () => {
    titleInput().dispatch("input", title);
    requireFixture(mocks.contentProps).onSaveContent(content, true);
  });
}

function posts() {
  return fetchMock.mock.calls.filter(([, init]) => init?.method === "POST");
}

function commit(draft: DocumentDraft) {
  const versions = requireFixture(serverVersions.get(draft.id));
  const saved = version(
    draft.id,
    draft.title,
    draft.content,
    versions.length + 1
  );
  versions.push(saved);
  return new Response(JSON.stringify(saved), { status: 200 });
}

function requestDraft(
  url: RequestInfo | URL,
  init: RequestInit
): DocumentDraft {
  return {
    ...JSON.parse(init.body as string),
    id: requestId(url),
  };
}

function requestId(url: RequestInfo | URL) {
  return requireFixture(
    new URL(String(url), "https://fixture.invalid").searchParams.get("id")
  );
}

async function advance(ms: number) {
  await act(async () => vi.advanceTimersByTimeAsync(ms));
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.clearAllMocks();
  mocks.listeners.clear();
  mocks.versions.clear();
  serverVersions.clear();
  for (const [id, title, content] of [
    [A, "المستند الأول", "# محتوى أول محفوظ"],
    [B, "المستند الثاني", "# محتوى ثان محفوظ"],
  ]) {
    const saved = version(id, title, content);
    mocks.versions.set(`/api/document?id=${id}`, [saved]);
    serverVersions.set(id, [saved]);
  }
  mocks.artifact = initialArtifact(A);
  mocks.setArtifact.mockImplementation((update) => {
    const next = typeof update === "function" ? update(mocks.artifact) : update;
    if (next !== mocks.artifact) {
      mocks.artifact = next;
      for (const listener of mocks.listeners) {
        listener();
      }
    }
  });
  mocks.mutate.mockImplementation(async (key: string, versions: Document[]) => {
    mocks.versions.set(key, versions);
  });
  fetchMock.mockImplementation(async (url, init) => {
    if (init?.method === "POST") {
      return commit(requestDraft(url, init));
    }
    const id = requestId(url);
    return Response.json(serverVersions.get(id));
  });
  vi.stubGlobal("fetch", fetchMock);
  root = await createClientComponentRoot();
  artifactProps = {
    addToolApprovalResponse: vi.fn(),
    chatId: "document-lifecycle-fixture",
    input: "",
    setInput: vi.fn(),
    status: "ready",
    stop: vi.fn(),
    attachments: [],
    setAttachments: vi.fn(),
    messages: [],
    setMessages: vi.fn(),
    votes: undefined,
    sendMessage: vi.fn(),
    regenerate: vi.fn(),
    isReadonly: false,
    selectedVisibilityType: "private",
    selectedModelId: "fixture-model",
    agentMode: false,
    onAgentModeChange: vi.fn(),
    onRetry: vi.fn(),
  };
  await root.render(createElement(Artifact, artifactProps));
});

afterEach(async () => {
  await root?.unmount();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Artifact component document lifecycle", () => {
  it("retains title and body across A → B → A before the debounce fires", async () => {
    await edit("عنوان أول محلي", "# مسودة أولى لم تحفظ بعد");
    await select(B);
    expect(titleInput().value).toBe("المستند الثاني");
    expect(bodyText()).toBe("# محتوى ثان محفوظ");
    await select(A);

    expect(titleInput().value).toBe("عنوان أول محلي");
    expect(bodyText()).toBe("# مسودة أولى لم تحفظ بعد");
    expect(root.container.textContent).toContain("Unsaved changes");
    await advance(2500);
    expect(fetchMock).not.toHaveBeenCalled();

    await clickButton("Save changes");
    expect(posts()).toHaveLength(1);
    expect(
      JSON.parse(requireFixture(posts()[0][1]).body as string)
    ).toMatchObject({
      title: "عنوان أول محلي",
      content: "# مسودة أولى لم تحفظ بعد",
    });
    expect(String(posts()[0][0])).toBe(`/api/document?id=${A}`);
    expect(root.container.textContent).toContain("تم الحفظ / Saved");
    expect(serverVersions.get(B)).toHaveLength(1);
  });

  it("minimizing the same document preserves its scheduled save", async () => {
    await edit("عنوان مصغّر", "# مسودة بعد التصغير");
    await act(async () => {
      mocks.setArtifact((current: UIArtifact) => ({
        ...current,
        isVisible: false,
      }));
    });
    await advance(2000);
    expect(posts()).toHaveLength(1);
    await clickButton("Open document");
    expect(titleInput().value).toBe("عنوان مصغّر");
    expect(bodyText()).toBe("# مسودة بعد التصغير");
    expect(root.container.textContent).toContain("تم الحفظ / Saved");
  });

  it("keeps a confirmed empty manual revision saved after minimize and reopen", async () => {
    await edit("مستند أفرغته يدويًا", "");
    expect(bodyText()).toBe("");
    expect(root.container.textContent).toContain("Unsaved changes");
    expect(root.container.textContent).not.toContain("NOT_VERIFIED");

    await clickButton("Save changes");
    expect(posts()).toHaveLength(1);
    expect(
      JSON.parse(requireFixture(posts()[0][1]).body as string)
    ).toMatchObject({ title: "مستند أفرغته يدويًا", content: "" });
    expect(serverVersions.get(A)?.at(-1)?.content).toBe("");
    expect(fetchMock.mock.calls.at(-1)?.[1]).toMatchObject({
      cache: "no-store",
    });
    expect(bodyText()).toBe("");
    expect(mocks.artifact.error).toBeUndefined();
    expect(root.container.textContent).toContain("تم الحفظ / Saved");
    expect(root.container.textContent).not.toContain("NOT_VERIFIED");

    await act(async () => {
      mocks.setArtifact((current: UIArtifact) => ({
        ...current,
        isVisible: false,
      }));
    });
    expect(root.container.textContent).toContain("تم الحفظ / Saved");
    expect(root.container.textContent).not.toContain("Save not confirmed");
    await clickButton("Open document");
    expect(titleInput().value).toBe("مستند أفرغته يدويًا");
    expect(bodyText()).toBe("");
    expect(root.container.textContent).toContain("تم الحفظ / Saved");
    expect(root.container.textContent).not.toContain("NOT_VERIFIED");
    expect(posts()).toHaveLength(1);

    // A new panel has no manual edit session: persisted revision history must
    // still distinguish this cleared body from an isolated title-only row.
    await root.unmount();
    root = await createClientComponentRoot();
    mocks.artifact = initialArtifact(A);
    await root.render(createElement(Artifact, artifactProps));
    expect(titleInput().value).toBe("مستند أفرغته يدويًا");
    expect(bodyText()).toBe("");
    expect(root.container.textContent).toContain("تم الحفظ / Saved");
    expect(root.container.textContent).not.toContain("NOT_VERIFIED");
  });

  it("keeps a reloaded title-only row without prior saved content unverified", async () => {
    const id = "77777777-7777-4777-8777-777777777777";
    const titleOnly = version(id, "عنوان بلا محتوى محفوظ", "");
    serverVersions.set(id, [titleOnly]);
    mocks.versions.set(`/api/document?id=${id}`, [titleOnly]);
    await select(id);

    expect(mocks.artifact.error).toBeUndefined();
    expect(bodyText()).toBe("");
    expect(root.container.textContent).toContain("NOT_VERIFIED");
    expect(root.container.textContent).not.toContain("تم الحفظ / Saved");
    expect(posts()).toHaveLength(0);
  });

  it.each([false, true])(
    "keeps explicit empty-generation failure unverified (prior content: %s)",
    async (hasPriorContent) => {
      const id = "77777777-7777-4777-8777-777777777777";
      if (hasPriorContent) {
        const versions = [
          version(id, "محتوى سابق", "محتوى محفوظ سابق"),
          version(id, "توليد بلا محتوى", "", 2),
        ];
        serverVersions.set(id, versions);
        mocks.versions.set(`/api/document?id=${id}`, versions);
      }
      await act(async () => {
        mocks.setArtifact({
          ...initialArtifact(A),
          documentId: id,
          title: "توليد بلا محتوى",
          content: "",
          status: "streaming",
        });
      });
      await act(async () => {
        mocks.setArtifact((current: UIArtifact) =>
          applyDocumentDelta(current, { type: "data-finish", data: null })
        );
      });

      expect(mocks.artifact.error).toBe("document_empty_or_interrupted");
      expect(bodyText()).toBe("");
      expect(root.container.textContent).toContain("NOT_VERIFIED");
      expect(root.container.textContent).not.toContain("تم الحفظ / Saved");
      expect(posts()).toHaveLength(0);
    }
  );

  it("retains an unconfirmed write and newer edits on switch without retrying it", async () => {
    fetchMock.mockImplementation(async (url, init) => {
      if (init?.method === "POST") {
        return commit(requestDraft(url, init));
      }
      throw new Error("fixture readback unavailable after commit");
    });
    await edit("عنوان محاولة أولى", "# محاولة أولى");
    await advance(2000);
    expect(root.container.textContent).toContain("Save not confirmed");
    await edit("عنوان أحدث محلي", "# أحدث مسودة محلية");
    await select(B);
    await select(A);

    expect(root.container.textContent).toContain("Save not confirmed");
    expect(titleInput().value).toBe("عنوان أحدث محلي");
    expect(bodyText()).toBe("# أحدث مسودة محلية");
    await advance(2500);
    expect(posts()).toHaveLength(1);

    fetchMock.mockImplementation(async (url) => {
      const id = requestId(url);
      return Response.json(serverVersions.get(id));
    });
    await clickButton("Check saved copy");
    expect(posts()).toHaveLength(1);
    expect(root.container.textContent).not.toContain("Save not confirmed");
    expect(titleInput().value).toBe("عنوان أحدث محلي");
    expect(bodyText()).toBe("# أحدث مسودة محلية");
    expect(root.container.textContent).toContain("Download local draft");
  });

  it("keeps unresolved save status when a reverted draft meets refreshed old data", async () => {
    fetchMock.mockRejectedValue(
      new Error("fixture acknowledgement and readback unavailable")
    );
    await edit("عنوان محاولة مجهولة", "# محاولة مجهولة");
    await advance(2000);
    await edit("المستند الأول", "# محتوى أول محفوظ");

    // A fresh SWR object is not proof that the earlier write cannot still commit.
    mocks.versions.set(`/api/document?id=${A}`, [
      { ...requireFixture(serverVersions.get(A))[0] },
    ]);
    await select(B);
    await select(A);
    expect(root.container.textContent).toContain("Save not confirmed");
    expect(titleInput().value).toBe("المستند الأول");
    expect(bodyText()).toBe("# محتوى أول محفوظ");
    expect(root.container.textContent).toContain("Download local draft");
    await advance(2500);
    expect(posts()).toHaveLength(1);
  });

  it("keeps an in-flight acknowledgement bound to A while B is visible", async () => {
    let finish!: () => void;
    fetchMock.mockImplementation(async (url, init) => {
      if (init?.method === "POST") {
        const draft = requestDraft(url, init);
        return new Promise<Response>((resolve) => {
          finish = () => resolve(commit(draft));
        });
      }
      const id = requestId(url);
      return Response.json(serverVersions.get(id));
    });
    await edit("عنوان قيد الحفظ", "# محتوى قيد الحفظ");
    await advance(2000);
    await edit("عنوان أحدث", "# مسودة أحدث من الطلب");
    await select(B);
    await act(async () => finish());
    expect(titleInput().value).toBe("المستند الثاني");
    expect(bodyText()).toBe("# محتوى ثان محفوظ");
    expect(mocks.mutate).toHaveBeenCalledWith(
      `/api/document?id=${A}`,
      expect.any(Array),
      { revalidate: false }
    );

    await select(A);
    expect(titleInput().value).toBe("عنوان أحدث");
    expect(bodyText()).toBe("# مسودة أحدث من الطلب");
    expect(root.container.textContent).toContain("Download local draft");
    await advance(2500);
    expect(posts()).toHaveLength(1);
  });

  it("cancels pending timers when the panel actually unmounts", async () => {
    await edit("مسودة أولى", "# تعديل أول");
    await select(B);
    await edit("مسودة ثانية", "# تعديل ثان");
    await root.unmount();
    await advance(2500);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
