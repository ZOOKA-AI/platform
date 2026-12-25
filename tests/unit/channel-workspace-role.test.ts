import { beforeEach, describe, expect, test, vi } from "vitest";

const h = vi.hoisted(() => ({
  context: vi.fn(),
  list: vi.fn(),
  link: vi.fn(),
  unlink: vi.fn(),
  metadata: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/workspace", () => ({ getWorkspaceContext: h.context }));
vi.mock("@/lib/db/request-tenant", () => ({
  withRequestTenantHandler: (handler: unknown) => handler,
}));
vi.mock("@/lib/db/agent-channels", () => ({
  listAgentChannels: h.list,
  linkAgentChannel: h.link,
  unlinkAgentChannel: h.unlink,
}));
vi.mock("@/lib/db/workspace-secrets", () => ({
  getWorkspaceSecretMetadata: h.metadata,
}));

import { DELETE } from "@/app/api/agent-channels/[id]/route";
import { GET, POST } from "@/app/api/agent-channels/route";

const url = "https://preview.invalid/api/agent-channels";
const context = {
  organizationId: "workspace-a",
  user: { id: "owner-a" },
  role: "owner",
};
const input = {
  provider: "telegram",
  externalId: "123456",
  secretName: "fixture-bot",
  displayName: "Fixture",
  organizationId: "foreign-workspace",
};
const request = () =>
  new Request(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-displayed-organization-id": context.organizationId,
    },
    body: JSON.stringify(input),
  });
const unlink = () =>
  DELETE(
    new Request(`${url}/channel`, {
      method: "DELETE",
      headers: { "x-displayed-organization-id": context.organizationId },
    }),
    {
      params: Promise.resolve({ id: "channel" }),
    }
  );

beforeEach(() => {
  vi.clearAllMocks();
  h.context.mockResolvedValue(context);
  h.metadata.mockResolvedValue({ name: "fixture-bot" });
  h.list.mockResolvedValue([]);
  h.link.mockResolvedValue({ id: "channel", ...input, enabled: true });
  h.unlink.mockResolvedValue(true);
});

describe("channel management", () => {
  test("unauthenticated requests refuse every route", async () => {
    h.context.mockResolvedValue(null);
    expect((await GET()).status).toBe(401);
    expect((await POST(request())).status).toBe(401);
    expect((await unlink()).status).toBe(401);
    expect(h.link).not.toHaveBeenCalled();
    expect(h.unlink).not.toHaveBeenCalled();
  });

  test("workspace member cannot read private channel metadata or link/unlink", async () => {
    h.context.mockResolvedValue({ ...context, role: "member" });
    expect((await GET()).status).toBe(403);
    expect((await POST(request())).status).toBe(403);
    expect((await unlink()).status).toBe(403);
    expect(h.list).not.toHaveBeenCalled();
    expect(h.metadata).not.toHaveBeenCalled();
    expect(h.link).not.toHaveBeenCalled();
    expect(h.unlink).not.toHaveBeenCalled();
  });

  test("owner links only in verified active workspace, never caller supplied workspace", async () => {
    expect((await POST(request())).status).toBe(200);
    expect(h.metadata).toHaveBeenCalledWith("workspace-a", "fixture-bot");
    expect(h.link).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "workspace-a",
        createdBy: "owner-a",
        provider: "telegram",
      })
    );
    expect((await unlink()).status).toBe(200);
    expect(h.unlink).toHaveBeenCalledWith("workspace-a", "channel");
  });

  test("admin may manage channels within their workspace but does not choose a different workspace", async () => {
    h.context.mockResolvedValue({ ...context, role: "admin" });
    expect((await GET()).status).toBe(200);
    expect(h.list).toHaveBeenCalledWith("workspace-a");
    expect((await POST(request())).status).toBe(200);
    expect(h.link).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: "workspace-a" })
    );
  });
});

test("missing or stale displayed workspace refuses channel changes before credential lookup or mutation", async () => {
  h.context.mockResolvedValue({ ...context, organizationId: "workspace-b" });
  for (const displayed of [undefined, context.organizationId]) {
    const headers = new Headers({ "content-type": "application/json" });
    if (displayed) {
      headers.set("x-displayed-organization-id", displayed);
    }
    const response = await POST(
      new Request(url, { method: "POST", headers, body: JSON.stringify(input) })
    );
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: "workspace_selection_changed",
    });
    const removed = await DELETE(
      new Request(`${url}/channel`, { method: "DELETE", headers }),
      { params: Promise.resolve({ id: "channel" }) }
    );
    expect(removed.status).toBe(409);
    expect(await removed.json()).toEqual({
      error: "workspace_selection_changed",
    });
  }
  expect(h.metadata).not.toHaveBeenCalled();
  expect(h.link).not.toHaveBeenCalled();
  expect(h.unlink).not.toHaveBeenCalled();
});

test("malformed channel body refuses before credential lookup", async () => {
  const headers = {
    "content-type": "application/json",
    "x-displayed-organization-id": context.organizationId,
  };
  for (const body of ["null", "[]", "42", "{not-json"]) {
    const response = await POST(
      new Request(url, { method: "POST", headers, body })
    );
    expect(response.status).toBe(400);
  }
  expect(h.metadata).not.toHaveBeenCalled();
  expect(h.link).not.toHaveBeenCalled();
});
