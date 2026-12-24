import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { expect, test, vi } from "vitest";
import { rebuildApprovalHistory } from "@/lib/ai/approval-history";
import { waitingApprovalIds } from "@/lib/chat/reply-recovery";
import { createGateQueueDatabase, inQueueGate } from "./queue-disposable-pg";

test("concurrent agent approvals admit one tool and retain one usage unit", {
  skip: !inQueueGate,
  timeout: 60_000,
}, async () => {
  const { adminUrl, runtimeUrl } = await createGateQueueDatabase(
    "zooka_chat_approval_test"
  );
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
  vi.stubEnv("DATABASE_URL", adminUrl);
  vi.stubEnv("POSTGRES_URL", adminUrl);
  vi.stubEnv("DATABASE_URL_TENANT", runtimeUrl);
  vi.stubEnv("TENANT_RLS_ENABLED", "on");
  const { closeTenantClient, runInTenantTransaction } = await import(
    "@/lib/db/tenant-client"
  );
  try {
    const {
      claimToolApproval,
      getMessagesByChatId,
      updateMessage,
      reserveWorkspaceUsage,
      saveMessages,
      settleWorkspaceUsageReservation,
    } = await import("@/lib/db/queries");
    const organizationId = randomUUID();
    const otherOrg = randomUUID();
    const userId = randomUUID();
    const memberId = randomUUID();
    const owner = { organizationId, userId };
    const chatId = randomUUID();
    const messageId = randomUUID();
    await observer`INSERT INTO "Organization" (id, name) VALUES
      (${organizationId}, 'Approval'), (${otherOrg}, 'Other')`;
    await observer`INSERT INTO "User" (id, email) VALUES
      (${userId}, 'owner@example.test'), (${memberId}, 'member@example.test')`;
    await observer`INSERT INTO "OrganizationMember" ("organizationId", "userId", role) VALUES
      (${organizationId}, ${userId}, 'owner'), (${organizationId}, ${memberId}, 'member'),
      (${otherOrg}, ${userId}, 'owner')`;
    await observer`INSERT INTO "Chat" (id, title, "createdAt", "userId", "organizationId")
      VALUES (${chatId}, 'Approval', now(), ${userId}, ${organizationId})`;
    const pending = {
      type: "tool-counter",
      toolCallId: "count-once",
      state: "approval-requested",
      input: { key: "local" },
      approval: { id: "confirm" },
    };
    await runInTenantTransaction(owner, () =>
      saveMessages({
        organizationId,
        messages: [
          {
            id: messageId,
            chatId,
            role: "assistant",
            parts: [pending],
            attachments: [],
            createdAt: new Date(),
          },
        ],
      })
    );
    const read = () =>
      runInTenantTransaction(owner, () =>
        getMessagesByChatId({ id: chatId, organizationId, viewerId: userId })
      );
    const snapshot = await read();
    const latest = await runInTenantTransaction(owner, () =>
      getMessagesByChatId({
        id: chatId,
        organizationId,
        viewerId: userId,
        latestOnly: true,
      })
    );
    expect(latest).toHaveLength(1);
    expect(latest[0].id).toBe(messageId);
    const rebuilt = rebuildApprovalHistory(
      [
        {
          id: messageId,
          role: "assistant",
          parts: [
            {
              ...pending,
              state: "approval-responded",
              approval: { ...pending.approval, approved: true },
            },
          ],
        },
      ],
      snapshot,
      (rows) => rows.map((row) => ({ ...row, parts: row.parts as unknown[] }))
    );
    if (!rebuilt.ok || !rebuilt.claim) {
      throw new Error("missing verified approval");
    }
    const approval = { ...rebuilt.claim, chatId };
    expect(approval.claimed).toEqual([
      expect.objectContaining({
        state: "output-error",
        errorText: "tool_action_unverified",
      }),
    ]);
    expect(waitingApprovalIds(approval.claimed)).toEqual(["confirm"]);
    const staleRedaction = () =>
      runInTenantTransaction(owner, () =>
        updateMessage({
          id: messageId,
          organizationId,
          parts: [pending],
          expectedVersion: snapshot[0].rowVersion,
        })
      );
    const claim = (actor: typeof owner) =>
      runInTenantTransaction(actor, () =>
        claimToolApproval({ ...actor, ...approval })
      );
    expect(await claim({ ...owner, userId: memberId })).toBe(false);
    expect(await claim({ ...owner, organizationId: otherOrg })).toBe(false);

    // Both requests saw the same pending snapshot. Leave room for both in
    // the quota so a budget rejection cannot masquerade as deduplication.
    const reserve = (actor: typeof owner) =>
      reserveWorkspaceUsage({
        ...actor,
        event: "agent_run",
        limit: 10,
        approval: structuredClone(approval),
      });
    for (const actor of [
      { ...owner, userId: memberId },
      { ...owner, organizationId: otherOrg },
    ]) {
      expect(
        await runInTenantTransaction(actor, () => reserve(actor))
      ).toMatchObject({ allowed: false, approvalConflict: true });
    }
    // A failed outer commit must leave both the approval and the quota free.
    await expect(
      runInTenantTransaction(owner, async () => {
        const result = await reserve(owner);
        if (!result.allowed) {
          throw new Error("expected admission before rollback");
        }
        throw new Error("simulated admission rollback");
      })
    ).rejects.toThrow("simulated admission rollback");
    expect(await observer`SELECT id FROM "UsageEvent"`).toHaveLength(0);
    const execute = vi.fn();
    const attempt = async () => {
      const result = await runInTenantTransaction(owner, () => reserve(owner));
      if (result.allowed) {
        // Side effects start only after the transaction has committed.
        execute(pending.input);
        await runInTenantTransaction(owner, () =>
          settleWorkspaceUsageReservation({
            organizationId,
            reservationId: result.reservationId,
            outcome: "keep",
          })
        );
      }
      return result;
    };
    const results = await Promise.all([attempt(), attempt()]);
    expect(results.filter((result) => result.allowed)).toHaveLength(1);
    expect(results).toContainEqual(
      expect.objectContaining({ allowed: false, approvalConflict: true })
    );
    expect(await attempt()).toMatchObject({
      allowed: false,
      approvalConflict: true,
    });
    expect(await claim(owner)).toBe(false);
    expect(execute).toHaveBeenCalledExactlyOnceWith(pending.input);
    const [row] =
      await observer`SELECT parts FROM "Message_v2" WHERE id = ${messageId}`;
    expect(row.parts).toEqual(approval.claimed);
    expect(await staleRedaction()).toBe(false);
    const receipt = {
      ...approval,
      ...owner,
      expected: approval.claimed,
      claimed: [
        { ...pending, state: "output-available", output: { ok: true } },
      ],
    };
    const finish = () =>
      runInTenantTransaction(owner, () => claimToolApproval(receipt));
    expect(await finish()).toBe(true);
    expect(await finish()).toBe(false);
    expect(await staleRedaction()).toBe(false);
    expect((await read())[0].parts).toEqual(receipt.claimed);
    expect(await claim(owner)).toBe(false);
    const charges =
      await observer`SELECT "organizationId", "userId", event, quantity
      FROM "UsageEvent"`;
    expect(charges).toEqual([{ ...owner, event: "agent_run", quantity: 1 }]);
  } finally {
    vi.unstubAllEnvs();
    await Promise.all([closeTenantClient(), observer.end()]);
  }
});
