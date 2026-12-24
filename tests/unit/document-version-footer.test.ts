import { act, createElement, Fragment } from "react";
import useSWR, { SWRConfig } from "swr";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { VersionFooter } from "@/components/version-footer";
import type { Document } from "@/lib/db/schema";
import {
  createClientComponentRoot,
  requireFixture,
} from "../support/client-component-dom";

vi.mock("@/components/icons", () => ({ LoaderIcon: () => null }));
vi.mock("framer-motion", () => ({
  motion: {
    div: ({ children }: { children: import("react").ReactNode }) => children,
  },
}));
vi.mock("usehooks-ts", () => ({
  useWindowSize: () => ({ width: 900 }),
}));
vi.mock("@/hooks/use-artifact", () => ({
  useArtifact: () => ({ artifact: { documentId: id } }),
}));

const id = "33333333-3333-4333-8333-333333333333";
const key = `/api/document?id=${id}`;
const initial: Document = {
  id,
  title: "نسخة قديمة",
  content: "الأصل",
  kind: "text",
  createdAt: new Date(1000),
  userId: "owner",
  organizationId: "workspace",
};
const latest = {
  ...initial,
  title: "تعديل",
  content: "المراجعة",
  createdAt: new Date(2000),
};
const restored = { ...initial, createdAt: new Date(3000) };
const versions = [initial, latest];
const request = vi.fn<typeof fetch>();
const change = vi.fn();
let root: Awaited<ReturnType<typeof createClientComponentRoot>>;

// Real SWR subscriber and save/readback protocol, using only a fake HTTP boundary.
function History({ canRestore }: { canRestore: boolean }) {
  const { data } = useSWR<Document[]>(key, null, { fallbackData: versions });
  return createElement(
    Fragment,
    null,
    createElement("output", null, JSON.stringify(data)),
    createElement(VersionFooter, {
      documents: data,
      currentVersionIndex: 0,
      canRestore,
      handleVersionChange: change,
    })
  );
}

async function render(canRestore = true) {
  await root.render(
    createElement(
      SWRConfig,
      { value: { provider: () => new Map() } },
      createElement(History, { canRestore })
    )
  );
}
function button() {
  return requireFixture(
    root.container.find((node) => node.tagName === "BUTTON")
  );
}
function cache() {
  return requireFixture(
    root.container.find((node) => node.tagName === "OUTPUT")
  ).textContent;
}

beforeEach(async () => {
  change.mockClear();
  request.mockReset();
  vi.stubGlobal("fetch", request);
  root = await createClientComponentRoot();
});
afterEach(async () => {
  await root.unmount();
  vi.unstubAllGlobals();
});

it("restores once, preserves all versions and publishes only verified history", async () => {
  request
    .mockResolvedValueOnce(Response.json([restored]))
    .mockResolvedValueOnce(Response.json([...versions, restored]));
  await render();
  await act(async () => {
    button().dispatch("click");
    button().dispatch("click");
  });
  expect(
    request.mock.calls.map(([url, init]) => [url, init?.method ?? "GET"])
  ).toEqual([
    [key, "POST"],
    [key, "GET"],
  ]);
  expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toEqual({
    title: initial.title,
    kind: initial.kind,
    content: initial.content,
  });
  expect(change).toHaveBeenCalledExactlyOnceWith("latest");
  expect(cache()).toEqual(JSON.stringify([...versions, restored]));
});

it.each([
  {
    reason: "failed read",
    response: () => new Response(null, { status: 500 }),
  },
  { reason: "missing history", response: () => Response.json([restored]) },
  { reason: "unchanged head", response: () => Response.json(versions) },
])(
  "retains SWR history and resets the restore button on $reason",
  async ({ response }) => {
    request
      .mockResolvedValueOnce(Response.json([restored]))
      .mockResolvedValueOnce(response());
    await render();
    await act(async () => button().dispatch("click"));
    expect(root.container.textContent).toContain("Restore not confirmed");
    expect(button().getAttribute("disabled")).toBeNull();
    expect(cache()).toEqual(JSON.stringify(versions));
    expect(change).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledTimes(2);
  }
);

it("does not write from a read-only or dirty editor", async () => {
  await render(false);
  expect(button().getAttribute("disabled")).not.toBeNull();
  await act(async () => button().dispatch("click"));
  expect(request).not.toHaveBeenCalled();
});
