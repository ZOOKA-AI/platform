import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { simulateReadableStream, type UIMessageStreamWriter } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import type { Session } from "next-auth";
import postgres from "postgres";
import { expect, test, vi } from "vitest";
import { rebuildApprovalHistory } from "@/lib/ai/approval-history";
import { documentDecision } from "@/lib/artifacts/edit-approval";
import { collectDocumentEvidence } from "@/lib/artifacts/source-evidence";
import type { ChatMessage } from "@/lib/types";
import { createGateQueueDatabase, inQueueGate } from "./queue-disposable-pg";
import { requireTestMethod } from "./require-test-fixture";

const requestText =
  "افحص الكتابة. أنشئ مستندًا خاصًا واحدًا داخل زوكا ثم عدّله واقرأه. لا تنشئ مستندًا بديلًا. لا تستخدم Google Drive.";
const title = "اختبار الكتابة";
const groundedTitle = "فحص المصادر";
const contradictTitle = "فحص التناقض";
const badReply = "لا أستطيع قراءة الملفات أو إنشاء مستند";
const validReply = "schedule = 0 2 * * *\noutput = standalone";
const failTitle = "تجربة تعطل الكاتب";
const original = "نسخة أولى";
const revised = "نسخة أولى مع إضافة";
const approvedRevision = "نسخة أولى مع إضافة معتمدة";
const reportTitle = "نتيجة قراءة الإعدادات";
const reportBody = "cron = 0 2 * * *\ndisplay = standalone\nالحالة أولية";
const reviewBody = `${reportBody}\nتمت المراجعة`;

// Keep the SDK, real handlers, transactions and readback. Only the writer is local.
const writer = new MockLanguageModelV3({
  doStream: async ({ prompt }) => {
    const input = JSON.stringify(prompt);
    if (input.includes(failTitle)) {
      throw new Error("Synthetic writer failure");
    }
    let delta = input.includes(original) ? revised : original;
    if (input.includes(revised)) {
      delta = approvedRevision;
    } else if (input.includes("علامة المراجعة")) {
      delta = reviewBody;
    } else if (
      input.includes(reportTitle) &&
      input.includes("Verified source excerpts") &&
      input.includes("0 2 * * *") &&
      input.includes("standalone")
    ) {
      delta = reportBody;
    } else if (input.includes(contradictTitle)) {
      delta = badReply;
    } else if (
      input.includes(groundedTitle) &&
      input.includes("0 2 * * *") &&
      input.includes("standalone")
    ) {
      delta = validReply;
    }
    return {
      stream: simulateReadableStream({
        chunks: [
          { id: "doc", type: "text-start" },
          {
            id: "doc",
            type: "text-delta",
            delta,
          },
          { id: "doc", type: "text-end" },
          {
            type: "finish",
            finishReason: { unified: "stop", raw: undefined },
            usage: {
              inputTokens: {
                total: 1,
                noCache: 1,
                cacheRead: 0,
                cacheWrite: 0,
              },
              outputTokens: { total: 1, text: 1, reasoning: 0 },
            },
          },
        ],
      }),
    };
  },
});
vi.mock("@/lib/ai/providers", () => ({ getArtifactModel: () => writer }));

function options(toolCallId: string) {
  return { toolCallId, messages: [] };
}

test("a private Arabic request creates one committed document, edits it and reads back its latest version", {
  skip: !inQueueGate,
  timeout: 60_000,
}, async () => {
  const { adminUrl, runtimeUrl } = await createGateQueueDatabase(
    "zooka_document_cycle_test"
  );
  // Apply the app's real grants and row policies only to the new database.
  execFileSync(
    process.execPath,
    ["--import", "tsx", "scripts/selfhost/migrate.ts"],
    {
      env: { DATABASE_URL: adminUrl, NODE_ENV: "test" },
      stdio: "ignore",
      timeout: 30_000,
    }
  );
  const observer = postgres(adminUrl, { max: 1 });
  const userId = randomUUID();
  const organizationId = randomUUID();
  const otherId = randomUUID();
  const memberId = randomUUID();
  const fetch = vi
    .fn()
    .mockRejectedValue(new Error("Unexpected external request"));
  vi.stubGlobal("fetch", fetch);
  vi.stubEnv("DATABASE_URL", adminUrl);
  vi.stubEnv("POSTGRES_URL", adminUrl);
  vi.stubEnv("DATABASE_URL_TENANT", runtimeUrl);
  vi.stubEnv("TENANT_RLS_ENABLED", "on");
  const { closeTenantClient, runInTenantTransaction } = await import(
    "@/lib/db/tenant-client"
  );
  try {
    await observer`INSERT INTO "Organization" (id, name) VALUES (${organizationId}, 'Document test')`;
    await observer`INSERT INTO "User" (id, email) VALUES
      (${userId}, 'owner@example.test'), (${memberId}, 'member@example.test')`;
    await observer`INSERT INTO "OrganizationMember" ("organizationId", "userId", role) VALUES
      (${organizationId}, ${userId}, 'owner'), (${organizationId}, ${memberId}, 'member')`;
    // An existing document in the same workspace is not the requested target.
    await observer`INSERT INTO "Document" (id, title, content, "organizationId", "userId", "createdAt")
      VALUES (${otherId}, 'Previous document', 'untouched', ${organizationId}, ${userId}, timestamp '2000-01-01')`;
    const { createDocumentTools } = await import(
      "@/lib/ai/tools/document-tools"
    );
    const write = vi.fn();
    const tools = createDocumentTools({
      session: { user: { id: userId, organizationId } } as Session,
      dataStream: { write } as unknown as UIMessageStreamWriter<ChatMessage>,
      requestText,
    });
    const create = requireTestMethod(tools.createDocument, "execute");
    const update = requireTestMethod(tools.updateDocument, "execute");
    const read = requireTestMethod(tools.readDocument, "execute");
    const [created, retried] = await Promise.all([
      create({ title, kind: "text" }, options("create")),
      create({ title, kind: "text" }, options("retry")),
    ]);
    expect(created).toMatchObject({ persisted: true, id: expect.any(String) });
    expect(retried).toEqual(created);
    const { id } = created as { id: string };
    const changes = write.mock.calls.length;
    const wrongRead = await read({ id: otherId }, options("wrong-read"));
    expect(wrongRead).toHaveProperty("error");
    expect(JSON.stringify(wrongRead)).not.toContain("untouched");
    expect(
      await update(
        { id: otherId, description: "تعديل" },
        options("wrong-update")
      )
    ).toHaveProperty("error");
    expect(write).toHaveBeenCalledTimes(changes);
    const edit = { id, description: "أضف كلمة" };
    expect(await read({ id }, options("early-read"))).toHaveProperty("error");
    const [updated, extra, premature] = await Promise.all([
      update(edit, options("update")),
      update({ id, description: "تعديل آخر" }, options("conflicting-call")),
      read({ id }, options("concurrent-read")),
    ]);
    expect(extra).toMatchObject({
      state: "BLOCKED",
      error: "document_edit_already_attempted",
    });
    expect(premature).toHaveProperty("error");
    expect(updated).toMatchObject({ id, persisted: true });
    expect(await update(edit, options("retry-update"))).toEqual(updated);
    expect(await read({ id }, options("read"))).toMatchObject({
      id,
      kind: "text",
      title,
      content: revised,
      truncated: false,
    });
    // RLS scopes by workspace. The tools themselves must also enforce ownership.
    const memberWrite = vi.fn();
    const member = createDocumentTools({
      session: { user: { id: memberId, organizationId } } as Session,
      dataStream: {
        write: memberWrite,
      } as unknown as UIMessageStreamWriter<ChatMessage>,
      requestText: "عدّل المستند الموجود ثم اقرأه.",
    });
    expect(
      await requireTestMethod(member.updateDocument, "execute")(
        { id, description: "تعديل" },
        options("member-update")
      )
    ).toHaveProperty("error");
    const memberRead = await requireTestMethod(member.readDocument, "execute")(
      { id },
      options("member-read")
    );
    expect(memberRead).toHaveProperty("error");
    expect(JSON.stringify(memberRead)).not.toContain(revised);
    expect(memberWrite).not.toHaveBeenCalled();

    expect(writer.doStreamCalls).toHaveLength(2);

    // A failed attempt is final for this turn, even under a new call id and title.
    const failed = createDocumentTools({
      session: { user: { id: userId, organizationId } } as Session,
      dataStream: {
        write: vi.fn(),
      } as unknown as UIMessageStreamWriter<ChatMessage>,
      requestText,
    });
    const generate = requireTestMethod(failed.createDocument, "execute");
    const failure = await generate(
      { title: failTitle, kind: "text" },
      options("fail")
    );
    expect(failure).toMatchObject({
      state: "NOT_VERIFIED",
      error: "document_generation_or_save_failed",
    });
    expect(
      await generate({ title, kind: "text" }, options("retry-failure"))
    ).toEqual(failure);
    expect(writer.doStreamCalls).toHaveLength(3);

    const versions = await observer`SELECT id, content, "userId" FROM "Document"
      WHERE "organizationId"=${organizationId} ORDER BY "createdAt"`;
    expect([...versions]).toEqual([
      { id: otherId, content: "untouched", userId },
      { id, content: original, userId },
      { id, content: revised, userId },
    ]);
    const { getDocumentById } = await import("@/lib/db/queries");
    // Even a query explicitly requesting the owner's scope must be denied by RLS.
    const foreign = await runInTenantTransaction(
      { organizationId: randomUUID(), userId: randomUUID() },
      () => getDocumentById({ id, organizationId })
    );
    expect(foreign).toBeUndefined();
    const {
      listChatDocuments,
      deleteDocumentsByIdAfterTimestamp,
      getSuggestionsByDocumentId,
    } = await import("@/lib/db/queries");
    const listFor = (actor: string) =>
      runInTenantTransaction({ organizationId, userId: actor }, () =>
        listChatDocuments(organizationId, actor)
      );
    expect((await listFor(userId)).map((row) => row.id)).toEqual([id, otherId]);
    expect(await listFor(memberId)).toEqual([]);

    // A single author can own the same artifact id in another workspace.
    // Rolling one back must not discard suggestions on the other's version.
    const secondOrg = randomUUID();
    await observer`INSERT INTO "Organization" (id,name) VALUES (${secondOrg}, 'Other test')`;
    await observer`INSERT INTO "OrganizationMember" ("organizationId","userId",role) VALUES (${secondOrg},${userId},'owner')`;
    await observer`INSERT INTO "Document" (id,title,content,"organizationId","userId","createdAt")
      VALUES (${otherId},'other workspace','private',${secondOrg},${userId},timestamp '2000-01-02')`;
    await observer`INSERT INTO "Suggestion" ("documentId","documentCreatedAt","userId","originalText","suggestedText","createdAt")
      SELECT id,"createdAt","userId",content,'example',now() FROM "Document" WHERE id=${otherId}`;
    const suggestionsFor = (org: string) =>
      runInTenantTransaction({ organizationId: org, userId }, () =>
        getSuggestionsByDocumentId({
          documentId: otherId,
          organizationId: org,
          userId,
        })
      );
    expect(await suggestionsFor(organizationId)).toHaveLength(1);
    await runInTenantTransaction({ organizationId, userId }, () =>
      deleteDocumentsByIdAfterTimestamp({
        id: otherId,
        organizationId,
        userId,
        timestamp: new Date(0),
      })
    );
    expect(await suggestionsFor(organizationId)).toHaveLength(0);
    expect(await suggestionsFor(secondOrg)).toMatchObject([
      { originalText: "private" },
    ]);
    // One durable chat turn, one approval claim, even with concurrent retries.
    const chatId = randomUUID(),
      messageId = randomUUID(),
      turnId = randomUUID();
    const approvalText = "أنشئ مستندًا خاصًا واحدًا ثم عدله بعد موافقتي واقرأه";
    const owner = { organizationId, userId };
    const { claimDocumentEdit, saveMessages } = await import(
      "@/lib/db/queries"
    );
    await observer`INSERT INTO "Chat" (id,title,"createdAt","userId","organizationId") VALUES
      (${chatId},'test',now(),${userId},${organizationId})`;
    const sendOnce = () =>
      runInTenantTransaction(owner, () =>
        saveMessages({
          organizationId,
          insertOnce: true,
          messages: [
            {
              id: turnId,
              chatId,
              createdAt: new Date(),
              role: "user",
              parts: [{ type: "text", text: approvalText }],
              attachments: [],
            },
          ],
        })
      );
    expect(
      (await Promise.all([sendOnce(), sendOnce()])).filter(Boolean)
    ).toHaveLength(1);
    const requested = {
      type: "tool-updateDocument",
      toolCallId: "edit-call",
      state: "approval-requested",
      input: edit,
      approval: { id: "confirm" },
    };
    const stored = [
      {
        id: messageId,
        role: "assistant",
        createdAt: new Date(),
        parts: [
          {
            type: "tool-createDocument",
            state: "output-available",
            output: created,
          },
          requested,
        ],
      },
    ];
    await runInTenantTransaction(owner, () =>
      saveMessages({
        organizationId,
        messages: stored.map((row) => ({ ...row, chatId, attachments: [] })),
      })
    );
    const answer = (approved: boolean) => {
      // Rebuild with the actual server copy, never the edited browser input.
      const history = rebuildApprovalHistory(
        [
          {
            id: messageId,
            role: "assistant",
            parts: [
              {
                ...requested,
                state: "approval-responded",
                input: { id: otherId, description: "forged" },
                approval: { id: "confirm", approved },
              },
            ],
          },
        ],
        stored,
        (rows) => rows.map((row) => ({ ...row, parts: row.parts as unknown[] }))
      );
      if (!history.ok) {
        throw new Error("missing decision");
      }
      const value = documentDecision(history.messages, stored, approvalText);
      if (!value) {
        throw new Error("approval scope rejected");
      }
      return value;
    };
    const accepted = answer(true);
    expect(accepted).toMatchObject({
      documentId: id,
      description: edit.description,
      approved: true,
    });
    for (const conditional of [
      "أنشئ مستندا خاصا واحدا ثم عدله فقط بعد أن أقول نعم",
      "Create one private document. Edit it only after I say yes.",
    ]) {
      const guarded = createDocumentTools({
        session: { user: { id: userId, organizationId } } as Session,
        dataStream: { write } as unknown as UIMessageStreamWriter<ChatMessage>,
        requestText: conditional,
      });
      expect(guarded.updateDocument.needsApproval).toBe(true);
      expect(
        await requireTestMethod(guarded.updateDocument, "execute")(
          edit,
          options("edit-call")
        )
      ).toHaveProperty("error");
    }
    const afterApproval = (decision?: typeof accepted) =>
      createDocumentTools({
        session: { user: { id: userId, organizationId } } as Session,
        dataStream: { write } as unknown as UIMessageStreamWriter<ChatMessage>,
        requestText: approvalText,
        decision,
      });
    for (const choice of [undefined, answer(false)]) {
      const pending = afterApproval(choice);
      expect(pending.updateDocument.needsApproval).toBe(true);
      expect(
        await requireTestMethod(pending.updateDocument, "execute")(
          edit,
          options("edit-call")
        )
      ).toHaveProperty("error");
    }
    const claim = (actor: string) =>
      runInTenantTransaction({ ...owner, userId: actor }, () =>
        claimDocumentEdit({
          ...accepted,
          organizationId,
          chatId,
          userId: actor,
        })
      );
    expect(await claim(memberId)).toBe(false);
    expect(
      (await Promise.all([claim(userId), claim(userId)])).filter(Boolean)
    ).toHaveLength(1);
    expect(await claim(userId)).toBe(false);
    const resumed = afterApproval(accepted);
    expect(
      await requireTestMethod(resumed.updateDocument, "execute")(
        edit,
        options("edit-call")
      )
    ).toMatchObject({ persisted: true, id });
    expect(
      await requireTestMethod(resumed.readDocument, "execute")(
        { id },
        options("read-after-approval")
      )
    ).toMatchObject({ id, content: approvedRevision });
    const approvedVersions = await observer`SELECT id, content FROM "Document"
      WHERE "organizationId"=${organizationId} AND id=${id} ORDER BY "createdAt"`;
    expect([...approvedVersions]).toEqual([
      { id, content: original },
      { id, content: revised },
      { id, content: approvedRevision },
    ]);
    expect(writer.doStreamCalls).toHaveLength(4);
    // The body must match the two real tool result shapes before either the
    // editor or library is allowed to show the generated text as a saved draft.
    const sourceRequest =
      "اقرأ ملفي vercel.json وnext.config.ts من GitHub ZOOKA-AI/platform واستخرج schedule وoutput ثم أنشئ مستندًا خاصًا واحدًا واقرأه.";
    const evidence = collectDocumentEvidence(
      sourceRequest,
      [
        ["vercel.json", JSON.stringify({ crons: [{ schedule: "0 2 * * *" }] })],
        ["next.config.ts", '  output: "standalone",'],
      ].map(([path, content]) => ({
        toolName: "readGitHubFile",
        input: { owner: "ZOOKA-AI", repo: "platform", path },
        output: { type: "file", path, content },
      }))
    );
    expect(evidence?.facts).toHaveLength(2);
    const groundedWrite = vi.fn();
    const grounded = () =>
      createDocumentTools({
        session: { user: { id: userId, organizationId } } as Session,
        dataStream: {
          write: groundedWrite,
        } as unknown as UIMessageStreamWriter<ChatMessage>,
        requestText: sourceRequest,
        sourceEvidence: () => evidence,
      });
    const refused = requireTestMethod(grounded().createDocument, "execute");
    expect(
      await refused(
        { kind: "text", title: contradictTitle },
        options("bad-draft")
      )
    ).toMatchObject({ state: "NOT_VERIFIED" });
    expect(JSON.stringify(groundedWrite.mock.calls)).not.toContain(badReply);
    expect(
      (await listFor(userId)).filter((item) => item.title === contradictTitle)
    ).toHaveLength(0);
    const pair = grounded();
    const verified = await requireTestMethod(pair.createDocument, "execute")(
      { kind: "text", title: groundedTitle },
      options("grounded")
    );
    expect(verified).toMatchObject({ persisted: true });
    const savedId = (verified as { id: string }).id;
    expect(
      await requireTestMethod(pair.readDocument, "execute")(
        { id: savedId },
        options("grounded-read")
      )
    ).toMatchObject({ id: savedId, content: validReply });
    expect(
      (await listFor(userId))
        .filter((item) => item.title === groundedTitle)
        .map((item) => item.id)
    ).toEqual([savedId]);
    expect(await listFor(memberId)).toEqual([]);
    const named =
      "اقرأ الملفين vercel.json و app/manifest.ts من مستودع example/demo على GitHub. أنشئ مستندًا نصيًا واحدًا داخل محرر مستندات زوكا بعنوان ملخص. ضع فيه قيمة cron وقيمة display كما قرأتهما. المستند خاص داخل زوكا فقط.";
    const toolResults = [
      ["vercel.json", JSON.stringify({ crons: [{ schedule: "0 2 * * *" }] })],
      ["app/manifest.ts", 'return {display: "standalone"};'],
    ].map(([path, content]) => ({
      toolName: "readGitHubFile",
      input: { owner: "example", repo: "demo", path },
      output: { type: "file", path, content },
    }));
    const manifestEvidence = collectDocumentEvidence(named, toolResults);
    expect(manifestEvidence?.facts.map((item) => item.value)).toEqual([
      "0 2 * * *",
      "standalone",
    ]);
    const stream = vi.fn();
    const scoped = {
      session: { user: { id: userId, organizationId } } as Session,
      dataStream: {
        write: stream,
      } as unknown as UIMessageStreamWriter<ChatMessage>,
    };
    const reportTools = () =>
      createDocumentTools({
        ...scoped,
        requestText: named,
        sourceEvidence: () => manifestEvidence,
      });
    // A new explicit request (never an automatic retry), an identical
    // concurrent submission, then an independent edit of the same id.
    const good = reportTools();
    const submit = requireTestMethod(good.createDocument, "execute");
    const [first, duplicate] = await Promise.all(
      ["first", "duplicate"].map((callId) =>
        submit({ title: reportTitle, kind: "text" }, options(callId))
      )
    );
    expect(first).toMatchObject({ persisted: true, id: expect.any(String) });
    expect(duplicate).toEqual(first);
    const target = { id: (first as { id: string }).id };
    expect(
      await requireTestMethod(good.readDocument, "execute")(
        target,
        options("verify")
      )
    ).toMatchObject({ ...target, content: reportBody });
    const review = createDocumentTools({
      ...scoped,
      requestText: "عدّل المستند نفسه وأضف علامة المراجعة فقط.",
    });
    expect(
      await requireTestMethod(review.updateDocument, "execute")(
        { ...target, description: "أضف علامة المراجعة" },
        options("review")
      )
    ).toMatchObject({ ...target, persisted: true });
    expect(
      await requireTestMethod(review.readDocument, "execute")(
        target,
        options("verify-review")
      )
    ).toMatchObject({ ...target, content: reviewBody });
    expect(
      (await listFor(userId)).filter((row) => row.title === reportTitle)
    ).toMatchObject([target]);
    expect(await listFor(memberId)).toEqual([]);
    const revisions =
      await observer`select content from "Document" where id=${target.id} order by "createdAt"`;
    expect(revisions.map((row) => row.content)).toEqual([
      reportBody,
      reviewBody,
    ]);
    // Two tabs edit the same private source in independent transactions.
    // Each calls the same guarded write as the document route.
    const { saveDocument } = await import("@/lib/db/queries");
    const codeId = randomUUID();
    const append = (value: string, base: string | null) =>
      runInTenantTransaction({ organizationId, userId }, () =>
        saveDocument(
          {
            id: codeId,
            organizationId,
            userId,
            kind: "text",
            title: value,
            content: value,
          },
          base
        )
      );
    expect(await append("base", null)).toHaveLength(1);
    const writers = await Promise.all([
      append("first", "base"),
      append("second", "base"),
    ]);
    expect(writers.map((rows) => rows.length).sort()).toEqual([0, 1]);
    const copies =
      await observer`select title from "Document" where id=${codeId} order by "createdAt"`;
    expect(copies).toHaveLength(2);
    expect(copies[0].title).toBe("base");
    expect(["first", "second"]).toContain(copies[1].title);
    expect(writer.doStreamCalls).toHaveLength(8);
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await Promise.all([closeTenantClient(), observer.end()]);
  }
});
