import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CreditPackForm } from "@/app/(chat)/workspace/billing/credits/credit-pack-form";
import { requireTestFixture } from "./require-test-fixture";

// Exercise the submit handler with one set of refs per mount and a tab store across mounts.
const setState = vi.hoisted(() => vi.fn());
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => [initial, setState],
  useRef: (initial: unknown) => ({ current: initial }),
  useEffect: (effect: () => unknown) => effect(),
}));

const fetchMock = vi.fn();
const assign = vi.fn();
const addEventListener = vi.fn();
const success = () =>
  Response.json({ url: "https://checkout.stripe.com/test", livemode: false });
const sentKeys = () =>
  fetchMock.mock.calls.map(([, options]) => options.headers["Idempotency-Key"]);
function mount() {
  const form = CreditPackForm({
    ar: false,
    organizationId: "workspace-a",
    userId: "user-a",
    ledgerUnavailableMessage: "Ledger unavailable",
  });
  return (pack = "mini") =>
    form.props.onSubmit({
      preventDefault() {
        return undefined;
      },
      currentTarget: { pack },
    });
}

beforeEach(() => {
  vi.resetAllMocks();
  const storage = new Map<string, string>();
  vi.stubGlobal("window", {
    location: { assign },
    addEventListener,
    sessionStorage: {
      getItem: (key: string) => storage.get(key),
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    },
  });
  vi.stubGlobal(
    "FormData",
    class {
      private readonly form: { pack: string };
      constructor(form: { pack: string }) {
        this.form = form;
      }
      get() {
        return this.form.pack;
      }
    }
  );
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

it.each(["network", "gateway", "malformed"] as const)(
  "recovers the same purchase after a %s failure across a reload",
  async (failure) => {
    if (failure === "network") {
      fetchMock.mockRejectedValueOnce(new TypeError("network unavailable"));
    }
    if (failure === "gateway") {
      fetchMock.mockResolvedValueOnce(new Response(null, { status: 502 }));
    }
    if (failure === "malformed") {
      fetchMock.mockResolvedValueOnce(new Response("bad JSON"));
    }
    await mount()();
    expect(assign).not.toHaveBeenCalled();
    fetchMock.mockResolvedValueOnce(success()).mockResolvedValueOnce(success());
    await mount()();
    await mount()();
    const [first, retry, newPurchase] = sentKeys();
    expect(first).toEqual(expect.any(String));
    expect(retry).toBe(first);
    expect(newPurchase).not.toBe(first);
    expect(assign).toHaveBeenCalledTimes(2);
  }
);

it("ignores concurrent submits and permits a fresh purchase after browser Back", async () => {
  fetchMock.mockResolvedValueOnce(success()).mockResolvedValueOnce(success());
  const submit = mount();
  await Promise.all([submit(), submit()]);
  expect(fetchMock).toHaveBeenCalledOnce();
  const [, restore] = requireTestFixture(
    addEventListener.mock.calls.find(([event]) => event === "pageshow")
  );
  restore({ persisted: true });
  await submit();
  const [first, second] = sentKeys();
  expect(second).toEqual(expect.any(String));
  expect(second).not.toBe(first);
});

it("switches to the unavailable state when the ledger fails after rendering the form", async () => {
  fetchMock.mockResolvedValueOnce(
    Response.json({ error: "credits_ledger_unavailable" }, { status: 503 })
  );
  await mount()();
  expect(setState).toHaveBeenLastCalledWith("ledger");
  expect(assign).not.toHaveBeenCalled();
});
