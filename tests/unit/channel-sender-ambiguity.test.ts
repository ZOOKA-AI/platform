import { beforeEach, expect, test, vi } from "vitest";

const h = vi.hoisted(() => ({ select: vi.fn(), limit: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db/queries", () => ({ db: { select: h.select } }));

import { findAgentChannelBySender } from "@/lib/db/agent-channels";

const a = { id: "a", organizationId: "workspace-a" };
const b = { id: "b", organizationId: "workspace-b" };

beforeEach(() => {
  vi.clearAllMocks();
  h.select.mockImplementation((fields?: unknown) =>
    fields
      ? { from: async () => [{ exists: true }] }
      : { from: () => ({ where: () => ({ limit: h.limit }) }) }
  );
});

test("one enabled provider/sender binding is used", async () => {
  h.limit.mockResolvedValue([a]);
  expect(await findAgentChannelBySender("telegram", "123")).toEqual(a);
  expect(h.limit).toHaveBeenCalledWith(2);
});

test("multiple matching workspace bindings cannot be routed ambiguously", async () => {
  h.limit.mockResolvedValue([a, b]);
  expect(await findAgentChannelBySender("telegram", "123")).toBeNull();
});

test("unlinked sender is ignored", async () => {
  h.limit.mockResolvedValue([]);
  expect(await findAgentChannelBySender("slack", "C123")).toBeNull();
});
