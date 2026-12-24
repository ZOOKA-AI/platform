import { describe, expect, it } from "vitest";
import { createExecutionLedger } from "../../lib/ai/execution-ledger";
import { unprovenCount } from "../../lib/proof/evidence";
import { type BlobHead, verifyProof } from "../../lib/proof/verify";

const ORG = "11111111-1111-4111-8111-111111111111";
const now = () => new Date("2026-12-03T05:00:00Z");
const store: Record<
  string,
  { size: number; contentType: string; etag: string; uploadedAt: Date }
> = {
  [`${ORG}/generated-media/a.png`]: {
    size: 48_213,
    contentType: "image/png",
    etag: '"abc123"',
    uploadedAt: new Date("2026-12-03T04:59:00Z"),
  },
  [`${ORG}/exports/empty.pdf`]: {
    size: 0,
    contentType: "application/pdf",
    etag: '"e"',
    uploadedAt: new Date(),
  },
};
const head: BlobHead = async (pathname) => {
  const meta = store[pathname];
  if (!meta) {
    throw Object.assign(
      new Error("BlobNotFoundError: The requested blob does not exist"),
      { name: "BlobNotFoundError" }
    );
  }
  return meta;
};
const file = (ref: string) => ({
  status: "PROVEN" as const,
  kind: "file" as const,
  ref,
});

describe("ZOOKA Proof step 2: evidence is checked, not trusted", () => {
  it("verifies a file that exists in the workspace, with facts from the store", async () => {
    const proof = await verifyProof(
      file(`/api/files/${ORG}/generated-media/a.png`),
      { organizationId: ORG, head, now }
    );
    expect(proof.verification).toBe("VERIFIED");
    expect(proof.facts).toEqual({
      size: 48_213,
      contentType: "image/png",
      etag: '"abc123"',
      storedAt: "2026-12-03T04:59:00.000Z",
    });
  });

  it("also verifies the absolute link the tool hands the model", async () => {
    const proof = await verifyProof(
      file(`https://zooka-ai.com/api/files/${ORG}/generated-media/a.png`),
      { organizationId: ORG, head, now }
    );
    expect(proof.verification).toBe("VERIFIED");
  });

  it("rejects a path the agent made up", async () => {
    const proof = await verifyProof(
      file(`/api/files/${ORG}/generated-media/invented.png`),
      { organizationId: ORG, head, now }
    );
    expect(proof).toMatchObject({
      verification: "REJECTED",
      reason: "file_not_found",
    });
  });

  it("rejects another workspace's file without asking the store", async () => {
    let asked = false;
    const proof = await verifyProof(
      file("/api/files/22222222-2222-4222-8222-222222222222/x.png"),
      {
        organizationId: ORG,
        head: async () => {
          asked = true;
          return null;
        },
        now,
      }
    );
    expect(proof).toMatchObject({
      verification: "REJECTED",
      reason: "outside_workspace",
    });
    expect(asked).toBe(false);
  });

  it("rejects an empty file", async () => {
    const proof = await verifyProof(
      file(`/api/files/${ORG}/exports/empty.pdf`),
      { organizationId: ORG, head, now }
    );
    expect(proof).toMatchObject({
      verification: "REJECTED",
      reason: "empty_file",
    });
  });

  it("keeps an unreachable store as a claim, never as verified", async () => {
    const proof = await verifyProof(
      file(`/api/files/${ORG}/generated-media/a.png`),
      {
        organizationId: ORG,
        head: () => new Promise(() => undefined),
        timeoutMs: 20,
        now,
      }
    );
    expect(proof).toMatchObject({
      verification: "CLAIMED",
      reason: "check_unavailable",
    });
  });

  it("marks kinds it cannot check yet as claims, and external links as claims", async () => {
    expect(
      (
        await verifyProof(
          { status: "PROVEN", kind: "commit", ref: "a1b2c3d" },
          { organizationId: ORG, head, now }
        )
      ).verification
    ).toBe("CLAIMED");
    expect(
      (
        await verifyProof(file("https://example.com/report.pdf"), {
          organizationId: ORG,
          head,
          now,
        })
      ).reason
    ).toBe("external_link");
  });

  it("counts rejected evidence as unproven", () => {
    expect(
      unprovenCount([
        { proof: { status: "PROVEN", verification: "REJECTED" } },
        { proof: { status: "PROVEN", verification: "VERIFIED" } },
      ])
    ).toBe(1);
  });
});

describe("the ledger records the checked result", () => {
  it("a tool that reports a file that is not there ends REJECTED in the run report", async () => {
    const ledger = createExecutionLedger({
      log: () => undefined,
      verifyProof: (proof) =>
        verifyProof(proof, { organizationId: ORG, head, now }),
    });
    const tools = ledger.wrapTools({
      generateImage: {
        execute: async () => ({
          assetUrl: `/api/files/${ORG}/generated-media/missing.png`,
        }),
      },
    } as never) as unknown as {
      generateImage: { execute: (i: unknown, o: unknown) => Promise<unknown> };
    };
    await tools.generateImage.execute({}, { toolCallId: "c1" });
    expect(ledger.entries()[0].proof).toMatchObject({
      status: "PROVEN",
      verification: "REJECTED",
      reason: "file_not_found",
    });
  });
});

describe("ZOOKA Proof step 3: commits are checked on GitHub", () => {
  const commit = (ref: string) => ({
    status: "PROVEN" as const,
    kind: "commit" as const,
    ref,
  });
  const lookups: string[] = [];
  const github = async (owner: string, repo: string, sha: string) => {
    lookups.push(`${owner}/${repo}:${sha}`);
    if (sha.startsWith("dead")) {
      return { exists: false as const };
    }
    if (sha.startsWith("0000")) {
      return null;
    }
    return { exists: true as const, date: "2026-12-03T05:00:00Z" };
  };

  it("verifies a commit that exists in the named repository", async () => {
    const proof = await verifyProof(commit("ZOOKA-AI/platform:a1b2c3d4e5"), {
      organizationId: ORG,
      head,
      commit: github,
      now,
    });
    expect(proof).toMatchObject({
      verification: "VERIFIED",
      facts: { etag: "a1b2c3d4e5", storedAt: "2026-12-03T05:00:00Z" },
    });
    expect(lookups.at(-1)).toBe("ZOOKA-AI/platform:a1b2c3d4e5");
  });

  it("rejects a sha GitHub does not know", async () => {
    expect(
      await verifyProof(commit("ZOOKA-AI/platform:deadbeef"), {
        organizationId: ORG,
        head,
        commit: github,
        now,
      })
    ).toMatchObject({
      verification: "REJECTED",
      reason: "commit_not_found",
    });
  });

  it("keeps a bare sha or an unreachable GitHub as a claim", async () => {
    expect(
      (
        await verifyProof(commit("a1b2c3d"), {
          organizationId: ORG,
          head,
          commit: github,
          now,
        })
      ).reason
    ).toBe("no_repository");
    expect(
      (
        await verifyProof(commit("ZOOKA-AI/platform:0000abc"), {
          organizationId: ORG,
          head,
          commit: github,
          now,
        })
      ).reason
    ).toBe("check_unavailable");
  });

  it("reads commitRef before a bare sha", async () => {
    const { proofFor } = await import("../../lib/proof/evidence");
    expect(
      proofFor("CREATE", "SUCCESS", {
        committed: true,
        commitUrl: "https://github.com/x/y/commit/abc1234",
        commitRef: "x/y:abc1234",
      })
    ).toMatchObject({
      kind: "commit",
      ref: "x/y:abc1234",
    });
  });
});
