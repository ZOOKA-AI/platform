import { access } from "node:fs/promises";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  run: vi.fn(),
  values: vi.fn(),
  persistFile: vi.fn(),
  persistBytes: vi.fn(),
}));

vi.mock("node:child_process", async () => {
  const { promisify } = await import("node:util");
  const execFile = Object.assign(() => undefined, {
    [promisify.custom]: mocks.run,
  });
  return { execFile };
});

vi.mock("node:fs/promises", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:fs/promises")>()),
  access: vi.fn().mockResolvedValue(undefined),
  unlink: vi.fn().mockResolvedValue(undefined),
  writeFile: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/db/queries", () => {
  const tx = {
    execute: async () => [],
    select: () => ({ from: () => ({ where: async () => [{ bytes: 0 }] }) }),
    insert: () => ({ values: mocks.values }),
  };
  const db = {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => [
            {
              id: "asset",
              kind: "image",
              storagePath: "blob:source",
              projectId: null,
            },
          ],
        }),
      }),
    }),
    insert: () => ({ values: mocks.values }),
    transaction: (fn: (transaction: typeof tx) => Promise<unknown>) => fn(tx),
  };
  return { db };
});

vi.mock("@/lib/studio/storage", () => ({
  assertDurableStorageConfigured: vi.fn(),
  assertDurableStoragePath: (path: string) => path,
  deleteStoredBytes: vi.fn(),
  materialize: vi.fn().mockResolvedValue("/tmp/source"),
  persistBytes: mocks.persistBytes,
  persistFile: mocks.persistFile,
  readStoredBytes: vi.fn(),
  withScratch: (fn: (directory: string) => Promise<unknown>) => fn("/tmp"),
}));

vi.mock("@/lib/studio/local-engines", () => ({
  localMediaReadiness: vi
    .fn()
    .mockResolvedValue({ ready: true, blocked: null, detail: null }),
}));

import { StudioError } from "@/lib/studio/errors";
import { jobDiagnostic, readJobDiagnostic } from "@/lib/studio/job-diagnostics";
import { editImage, store } from "@/lib/studio/media";
import { synthesizeArabic } from "@/lib/studio/tts";

function stored() {
  const row = mocks.values.mock.calls.at(-1)?.[0];
  return { row, diagnostic: JSON.parse(row.error) };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("STUDIO_PIPER_VOICE", "/voice.onnx");
  mocks.values.mockReturnValue({ returning: async () => [{ id: "job-1" }] });
  vi.mocked(access).mockResolvedValue(undefined);
});

describe("studio job diagnostics", () => {
  it.each([
    [
      "engine_missing",
      Object.assign(new Error("spawn failed"), { code: "ENOENT" }),
    ],
    [
      "ffmpeg_failed",
      new Error("https://example.test/a?token=abc Authorization: ******"),
    ],
    ["timeout", Object.assign(new Error("timed out"), { killed: true })],
  ])("records %s from ffmpeg without command output", async (code, failure) => {
    mocks.run.mockRejectedValue(failure);
    await expect(
      editImage({
        organizationId: "org-a",
        assetId: "asset",
        operation: { op: "resize", width: 100, height: 100 },
      })
    ).rejects.toMatchObject({ code, jobId: "job-1" });
    expect(stored()).toMatchObject({
      row: { organizationId: "org-a", status: "failed", prompt: "" },
      diagnostic: { code },
    });
    expect(stored().row.error).not.toMatch(/token|Bearer|example/);
  });

  it("records ffprobe failure after encoding", async () => {
    mocks.run
      .mockResolvedValueOnce({ stdout: "" })
      .mockRejectedValueOnce(new Error("bad media"));
    await expect(
      editImage({
        organizationId: "org-a",
        assetId: "asset",
        operation: { op: "resize", width: 100, height: 100 },
      })
    ).rejects.toMatchObject({ code: "unreadable_media" });
    expect(stored().diagnostic.code).toBe("unreadable_media");
  });

  it("returns the failed probe job id with an uploaded asset", async () => {
    mocks.run.mockRejectedValue(
      Object.assign(new Error("not found"), { code: "ENOENT" })
    );
    mocks.persistBytes.mockResolvedValue("blob:asset");
    mocks.values
      .mockReturnValueOnce({ returning: async () => [{ id: "job-1" }] })
      .mockReturnValueOnce({
        returning: async () => [{ id: "asset", status: "failed" }],
      });
    const asset = await store({
      organizationId: "org-a",
      projectId: null,
      createdBy: null,
      mimeType: "video/mp4",
      bytes: Buffer.from("video"),
    });
    expect(asset).toMatchObject({ status: "failed", jobId: "job-1" });
    expect(JSON.parse(mocks.values.mock.calls[0][0].error).code).toBe(
      "engine_missing"
    );
  });

  it("distinguishes storage failure from an encoder failure", async () => {
    mocks.run
      .mockResolvedValueOnce({ stdout: "" })
      .mockResolvedValueOnce({ stdout: '{"streams":[]}' });
    mocks.persistFile.mockRejectedValue(
      new StudioError("storage_failed", "upload failed ?token=abc")
    );
    await expect(
      editImage({
        organizationId: "org-a",
        assetId: "asset",
        operation: { op: "resize", width: 100, height: 100 },
      })
    ).rejects.toThrow();
    expect(stored().diagnostic.code).toBe("storage_failed");
    expect(stored().row.error).not.toContain("abc");
  });

  it("records a Piper failure without the script or subprocess output", async () => {
    mocks.run.mockResolvedValueOnce({ stdout: "ok" });
    const failed = Promise.reject(
      new Error("Authorization: ****** ?token=abc")
    );
    Object.assign(failed, { child: { stdin: { end: vi.fn() } } });
    mocks.run.mockReturnValueOnce(failed);
    await expect(
      synthesizeArabic({ organizationId: "org-a", text: "مرحبا" })
    ).rejects.toMatchObject({ code: "tts_failed", jobId: "job-1" });
    expect(stored().diagnostic.code).toBe("tts_failed");
    expect(stored().row.error).not.toMatch(/مرحبا|Bearer|token/);

    mocks.run.mockResolvedValueOnce({ stdout: "help" });
    const success = Promise.resolve({ stdout: "" });
    Object.assign(success, { child: { stdin: { end: vi.fn() } } });
    mocks.run
      .mockReturnValueOnce(success)
      .mockRejectedValueOnce(new Error("encoder failed"));
    await expect(
      synthesizeArabic({ organizationId: "org-a", text: "مرحبا" })
    ).rejects.toMatchObject({ code: "encode_failed", jobId: "job-1" });
    expect(stored().diagnostic.code).toBe("encode_failed");

    vi.stubEnv("STUDIO_PIPER_VOICE", "");
    mocks.run.mockResolvedValueOnce({ stdout: "help" });
    await expect(
      synthesizeArabic({ organizationId: "org-a", text: "مرحبا" })
    ).rejects.toMatchObject({ code: "voice_not_configured" });
    expect(stored().diagnostic.code).toBe("voice_not_configured");
    vi.stubEnv("STUDIO_PIPER_VOICE", "/voice.onnx");
    vi.mocked(access).mockRejectedValueOnce(new Error("missing"));
    mocks.run.mockResolvedValueOnce({ stdout: "help" });
    await expect(
      synthesizeArabic({ organizationId: "org-a", text: "مرحبا" })
    ).rejects.toMatchObject({ code: "voice_file_missing" });
    expect(stored().diagnostic.code).toBe("voice_file_missing");
  });

  it("reads only allowlisted diagnostics and never trusts stored detail", () => {
    expect(readJobDiagnostic(jobDiagnostic("ffmpeg_failed"))).toEqual({
      code: "ffmpeg_failed",
      detail: "The media encoder failed.",
    });
    expect(
      readJobDiagnostic('{"code":"ffmpeg_failed","detail":"?token=abc"}')
        ?.detail
    ).not.toContain("token");
    expect(readJobDiagnostic('{"code":"other","detail":"secret"}')).toBeNull();
  });
});
