import { beforeEach, describe, expect, test, vi } from "vitest";

const put = vi.fn();
const entitlements = vi.fn();
const usageCount = vi.fn();
const trackUsage = vi.fn();

vi.mock("@vercel/blob", () => ({ put: (...args: unknown[]) => put(...args) }));
vi.mock("@/lib/saas/entitlements", () => ({
  getWorkspaceEntitlements: (...args: unknown[]) => entitlements(...args),
}));
vi.mock("@/lib/db/queries", () => ({
  countWorkspaceUsageSince: (...args: unknown[]) => usageCount(...args),
  trackWorkspaceUsage: (...args: unknown[]) => trackUsage(...args),
}));
vi.mock("@/lib/db/tenant-client", () => ({
  runInTenantPhase: (_context: unknown, work: () => Promise<unknown>) => work(),
}));

const { createExportDocument, exportDocumentInput } = await import(
  "@/lib/ai/tools/export-document"
);

const arabicBlocks = [
  { type: "heading" as const, text: "خطة تسويق أسبوعية", level: 1 as const },
  {
    type: "paragraph" as const,
    text: "خطة لمطعم في دبي ترفع الطلبات 15% خلال أسبوع.",
  },
  { type: "bullets" as const, items: ["تحليل المنافسين", "محتوى إنستغرام"] },
  {
    type: "table" as const,
    headers: ["البند", "التكلفة"],
    rows: [["إعلانات", "1,200"]],
  },
];

function tool() {
  return createExportDocument({
    organizationId: "org-1",
    userId: "user-1",
  }) as unknown as {
    execute: (input: unknown) => Promise<Record<string, unknown>>;
  };
}

beforeEach(() => {
  put.mockReset();
  put.mockImplementation(async (pathname: string) => ({ pathname }));
  entitlements.mockReset();
  entitlements.mockResolvedValue({ canUseAgentMode: true });
  usageCount.mockReset();
  usageCount.mockResolvedValue(0);
  trackUsage.mockReset();
  trackUsage.mockResolvedValue(undefined);
});

describe("exportDocument tool", () => {
  test("accepts the block shapes the engine renders", () => {
    const parsed = exportDocumentInput.safeParse({
      title: "تقرير",
      format: "pdf",
      blocks: arabicBlocks,
    });
    expect(parsed.success).toBe(true);
  });

  test("rejects an unknown format and an empty block list", () => {
    expect(
      exportDocumentInput.safeParse({
        title: "x",
        format: "pptx",
        blocks: arabicBlocks,
      }).success
    ).toBe(false);
    expect(
      exportDocumentInput.safeParse({ title: "x", format: "docx", blocks: [] })
        .success
    ).toBe(false);
  });

  test("rejects a table row wider than its header row", async () => {
    await expect(
      tool().execute({
        title: "جدول",
        format: "xlsx",
        blocks: [{ type: "table", headers: ["أ"], rows: [["1", "2"]] }],
      })
    ).rejects.toThrow();
    expect(put).not.toHaveBeenCalled();
  });

  test.each(["docx", "pdf", "xlsx"] as const)(
    "stores a real %s under the workspace prefix and returns an authenticated url",
    async (format) => {
      const result = await tool().execute({
        title: "تقرير زوكا",
        format,
        blocks: arabicBlocks,
      });

      expect(put).toHaveBeenCalledTimes(1);
      const [pathname, bytes, options] = put.mock.calls[0];
      expect(String(pathname).startsWith("org-1/exports/")).toBe(true);
      expect(String(pathname).endsWith(`.${format}`)).toBe(true);
      expect(Buffer.isBuffer(bytes) || bytes instanceof Uint8Array).toBe(true);
      expect((bytes as Uint8Array).byteLength).toBeGreaterThan(1000);
      expect(options).toMatchObject({
        access: "private",
        addRandomSuffix: true,
      });

      expect(String(result.url)).toMatch(/^\/api\/files\/org-1\/exports\//);
      expect(result.format).toBe(format);
      expect(String(result.filename)).toContain("تقرير");
      expect(String(result.filename).endsWith(`.${format}`)).toBe(true);
      expect(result.bytes).toBeGreaterThan(1000);
    }
  );

  test("never reports a url when storage fails", async () => {
    put.mockRejectedValueOnce(new Error("blob down"));
    const result = await tool().execute({
      title: "تقرير",
      format: "pdf",
      blocks: arabicBlocks,
    });
    expect(result.url).toBeUndefined();
    expect(result.error).toBe("storage");
  });
});

describe("exportDocument server-side gates", () => {
  test("refuses without agent mode and writes nothing", async () => {
    entitlements.mockResolvedValue({ canUseAgentMode: false });
    const result = await tool().execute({
      title: "تقرير",
      format: "pdf",
      blocks: arabicBlocks,
    });
    expect(result.error).toBe("upgrade_required");
    expect(put).not.toHaveBeenCalled();
    expect(trackUsage).not.toHaveBeenCalled();
  });

  test("refuses at the daily cap and writes nothing", async () => {
    usageCount.mockResolvedValue(50);
    const result = await tool().execute({
      title: "تقرير",
      format: "docx",
      blocks: arabicBlocks,
    });
    expect(result.error).toBe("quota_exhausted");
    expect(result.usedToday).toBe(50);
    expect(put).not.toHaveBeenCalled();
  });

  test("records usage once, only after the bytes exist", async () => {
    const result = await tool().execute({
      title: "تقرير",
      format: "xlsx",
      blocks: arabicBlocks,
    });
    expect(result.url).toMatch(/^\/api\/files\/org-1\/exports\//);
    expect(trackUsage).toHaveBeenCalledTimes(1);
    expect(trackUsage.mock.calls[0][0]).toMatchObject({
      organizationId: "org-1",
      userId: "user-1",
      event: "export_document",
      quantity: 1,
    });
  });

  test("does not consume quota when storage fails", async () => {
    put.mockRejectedValue(new Error("blob down"));
    const result = await tool().execute({
      title: "تقرير",
      format: "pdf",
      blocks: arabicBlocks,
    });
    expect(result.error).toBe("storage");
    expect(result.url).toBeUndefined();
    expect(trackUsage).not.toHaveBeenCalled();
  });

  test("stores under the workspace prefix so another tenant cannot read it", async () => {
    await tool().execute({
      title: "تقرير",
      format: "docx",
      blocks: arabicBlocks,
    });
    const pathname = put.mock.calls[0][0] as string;
    expect(pathname.startsWith("org-1/exports/")).toBe(true);
    expect(put.mock.calls[0][2]).toMatchObject({ access: "private" });
  });

  test("the approval gate treats it as an action that needs approval", async () => {
    const { requiresHumanApproval } = await import("@/lib/agent/permissions");
    expect(requiresHumanApproval("exportDocument")).toBe(true);
  });

  test("returns a preview of the document for the conversation", async () => {
    const result = await tool().execute({
      title: "تقرير",
      format: "pdf",
      blocks: arabicBlocks,
    });
    expect(String(result.preview)).toContain("خطة تسويق أسبوعية");
    expect(String(result.preview)).toContain("تحليل المنافسين");
  });
});
