import {
  Children,
  createElement,
  isValidElement,
  type ReactElement,
  type ReactNode,
  useState,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AgentConsole } from "@/components/base44/agent-console";

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useState: vi.fn(),
  useRef: (initial: unknown) => ({ current: initial }),
}));

const setError = vi.fn();
const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(useState)
    .mockReturnValueOnce([[], vi.fn()])
    .mockReturnValueOnce(["Prepare a launch plan", vi.fn()])
    .mockReturnValueOnce([false, vi.fn()])
    .mockReturnValueOnce([null, setError])
    .mockReturnValueOnce([null, vi.fn()]);
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => vi.unstubAllGlobals());

it.each([
  {
    plan: "pro",
    canUseAgent: false,
    expected: "انتهت حصة تشغيل الوكيل لهذا الشهر",
  },
  {
    plan: "business",
    canUseAgent: false,
    expected: "انتهت حصة تشغيل الوكيل لهذا الشهر",
  },
  { plan: "free", canUseAgent: false, expected: "الوكيل يتطلب ترقية" },
  { plan: "unknown", canUseAgent: false, expected: "الوكيل غير متاح الآن" },
  { plan: "pro", canUseAgent: true, expected: "الوكيل مفعّل" },
])(
  "renders the Base44 status for $plan with allowance $canUseAgent",
  ({ expected, ...props }) => {
    const html = renderToStaticMarkup(createElement(AgentConsole, props));

    expect(html).toContain(expected);
    if (props.plan === "pro" || props.plan === "business") {
      expect(html).not.toContain("الوكيل يتطلب ترقية");
    }
    expect(fetchMock).not.toHaveBeenCalled();
  }
);

it.each([
  [
    { error: "quota_exhausted", feature: "agent_run" },
    "انتهت حصة تشغيل الوكيل في خطتك لهذا الشهر.",
  ],
  [{ error: "quota_exhausted" }, "انتهت حصة الرسائل في خطتك لهذا الشهر."],
  [{ error: "plan_required" }, "الوكيل متاح في خطة Pro و Business."],
])("shows the correct Base44 refusal for %j", async (body, expected) => {
  fetchMock.mockResolvedValue(
    new Response(JSON.stringify(body), {
      status: 402,
      headers: { "content-type": "application/json" },
    })
  );
  const tree = AgentConsole({
    canUseAgent: true,
    plan: "pro",
  }) as ReactElement<{ children: ReactNode }>;
  const form = Children.toArray(tree.props.children).find(
    (child) => isValidElement(child) && child.type === "form"
  ) as ReactElement<{
    onSubmit: (event: { preventDefault: () => void }) => void;
  }>;

  form.props.onSubmit({ preventDefault: vi.fn() });

  await vi.waitFor(() => expect(setError).toHaveBeenLastCalledWith(expected));
  expect(fetchMock).toHaveBeenCalledOnce();
  expect(fetchMock).toHaveBeenCalledWith(
    "/api/base44/agent",
    expect.objectContaining({ method: "POST" })
  );
});
