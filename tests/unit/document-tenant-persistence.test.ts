import { setImmediate } from "node:timers/promises";
import type { ExpectStatic } from "vitest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { updateDocument } from "@/lib/ai/tools/update-document";
import {
  type CreateDocumentCallbackProps,
  createDocumentHandler,
  type UpdateDocumentCallbackProps,
} from "@/lib/artifacts/server";
import { withRequestTenantHandler } from "@/lib/db/request-tenant";
import type { Document } from "@/lib/db/schema";
import { commanderActiveDb, runWithCommanderDb } from "@/lib/db/tenant-context";

interface Transaction {
  organizationId: string;
  userId: string;
  phase: "request" | "document";
  open: boolean;
}

const mocks = vi.hoisted(() => ({
  workspace: vi.fn(),
  save: vi.fn(),
  read: vi.fn(),
  freshScope: vi.fn(),
  updateGenerate: vi.fn(),
  commitStarted: vi.fn(),
  failCommit: false,
  failAcquisition: undefined as unknown,
  acquisition: undefined as Promise<void> | undefined,
  commit: undefined as Promise<void> | undefined,
  scopes: [] as Promise<unknown>[],
  transactions: [] as Transaction[],
  savedTransactions: new Map<string, Transaction>(),
}));

vi.mock("@/lib/auth/workspace", () => ({
  getWorkspaceContext: mocks.workspace,
}));
vi.mock("@/lib/db/tenant", () => ({ tenantScopeEnabled: () => true }));
vi.mock("ai", () => ({ tool: (definition: unknown) => definition }));
vi.mock("@/lib/db/tenant-client", () => ({
  runInTenantTransaction: (
    context: Transaction,
    work: () => Promise<unknown>
  ) => transact(context, work, "request"),
  runAfterResponseInTenant: (
    context: Transaction,
    work: () => Promise<unknown>
  ) => {
    mocks.freshScope(context);
    const completion = (async () => {
      if (mocks.failAcquisition) {
        throw mocks.failAcquisition;
      }
      if (mocks.acquisition) {
        await mocks.acquisition;
      }
      return transact(context, work, "document");
    })();
    mocks.scopes.push(completion);
    return completion;
  },
}));
vi.mock("@/lib/db/queries", () => ({
  saveDocument: mocks.save,
  getDocumentById: mocks.read,
}));
vi.mock("@/artifacts/code/server", () => ({ codeDocumentHandler: {} }));
vi.mock("@/artifacts/sheet/server", () => ({ sheetDocumentHandler: {} }));
vi.mock("@/artifacts/text/server", () => ({
  textDocumentHandler: { kind: "text", onUpdateDocument: mocks.updateGenerate },
}));

// The real request wrapper and AsyncLocalStorage are used. Only the external
// transaction boundary is replaced with a handle whose lifetime we can assert.
async function transact(
  context: Pick<Transaction, "organizationId" | "userId">,
  work: () => Promise<unknown>,
  phase: Transaction["phase"]
) {
  const transaction = { ...context, phase, open: true };
  mocks.transactions.push(transaction);
  try {
    const result = await runWithCommanderDb(transaction, work);
    if (phase === "document") {
      mocks.commitStarted();
      if (mocks.commit) {
        await mocks.commit;
      }
    }
    if (phase === "document" && mocks.failCommit) {
      throw new Error("commit_failed");
    }
    return result;
  } finally {
    transaction.open = false;
  }
}

function deferred<T>() {
  let resolve: (value: T) => void = () => {
    throw new Error("deferred_not_initialized");
  };
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

function createArgs(suffix = "a"): CreateDocumentCallbackProps {
  return {
    id: `document-${suffix}`,
    title: "QA document",
    session: {
      user: { id: `user-${suffix}`, organizationId: `org-${suffix}` },
    },
    dataStream: { write: vi.fn() },
    abortSignal: new AbortController().signal,
  } as unknown as CreateDocumentCallbackProps;
}

function updateArgs(): UpdateDocumentCallbackProps {
  const args = createArgs();
  return {
    document: {
      id: args.id,
      title: args.title,
      content: "old content",
      kind: "text",
      userId: args.session.user.id,
      organizationId: args.session.user.organizationId,
      createdAt: new Date(1000),
    },
    description: "Update the document",
    session: args.session,
    dataStream: args.dataStream,
    abortSignal: args.abortSignal,
  } as UpdateDocumentCallbackProps;
}

async function beginStreamingRequest<T>(work: () => Promise<T>) {
  let completion: Promise<T> | undefined;
  const route = withRequestTenantHandler(
    async (_request: Request, _context: unknown) => {
      // Like createUIMessageStream.execute: generation starts in the request
      // context, but the Response is returned before generation completes.
      completion = work();
      return new Response("stream");
    }
  );
  await route(new Request("https://preview.example/api/chat"), undefined);
  if (!completion) {
    throw new Error("stream_did_not_start");
  }
  return { completion };
}

async function requireFreshTransaction(
  expect: ExpectStatic,
  organizationId: string
) {
  await setImmediate();
  const transaction = commanderActiveDb() as Transaction | null;
  expect(transaction?.open).toBe(true);
  expect(transaction?.organizationId).toBe(organizationId);
  expect(transaction?.phase).toBe("document");
  if (!transaction) {
    throw new Error("missing_document_transaction");
  }
  return transaction;
}

beforeEach(({ expect }) => {
  vi.clearAllMocks();
  mocks.transactions.length = 0;
  mocks.failCommit = false;
  mocks.failAcquisition = undefined;
  mocks.acquisition = undefined;
  mocks.commit = undefined;
  mocks.scopes.length = 0;
  mocks.commitStarted.mockImplementation(() => undefined);
  mocks.updateGenerate.mockResolvedValue(undefined);
  mocks.savedTransactions.clear();
  mocks.workspace.mockResolvedValue({
    user: { id: "request-user", organizationId: "request-org" },
  });
  const revisions = new Map<string, Document>();
  mocks.save.mockImplementation(async (draft) => {
    const { id, organizationId, userId } = draft;
    const transaction = await requireFreshTransaction(expect, organizationId);
    expect(transaction.userId).toBe(userId);
    mocks.savedTransactions.set(id, transaction);
    const inserted = { ...draft, createdAt: new Date(2000) };
    revisions.set(id, inserted);
    return [inserted];
  });
  mocks.read.mockImplementation(async ({ id, organizationId }) => {
    const transaction = await requireFreshTransaction(expect, organizationId);
    expect(transaction).toBe(mocks.savedTransactions.get(id));
    return { ...revisions.get(id), content: "verified content" };
  });
});

describe("document persistence after the streaming response", () => {
  it("generates once, then saves and verifies in a fresh scope after the request transaction closes", async () => {
    const generation = deferred<string>();
    const generate = vi.fn(() => generation.promise);
    const handler = createDocumentHandler({
      kind: "text",
      onCreateDocument: generate,
      onUpdateDocument: generate,
    });
    const { completion } = await beginStreamingRequest(() =>
      handler.onCreateDocument(createArgs())
    );

    expect(generate).toHaveBeenCalledTimes(1);
    expect(mocks.transactions).toHaveLength(1);
    expect(mocks.transactions[0].open).toBe(false);
    expect(mocks.freshScope).not.toHaveBeenCalled();
    expect(mocks.save).not.toHaveBeenCalled();

    generation.resolve("verified content");
    await completion;

    expect(generate).toHaveBeenCalledTimes(1);
    expect(mocks.transactions).toHaveLength(2);
    expect(mocks.transactions[1].organizationId).toBe("org-a");
    expect(mocks.transactions[1].userId).toBe("user-a");
    expect(mocks.transactions[1].open).toBe(false);
    expect(mocks.save).toHaveBeenCalledTimes(1);
    expect(mocks.read).toHaveBeenCalledTimes(1);
    expect(commanderActiveDb()).toBeNull();
  });

  it("uses the same fresh save/readback scope for updates", async () => {
    const generation = deferred<string>();
    const handler = createDocumentHandler({
      kind: "text",
      onCreateDocument: async () => "",
      onUpdateDocument: () => generation.promise,
    });
    const { completion } = await beginStreamingRequest(() =>
      handler.onUpdateDocument(updateArgs())
    );
    expect(mocks.freshScope).not.toHaveBeenCalled();
    generation.resolve("verified content");
    await completion;
    expect(mocks.save).toHaveBeenCalledTimes(1);
    expect(mocks.read).toHaveBeenCalledTimes(1);
    expect(mocks.transactions).toHaveLength(2);
    expect(mocks.transactions.every((transaction) => !transaction.open)).toBe(
      true
    );
  });

  it("keeps concurrent document writes in their own authenticated sessions", async () => {
    const generation = deferred<string>();
    const handler = createDocumentHandler({
      kind: "text",
      onCreateDocument: () => generation.promise,
      onUpdateDocument: () => generation.promise,
    });
    const streams = await Promise.all(
      ["a", "b"].map((suffix) =>
        beginStreamingRequest(() =>
          handler.onCreateDocument(createArgs(suffix))
        )
      )
    );
    expect(mocks.freshScope).not.toHaveBeenCalled();
    generation.resolve("verified content");
    await Promise.all(streams.map(({ completion }) => completion));
    expect(
      mocks.transactions
        .filter((transaction) => transaction.phase === "document")
        .map((transaction) => transaction.organizationId)
        .sort()
    ).toEqual(["org-a", "org-b"]);
    expect(mocks.transactions.every((transaction) => !transaction.open)).toBe(
      true
    );
    expect(commanderActiveDb()).toBeNull();
  });

  it("does not open a persistence transaction when generation fails", async () => {
    const generate = vi.fn(async () => {
      throw new Error("generation_failed");
    });
    const handler = createDocumentHandler({
      kind: "text",
      onCreateDocument: generate,
      onUpdateDocument: generate,
    });
    await expect(handler.onCreateDocument(createArgs())).rejects.toThrow(
      "generation_failed"
    );
    expect(generate).toHaveBeenCalledTimes(1);
    expect(mocks.freshScope).not.toHaveBeenCalled();
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("still refuses a stale readback and closes the new transaction", async () => {
    mocks.read.mockImplementation(async ({ id, organizationId }) => {
      const transaction = await requireFreshTransaction(expect, organizationId);
      expect(transaction).toBe(mocks.savedTransactions.get(id));
      return { content: "stale content" };
    });
    const handler = createDocumentHandler({
      kind: "text",
      onCreateDocument: async () => "verified content",
      onUpdateDocument: async () => "verified content",
    });
    await expect(handler.onCreateDocument(createArgs())).rejects.toThrow(
      "document_readback_unverified"
    );
    expect(mocks.save).toHaveBeenCalledTimes(1);
    expect(mocks.read).toHaveBeenCalledTimes(1);
    expect(mocks.transactions).toHaveLength(1);
    expect(mocks.transactions[0].open).toBe(false);
    expect(commanderActiveDb()).toBeNull();
  });

  it("does not report success if commit fails after matching readback", async () => {
    mocks.failCommit = true;
    const handler = createDocumentHandler({
      kind: "text",
      onCreateDocument: async () => "verified content",
      onUpdateDocument: async () => "verified content",
    });
    await expect(handler.onCreateDocument(createArgs())).rejects.toThrow(
      "commit_failed"
    );
    expect(mocks.save).toHaveBeenCalledTimes(1);
    expect(mocks.read).toHaveBeenCalledTimes(1);
    expect(mocks.transactions).toHaveLength(1);
    expect(mocks.transactions[0].open).toBe(false);
    expect(commanderActiveDb()).toBeNull();
  });

  it("requires the trusted session's user and workspace before generation or persistence", async () => {
    const generate = vi.fn(async () => "verified content");
    const handler = createDocumentHandler({
      kind: "text",
      onCreateDocument: generate,
      onUpdateDocument: generate,
    });
    const args = createArgs();
    const missingWorkspace = { ...args, session: { user: { id: "user-a" } } };
    const missingUser = {
      ...args,
      session: { user: { organizationId: "org-a" } },
    };
    await expect(
      handler.onCreateDocument(missingWorkspace as CreateDocumentCallbackProps)
    ).rejects.toThrow("document_session_required");
    await expect(
      handler.onCreateDocument(missingUser as CreateDocumentCallbackProps)
    ).rejects.toThrow("document_session_required");
    expect(generate).not.toHaveBeenCalled();
    expect(mocks.freshScope).not.toHaveBeenCalled();
    expect(mocks.save).not.toHaveBeenCalled();
  });
});

describe("document transaction cancellation", () => {
  function handler() {
    return createDocumentHandler({
      kind: "text",
      onCreateDocument: async () => "verified content",
      onUpdateDocument: async () => "verified content",
    });
  }

  it("does not open a new transaction for an already-aborted operation", async () => {
    const controller = new AbortController();
    controller.abort(new Error("cancelled before transaction"));
    const args = { ...createArgs(), abortSignal: controller.signal };
    await expect(handler().onCreateDocument(args)).rejects.toThrow(
      "cancelled before transaction"
    );
    expect(mocks.freshScope).not.toHaveBeenCalled();
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("stops waiting when acquisition is cancelled and refuses late writes", async () => {
    const acquisition = deferred<void>();
    const controller = new AbortController();
    mocks.acquisition = acquisition.promise;
    const pending = handler().onCreateDocument({
      ...createArgs(),
      abortSignal: controller.signal,
    });
    let outcome = "pending";
    pending.then(
      () => {
        outcome = "resolved";
      },
      () => {
        outcome = "rejected";
      }
    );
    try {
      await setImmediate();
      expect(mocks.freshScope).toHaveBeenCalledTimes(1);
      expect(mocks.transactions).toHaveLength(0);
      controller.abort(new Error("cancelled during acquisition"));
      await setImmediate();
      expect(outcome).toBe("rejected");
      await expect(pending).rejects.toThrow("cancelled during acquisition");
      expect(mocks.save).not.toHaveBeenCalled();
    } finally {
      acquisition.resolve(undefined);
      await Promise.allSettled([pending, ...mocks.scopes]);
    }
    expect(mocks.save).not.toHaveBeenCalled();
    expect(mocks.transactions.every((transaction) => !transaction.open)).toBe(
      true
    );
  });

  it("does not report success when cancellation wins a pending commit", async () => {
    const commit = deferred<void>();
    const enteredCommit = deferred<void>();
    const controller = new AbortController();
    mocks.commit = commit.promise;
    mocks.commitStarted.mockImplementation(() =>
      enteredCommit.resolve(undefined)
    );
    const pending = handler().onCreateDocument({
      ...createArgs(),
      abortSignal: controller.signal,
    });
    const settled = pending.then(
      () => false,
      () => false
    );
    try {
      const reachedCommit = await Promise.race([
        enteredCommit.promise.then(() => true),
        settled,
      ]);
      expect(reachedCommit).toBe(true);
      controller.abort(new Error("cancelled during commit"));
      let outcome = "pending";
      pending.then(
        () => {
          outcome = "resolved";
        },
        () => {
          outcome = "rejected";
        }
      );
      await setImmediate();
      expect(outcome).toBe("rejected");
      await expect(pending).rejects.toThrow("cancelled during commit");
      expect(mocks.save).toHaveBeenCalledTimes(1);
      expect(mocks.read).toHaveBeenCalledTimes(1);
    } finally {
      commit.resolve(undefined);
      await Promise.allSettled([pending, ...mocks.scopes]);
    }
    expect(mocks.transactions.every((transaction) => !transaction.open)).toBe(
      true
    );
  });
});

async function executeUpdate(args = createArgs(), id = "document-a") {
  const documentTool = updateDocument({
    session: args.session,
    dataStream: args.dataStream,
    requestSignal: args.abortSignal,
    requestText: "Update this document",
  });
  if (!documentTool.execute) {
    throw new Error("missing_update_execute");
  }
  return documentTool.execute(
    { id, description: "Update the body" },
    { toolCallId: "update-lookup", messages: [] }
  );
}

describe("initial update-document lookup", () => {
  function allowLookup(expect: ExpectStatic) {
    mocks.read.mockImplementation(async ({ id, organizationId }) => {
      const transaction = await requireFreshTransaction(expect, organizationId);
      expect(transaction.userId).toBe("user-a");
      return {
        id,
        organizationId,
        userId: "user-a",
        kind: "text",
        title: "QA document",
        content: "old content",
      };
    });
  }

  it("reads in a fresh trusted-session scope after the request closes, then generates outside it", async () => {
    allowLookup(expect);
    mocks.updateGenerate.mockImplementation(async () => {
      expect((commanderActiveDb() as Transaction | null)?.open).not.toBe(true);
      expect(mocks.transactions.every((transaction) => !transaction.open)).toBe(
        true
      );
    });
    const { completion } = await beginStreamingRequest(() => executeUpdate());
    const result = await completion;
    expect(result).toMatchObject({ persisted: true });
    expect(mocks.read).toHaveBeenCalledWith({
      id: "document-a",
      organizationId: "org-a",
    });
    expect(mocks.updateGenerate).toHaveBeenCalledTimes(1);
    expect(
      mocks.transactions.map((transaction) => transaction.organizationId)
    ).toEqual(["request-org", "org-a"]);
    expect(commanderActiveDb()).toBeNull();
  });

  it("keeps a foreign document unavailable without generating or streaming it", async () => {
    const args = createArgs();
    mocks.read.mockImplementation(async ({ organizationId }) => {
      await requireFreshTransaction(expect, organizationId);
      expect(organizationId).toBe("org-a");
      return undefined;
    });
    const { completion } = await beginStreamingRequest(() =>
      executeUpdate(args, "foreign-document")
    );
    expect(await completion).toEqual({ error: "Document not found" });
    expect(mocks.updateGenerate).not.toHaveBeenCalled();
    expect(args.dataStream.write).not.toHaveBeenCalled();
  });

  it("refuses a missing user or workspace before opening the lookup", async () => {
    for (const session of [
      undefined,
      { user: { id: "user-a" } },
      { user: { organizationId: "org-a" } },
    ]) {
      const args = {
        ...createArgs(),
        session,
      } as unknown as CreateDocumentCallbackProps;
      await expect(executeUpdate(args)).rejects.toThrow(
        "document_session_required"
      );
    }
    expect(mocks.freshScope).not.toHaveBeenCalled();
    expect(mocks.read).not.toHaveBeenCalled();
    expect(mocks.updateGenerate).not.toHaveBeenCalled();
  });

  it("does not start generation if cancellation wins the lookup commit", async () => {
    allowLookup(expect);
    const controller = new AbortController();
    const commit = deferred<void>();
    const enteredCommit = deferred<void>();
    mocks.commit = commit.promise;
    mocks.commitStarted.mockImplementation(() =>
      enteredCommit.resolve(undefined)
    );
    const args = { ...createArgs(), abortSignal: controller.signal };
    const pending = executeUpdate(args);
    const settled = pending.then(
      () => false,
      () => false
    );
    try {
      expect(
        await Promise.race([enteredCommit.promise.then(() => true), settled])
      ).toBe(true);
      controller.abort(new Error("cancelled lookup"));
      let outcome = "pending";
      pending.then(
        (result) => {
          outcome =
            result && typeof result === "object" && "state" in result
              ? String(result.state)
              : "unexpected_success";
        },
        () => {
          outcome = "rejected";
        }
      );
      await setImmediate();
      expect(outcome).toBe("NOT_VERIFIED");
      expect(await pending).toMatchObject({
        state: "NOT_VERIFIED",
        error: "document_cancelled_or_timed_out",
      });
      expect(mocks.updateGenerate).not.toHaveBeenCalled();
      expect(args.dataStream.write).not.toHaveBeenCalled();
    } finally {
      commit.resolve(undefined);
      await Promise.allSettled([pending, ...mocks.scopes]);
    }
    expect(mocks.updateGenerate).not.toHaveBeenCalled();
  });

  for (const phase of ["acquisition", "commit"] as const) {
    it(`sanitizes a private lookup ${phase} failure before it reaches the ledger`, async () => {
      allowLookup(expect);
      const error = new Error("private lookup diagnostic sentinel");
      if (phase === "acquisition") {
        mocks.failAcquisition = error;
      } else {
        mocks.commitStarted.mockImplementation(() => {
          throw error;
        });
      }
      const log = vi
        .spyOn(console, "error")
        .mockImplementation(() => undefined);
      const args = createArgs();
      try {
        // A rejection would fail this test: the ledger logs thrown messages.
        const result = await executeUpdate(args);
        expect(result).toMatchObject({
          state: "NOT_VERIFIED",
          error: "document_generation_or_save_failed",
        });
        expect(JSON.stringify(result)).not.toContain(
          "private lookup diagnostic sentinel"
        );
        expect(log).toHaveBeenCalledTimes(1);
        expect(log).toHaveBeenCalledWith("document_operation_failed", {
          operation: "update",
          kind: "unknown",
          stage: "lookup",
          code: "lookup_failed",
        });
        expect(JSON.stringify(log.mock.calls)).not.toContain(
          "private lookup diagnostic sentinel"
        );
        expect(mocks.updateGenerate).not.toHaveBeenCalled();
        expect(args.dataStream.write).not.toHaveBeenCalled();
      } finally {
        vi.restoreAllMocks();
      }
    });
  }
});
