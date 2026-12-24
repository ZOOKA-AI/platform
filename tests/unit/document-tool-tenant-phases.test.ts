import type { ExpectStatic } from "vitest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createExportDocument } from "@/lib/ai/tools/export-document";
import { requestSuggestions } from "@/lib/ai/tools/request-suggestions";
import {
  commanderActiveDb,
  commanderContextEnded,
  runWithCommanderDb,
} from "@/lib/db/tenant-context";

interface Identity {
  organizationId: string;
  userId: string;
}
type Phase = Identity & { index: number; open: boolean; committed: boolean };
interface Execute {
  execute: (input: Record<string, unknown>) => Promise<Record<string, unknown>>;
}

const mocks = vi.hoisted(() => ({
  entitlements: vi.fn(),
  count: vi.fn(),
  track: vi.fn(),
  render: vi.fn(),
  put: vi.fn(),
  read: vi.fn(),
  save: vi.fn(),
  stream: vi.fn(),
  write: vi.fn(),
  onCommit: vi.fn(),
  phases: [] as Phase[],
  commitWaits: new Map<number, Promise<void>>(),
  failCommit: 0,
}));

vi.mock("@/lib/db/tenant-client", () => ({
  runInTenantPhase: (identity: Identity, work: () => Promise<unknown>) =>
    transaction(identity, work),
}));
vi.mock("@/lib/db/queries", () => ({
  countWorkspaceUsageSince: mocks.count,
  trackWorkspaceUsage: mocks.track,
  getDocumentById: mocks.read,
  saveSuggestions: mocks.save,
}));
vi.mock("@/lib/saas/entitlements", () => ({
  getWorkspaceEntitlements: mocks.entitlements,
}));
vi.mock("@/lib/export", () => ({ renderExport: mocks.render }));
vi.mock("@vercel/blob", () => ({ put: mocks.put }));
vi.mock("@/lib/app-origin", () => ({
  requestOrigin: async () => "https://preview.example",
}));
vi.mock("ai", () => ({
  tool: (definition: unknown) => definition,
  Output: { array: (definition: unknown) => definition },
  streamText: mocks.stream,
}));
vi.mock("@/lib/ai/providers", () => ({
  getArtifactModel: () => "mock-artifact-model",
}));
vi.mock("@/lib/utils", () => ({ generateUUID: () => "suggestion-id" }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

// Keep real AsyncLocalStorage and its lifecycle guard. Only acquisition/commit
// of the external database transaction is simulated, including delayed commits.
async function transaction(identity: Identity, work: () => Promise<unknown>) {
  if (commanderActiveDb()) {
    throw new Error("tenant_phase_requires_unscoped_call");
  }
  const phase = {
    ...identity,
    index: mocks.phases.length + 1,
    open: true,
    committed: false,
  };
  const lifetime = { active: true };
  mocks.phases.push(phase);
  try {
    const result = await runWithCommanderDb(phase, work, lifetime);
    mocks.onCommit(phase.index);
    const wait = mocks.commitWaits.get(phase.index);
    if (wait) {
      await wait;
    }
    if (phase.index === mocks.failCommit) {
      throw new Error("synthetic_commit_failed");
    }
    phase.committed = true;
    return result;
  } finally {
    phase.open = false;
    lifetime.active = false;
  }
}

function requirePhase(
  expect: ExpectStatic,
  organizationId: string,
  userId?: string
) {
  if (commanderContextEnded()) {
    throw new Error("tenant_transaction_closed");
  }
  const phase = commanderActiveDb() as Phase | null;
  if (!phase?.open) {
    throw new Error("fresh_transaction_required");
  }
  expect(phase.organizationId).toBe(organizationId);
  if (userId) {
    expect(phase.userId).toBe(userId);
  }
  return phase;
}

function outsideDatabase(expect: ExpectStatic) {
  expect(commanderActiveDb()).toBeNull();
  expect(mocks.phases.every((phase) => !phase.open && phase.committed)).toBe(
    true
  );
}

async function afterRequest<T>(expect: ExpectStatic, work: () => Promise<T>) {
  const release = deferred<void>();
  let completion!: Promise<T>;
  const lifetime = { active: true };
  await runWithCommanderDb(
    { request: true },
    async () => {
      completion = (async () => {
        await release.promise;
        expect(commanderContextEnded()).toBe(true);
        expect(commanderActiveDb()).toBeNull();
        return work();
      })();
    },
    lifetime
  );
  // The request's COMMIT completed before a streamed tool can continue.
  lifetime.active = false;
  return { completion, release: () => release.resolve() };
}

function exportTool(
  identity: Identity = { organizationId: "org-a", userId: "user-a" },
  authorizedAgentRun = false
) {
  return createExportDocument({
    ...identity,
    authorizedAgentRun,
  }) as unknown as Execute;
}

function suggestionsTool(organizationId = "org-a", userId = "user-a") {
  return requestSuggestions({
    session: { user: { organizationId, id: userId } },
    dataStream: { write: mocks.write },
  } as unknown as Parameters<
    typeof requestSuggestions
  >[0]) as unknown as Execute;
}

const exportInput = {
  title: "تقرير عربي",
  format: "docx",
  blocks: [{ type: "paragraph", text: "محتوى محفوظ" }],
  organizationId: "forged-org",
  userId: "forged-user",
};
const suggestionInput = {
  documentId: "document-a",
  organizationId: "forged-org",
  userId: "forged-user",
};
const document = {
  userId: "user-a",
  organizationId: "org-a",
  id: "document-a",
  title: "مستند",
  content: "النص الأصلي",
  kind: "text",
  createdAt: new Date(0),
};
const suggestion = {
  originalSentence: "النص الأصلي",
  suggestedSentence: "النص المحسن",
  description: "توضيح المعنى",
};

beforeEach(({ expect }) => {
  vi.resetAllMocks();
  mocks.phases.length = 0;
  mocks.commitWaits.clear();
  mocks.failCommit = 0;
  mocks.entitlements.mockImplementation(async (organizationId, runDb) => {
    outsideDatabase(expect);
    return runDb(async () => {
      requirePhase(expect, organizationId);
      return { canUseAgentMode: true };
    });
  });
  mocks.count.mockImplementation(async ({ organizationId }) => {
    requirePhase(expect, organizationId);
    return 0;
  });
  mocks.track.mockImplementation(async ({ organizationId, userId }) => {
    requirePhase(expect, organizationId, userId);
  });
  mocks.render.mockImplementation(async () => {
    outsideDatabase(expect);
    return {
      buffer: Buffer.from("synthetic-file-bytes"),
      filename: "تقرير.docx",
      contentType: "application/docx",
    };
  });
  mocks.put.mockImplementation(async (pathname: string) => {
    outsideDatabase(expect);
    return { pathname };
  });
  mocks.read.mockImplementation(async ({ id, organizationId }) => {
    requirePhase(expect, organizationId);
    return organizationId === "org-a" && id === "document-a" ? document : null;
  });
  mocks.save.mockImplementation(async ({ organizationId, suggestions }) => {
    const phase = requirePhase(expect, organizationId);
    expect(
      suggestions.every(
        (entry: { userId: string }) => entry.userId === phase.userId
      )
    ).toBe(true);
  });
  mocks.stream.mockImplementation(() => {
    outsideDatabase(expect);
    return {
      partialOutputStream: (async function* () {
        outsideDatabase(expect);
        yield [suggestion];
      })(),
    };
  });
});

describe("export document database phases", () => {
  it("waits for admission commit from an ended request, then renders/stores outside and meters in a fresh trusted phase", async () => {
    const committing = deferred<void>();
    const commit = deferred<void>();
    mocks.commitWaits.set(1, commit.promise);
    mocks.onCommit.mockImplementation((index) => {
      if (index === 1) {
        committing.resolve();
      }
    });
    const delayed = await afterRequest(expect, () =>
      exportTool().execute(exportInput)
    );
    const result = delayed.completion;
    delayed.release();
    await committing.promise;
    expect(mocks.render).not.toHaveBeenCalled();
    expect(mocks.put).not.toHaveBeenCalled();
    expect(mocks.phases[0].open).toBe(true);
    commit.resolve();
    await expect(result).resolves.toMatchObject({
      url: expect.stringContaining(
        "https://preview.example/api/files/org-a/exports/"
      ),
    });
    expect(mocks.phases).toEqual([
      {
        organizationId: "org-a",
        userId: "user-a",
        index: 1,
        open: false,
        committed: true,
      },
      {
        organizationId: "org-a",
        userId: "user-a",
        index: 2,
        open: false,
        committed: true,
      },
      {
        organizationId: "org-a",
        userId: "user-a",
        index: 3,
        open: false,
        committed: true,
      },
    ]);
    expect(mocks.track).toHaveBeenCalledOnce();
    expect(mocks.track).toHaveBeenCalledWith({
      organizationId: "org-a",
      userId: "user-a",
      event: "export_document",
      quantity: 1,
    });
  });

  it("keeps an admitted n8n run exempt from a second entitlement check while still scoping cap and usage", async () => {
    const delayed = await afterRequest(expect, () =>
      exportTool(undefined, true).execute(exportInput)
    );
    delayed.release();
    await expect(delayed.completion).resolves.toHaveProperty("url");
    expect(mocks.entitlements).not.toHaveBeenCalled();
    expect(mocks.count).toHaveBeenCalledOnce();
    expect(mocks.track).toHaveBeenCalledOnce();
    expect(mocks.phases).toHaveLength(2);
  });

  it.each(["upgrade_required", "quota_exhausted"])(
    "preserves the %s refusal before rendering or storage",
    async (refusal) => {
      if (refusal === "upgrade_required") {
        mocks.entitlements.mockImplementation(async (organizationId, runDb) => {
          outsideDatabase(expect);
          return runDb(async () => {
            requirePhase(expect, organizationId);
            return { canUseAgentMode: false };
          });
        });
      } else {
        mocks.count.mockImplementation(async ({ organizationId }) => {
          requirePhase(expect, organizationId);
          return 50;
        });
      }
      const delayed = await afterRequest(expect, () =>
        exportTool().execute(exportInput)
      );
      delayed.release();
      await expect(delayed.completion).resolves.toMatchObject({
        error: refusal,
      });
      expect(mocks.phases).toHaveLength(refusal === "upgrade_required" ? 1 : 2);
      expect(mocks.render).not.toHaveBeenCalled();
      expect(mocks.put).not.toHaveBeenCalled();
      expect(mocks.track).not.toHaveBeenCalled();
    }
  );

  it("does not render or store if admission COMMIT fails", async () => {
    mocks.failCommit = 1;
    const delayed = await afterRequest(expect, () =>
      exportTool().execute(exportInput)
    );
    const refused = expect(delayed.completion).rejects.toThrow(
      "synthetic_commit_failed"
    );
    delayed.release();
    await refused;
    expect(mocks.render).not.toHaveBeenCalled();
    expect(mocks.put).not.toHaveBeenCalled();
    expect(mocks.phases[0]).toMatchObject({ open: false, committed: false });
  });

  it("does not return a download link if usage COMMIT fails after Blob storage", async () => {
    mocks.failCommit = 3;
    const delayed = await afterRequest(expect, () =>
      exportTool().execute(exportInput)
    );
    delayed.release();
    const result = await delayed.completion;
    expect(result).toMatchObject({ error: "storage" });
    expect(result.url).toBeUndefined();
    expect(mocks.put).toHaveBeenCalledOnce();
    expect(mocks.track).toHaveBeenCalledOnce();
    expect(mocks.phases[2]).toMatchObject({ open: false, committed: false });
  });
});

describe("document suggestion database phases", () => {
  it("commits the trusted document read before generation and waits for a separate save commit before success", async () => {
    const reading = deferred<void>();
    const readCommit = deferred<void>();
    const saving = deferred<void>();
    const saveCommit = deferred<void>();
    mocks.commitWaits.set(1, readCommit.promise);
    mocks.commitWaits.set(2, saveCommit.promise);
    mocks.onCommit.mockImplementation((index) => {
      (index === 1 ? reading : saving).resolve();
    });
    const delayed = await afterRequest(expect, () =>
      suggestionsTool().execute(suggestionInput)
    );
    let settled = false;
    const result = delayed.completion.then((value) => {
      settled = true;
      return value;
    });
    delayed.release();
    await reading.promise;
    expect(mocks.stream).not.toHaveBeenCalled();
    readCommit.resolve();
    await saving.promise;
    expect(settled).toBe(false);
    expect(mocks.phases[0]).toMatchObject({ committed: true, open: false });
    expect(mocks.phases[1]).toMatchObject({ committed: false, open: true });
    saveCommit.resolve();
    await expect(result).resolves.toMatchObject({
      id: "document-a",
      message: "Suggestions have been added to the document",
    });
    expect(
      mocks.phases.every(
        (phase) => phase.organizationId === "org-a" && phase.userId === "user-a"
      )
    ).toBe(true);
    expect(mocks.read).toHaveBeenCalledWith({
      id: "document-a",
      organizationId: "org-a",
    });
    expect(mocks.save).toHaveBeenCalledWith({
      organizationId: "org-a",
      suggestions: [
        expect.objectContaining({
          userId: "user-a",
          documentId: "document-a",
          suggestedText: suggestion.suggestedSentence,
          documentCreatedAt: document.createdAt,
        }),
      ],
    });
    expect(mocks.write).toHaveBeenCalledWith(
      expect.objectContaining({ type: "data-suggestion", transient: true })
    );
  });

  it("does not send a teammate's chat document to the suggestions model", async () => {
    const delayed = await afterRequest(expect, () =>
      suggestionsTool("org-a", "user-b").execute(suggestionInput)
    );
    delayed.release();
    await expect(delayed.completion).resolves.toEqual({
      error: "Document not found",
    });
    expect(mocks.stream).not.toHaveBeenCalled();
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("keeps a foreign document unavailable in the session's workspace without starting generation", async () => {
    const delayed = await afterRequest(expect, () =>
      suggestionsTool("org-b", "user-b").execute(suggestionInput)
    );
    delayed.release();
    await expect(delayed.completion).resolves.toEqual({
      error: "Document not found",
    });
    expect(mocks.phases).toEqual([
      {
        organizationId: "org-b",
        userId: "user-b",
        index: 1,
        open: false,
        committed: true,
      },
    ]);
    expect(mocks.stream).not.toHaveBeenCalled();
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it.each([1, 2])(
    "never reports success after phase %i COMMIT fails",
    async (index) => {
      mocks.failCommit = index;
      const delayed = await afterRequest(expect, () =>
        suggestionsTool().execute(suggestionInput)
      );
      const refused = expect(delayed.completion).rejects.toThrow(
        "synthetic_commit_failed"
      );
      delayed.release();
      await refused;
      expect(mocks.phases.at(-1)).toMatchObject({
        open: false,
        committed: false,
      });
      if (index === 1) {
        expect(mocks.stream).not.toHaveBeenCalled();
        expect(mocks.save).not.toHaveBeenCalled();
      } else {
        expect(mocks.stream).toHaveBeenCalledOnce();
        expect(mocks.save).toHaveBeenCalledOnce();
      }
    }
  );
});
