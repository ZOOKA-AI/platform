import { describe, expect, it } from "vitest";
import { createExecutionLedger } from "../../lib/ai/execution-ledger";
import { cleanRef, proofFor, unprovenCount } from "../../lib/proof/evidence";

describe("ZOOKA Proof: a create or update must return something checkable", () => {
  it("proves an image by its stored path", () => {
    expect(
      proofFor("CREATE", "SUCCESS", { assetUrl: "/api/files/abc/image.png" })
    ).toEqual({
      status: "PROVEN",
      kind: "file",
      ref: "/api/files/abc/image.png",
    });
  });

  it("proves a sent email by its message id and an automation by its execution id", () => {
    expect(
      proofFor("CREATE", "SUCCESS", { messageId: "18c2f0a9be" })
    ).toMatchObject({ status: "PROVEN", kind: "message" });
    expect(
      proofFor("CREATE", "SUCCESS", { executionId: "4821" })
    ).toMatchObject({ status: "PROVEN", kind: "execution" });
  });

  it("reads one level down for wrapped results", () => {
    expect(
      proofFor("UPDATE", "SUCCESS", { ok: true, data: { sha: "a1b2c3d" } })
    ).toMatchObject({ kind: "commit" });
  });

  it("marks a success with nothing checkable as UNPROVEN", () => {
    expect(
      proofFor("CREATE", "SUCCESS", {
        ok: true,
        message: "Done! I created it.",
      }).status
    ).toBe("UNPROVEN");
    expect(proofFor("CREATE", "SUCCESS", "Created").status).toBe("UNPROVEN");
  });

  it("does not ask reads, failures or other actions for proof", () => {
    expect(proofFor("READ", "SUCCESS", {}).status).toBe("NOT_REQUIRED");
    expect(proofFor("CREATE", "FAILED", {}).status).toBe("NOT_REQUIRED");
    expect(proofFor("EXECUTE", "SUCCESS", {}).status).toBe("NOT_REQUIRED");
  });

  it("never keeps an email address, free text, or a signed query string", () => {
    expect(cleanRef("owner@example.com")).toBeNull();
    expect(cleanRef("I made the file")).toBeNull();
    expect(cleanRef("https://files.example.com/a/b.pdf?sig=SECRET")).toBe(
      "https://files.example.com/a/b.pdf"
    );
    expect(cleanRef("/api/files/ws/عرض-سعر.pdf")).toBe(
      "/api/files/ws/عرض-سعر.pdf"
    );
  });

  it("counts the unproven entries", () => {
    expect(
      unprovenCount([
        { proof: { status: "UNPROVEN" } },
        { proof: { status: "PROVEN" } },
        {},
      ])
    ).toBe(1);
  });
});

describe("ledger records proof without logging the reference", () => {
  it("adds proof to the entry and keeps the path out of the log line", async () => {
    const lines: Array<Record<string, unknown>> = [];
    const ledger = createExecutionLedger({ log: (line) => lines.push(line) });
    const tools = ledger.wrapTools({
      generateImage: {
        execute: async () => ({ assetUrl: "/api/files/ws/private-name.png" }),
      },
    } as never) as unknown as {
      generateImage: { execute: (i: unknown, o: unknown) => Promise<unknown> };
    };
    await tools.generateImage.execute({}, { toolCallId: "call-1" });
    const [entry] = ledger.entries();
    expect(entry.proof).toEqual({
      status: "PROVEN",
      kind: "file",
      ref: "/api/files/ws/private-name.png",
    });
    expect(JSON.stringify(lines)).not.toContain("private-name");
    expect(lines[0].proof).toEqual({ status: "PROVEN", kind: "file" });
  });
});
