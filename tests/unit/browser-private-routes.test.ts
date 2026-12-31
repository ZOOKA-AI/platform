import { beforeEach, describe, expect, it, vi } from "vitest";
import { requireTestValue } from "@/tests/helpers/require-test-value";

const state = vi.hoisted(() => ({
  caller: null as null | {
    kind: string;
    organizationId: string;
    userId: string;
    role: string;
  },
  getSession: vi.fn(),
  listSessions: vi.fn(),
  listEvents: vi.fn(),
  listEvidence: vi.fn(),
  expireDueSessions: vi.fn(),
  createSession: vi.fn(),
  readFile: vi.fn(),
  runtime: vi.fn(),
  health: vi.fn(),
  frame: vi.fn(),
  sessionTarget: vi.fn(),
}));
vi.mock("@/lib/agents/auth", () => ({
  resolveCaller: async () => state.caller,
  callerOrganizationId: (caller: { organizationId: string }) =>
    caller.organizationId,
  json: (body: unknown, status = 200) => Response.json(body, { status }),
  unauthorized: () => Response.json({ error: "unauthorized" }, { status: 401 }),
}));
vi.mock("@/lib/agents/commander-scope", () => ({
  withCommanderTenant: (handler: unknown) => handler,
}));
vi.mock("@/lib/browser/sessions", () => state);
vi.mock("@/lib/browser/runtime", () => ({ browserRuntime: state.runtime }));
vi.mock("node:fs/promises", () => ({ readFile: state.readFile }));

import { GET as evidenceGET } from "@/app/api/workspace/browser/sessions/[id]/evidence/[evidenceId]/route";
import { GET as frameGET } from "@/app/api/workspace/browser/sessions/[id]/frame/route";
import { GET as detailGET } from "@/app/api/workspace/browser/sessions/[id]/route";
import {
  POST as createPOST,
  GET as listGET,
} from "@/app/api/workspace/browser/sessions/route";

const ORG = "11111111-1111-4111-8111-111111111111";
const A = "aaaaaaaa-1111-4111-8111-111111111111";
const B = "bbbbbbbb-1111-4111-8111-111111111111";
const SESSION = "cccccccc-1111-4111-8111-111111111111";
const EVIDENCE = "dddddddd-1111-4111-8111-111111111111";
const GENERATION = "synthetic-generation";
const row = {
  id: SESSION,
  organizationId: ORG,
  ownerId: A,
  status: "running",
  controlHolder: "agent",
  currentUrl: "https://synthetic.invalid/private",
};
const context = {
  params: Promise.resolve({ id: SESSION, evidenceId: EVIDENCE }),
};
const request = () =>
  new Request("https://synthetic.invalid/api/workspace/browser/sessions");

beforeEach(() => {
  vi.resetAllMocks();
  state.caller = {
    kind: "owner",
    organizationId: ORG,
    userId: B,
    role: "member",
  };
  const live = { ...row, expiresAt: new Date(Date.now() + 120_000) };
  state.getSession.mockImplementation(
    async (org: string, id: string, owner: string) =>
      org === ORG && id === SESSION && owner === A ? live : null
  );
  state.sessionTarget.mockImplementation(
    async (org: string, id: string, owner: string) =>
      org === ORG && id === SESSION && owner === A ? GENERATION : null
  );
  state.listSessions.mockImplementation(async (org: string, owner: string) =>
    org === ORG && owner === A ? [row] : []
  );
  state.listEvents.mockImplementation(
    async (_org: string, _id: string, owner: string) =>
      owner === A ? [{ private: "event" }] : []
  );
  state.listEvidence.mockImplementation(
    async (_org: string, _id: string, owner: string) =>
      owner === A ? [{ id: EVIDENCE, path: "/synthetic/private.png" }] : []
  );
  state.expireDueSessions.mockResolvedValue(0);
  state.createSession.mockImplementation(
    async (input: Record<string, unknown>) => ({ id: SESSION, ...input })
  );
  state.health.mockReturnValue({ live: true, crashed: null });
  state.frame.mockResolvedValue({ ok: true, data: new Uint8Array([4, 5, 6]) });
  state.runtime.mockReturnValue({
    health: state.health,
    frame: state.frame,
    version: () => "synthetic",
    observe: (id: string, org: string) =>
      id === SESSION && org === ORG ? () => true : null,
    has: (id: string, org: string, generation: string) =>
      id === SESSION && org === ORG && generation === GENERATION,
  });
  state.readFile.mockResolvedValue(new Uint8Array([1, 2, 3]));
});

describe("browser route privacy before runtime and file access", () => {
  it.each(["member", "admin", "owner"])(
    "a different %s sees no sessions, events, frames or screenshot files",
    async (role) => {
      requireTestValue(state.caller).role = role;
      expect(await (await listGET(request())).json()).toEqual({ sessions: [] });
      expect(state.listSessions).toHaveBeenCalledWith(ORG, B, 20);
      expect(state.expireDueSessions).toHaveBeenCalledWith(ORG, B);
      for (const get of [detailGET, frameGET, evidenceGET]) {
        const response = await get(request(), context);
        expect(response.status).toBe(404);
        expect(await response.json()).toEqual({ error: "not_found" });
      }
      expect(state.getSession).toHaveBeenCalledWith(ORG, SESSION, B);
      expect(state.listEvents).not.toHaveBeenCalled();
      expect(state.listEvidence).not.toHaveBeenCalled();
      expect(state.runtime).not.toHaveBeenCalled();
      expect(state.readFile).not.toHaveBeenCalled();
    }
  );

  it("the authenticated owner can read their own timeline and screenshot through owner-bound queries", async () => {
    requireTestValue(state.caller).userId = A;
    const detail = await detailGET(request(), context);
    expect(detail.status).toBe(200);
    expect(state.listEvents).toHaveBeenCalledWith(ORG, SESSION, A, 100);
    expect(state.listEvidence).toHaveBeenCalledWith(ORG, SESSION, A, 20);
    const stored = await evidenceGET(request(), context);
    expect(stored.status).toBe(200);
    expect(stored.headers.get("cache-control")).toContain("no-store");
    expect(state.readFile).toHaveBeenCalledWith("/synthetic/private.png");
    const live = await frameGET(request(), context);
    expect(live.status).toBe(200);
    expect(live.headers.get("x-browser-generation")).toBe(GENERATION);
    expect(state.sessionTarget).toHaveBeenCalledWith(ORG, SESSION, A);
    expect(state.frame).toHaveBeenCalledWith(SESSION, ORG);
  });

  it("does not use an actor or workspace supplied in a creation body", async () => {
    const response = await createPOST(
      new Request(request(), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ownerId: A,
          organizationId: "forged",
          startUrl: "https://synthetic.invalid/",
        }),
      })
    );
    expect(response.status).toBe(201);
    expect(state.createSession).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: ORG, ownerId: B })
    );
  });

  it("refuses an agent key without a human actor before any session lookup", async () => {
    state.caller = {
      kind: "agent",
      organizationId: ORG,
      userId: A,
      role: "owner",
    };
    for (const get of [detailGET, frameGET, evidenceGET]) {
      expect((await get(request(), context)).status).toBe(401);
    }
    expect((await listGET(request())).status).toBe(401);
    expect(state.getSession).not.toHaveBeenCalled();
    expect(state.runtime).not.toHaveBeenCalled();
    expect(state.readFile).not.toHaveBeenCalled();
  });
});
