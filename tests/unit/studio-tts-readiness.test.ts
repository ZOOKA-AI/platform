import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  run: vi.fn(),
  access: vi.fn(),
  media: vi.fn(),
}));

vi.mock("node:child_process", async () => {
  const { promisify } = await import("node:util");
  return {
    execFile: Object.assign(() => undefined, { [promisify.custom]: mocks.run }),
  };
});
vi.mock("node:fs/promises", () => ({ access: mocks.access, unlink: vi.fn() }));
vi.mock("@/lib/studio/local-engines", () => ({
  localMediaReadiness: mocks.media,
}));
vi.mock("@/lib/studio/media", () => ({
  inspect: vi.fn(),
  StudioError: class extends Error {},
}));
vi.mock("@/lib/db/queries", () => ({ db: {} }));

import { ttsStatus } from "@/lib/studio/tts";

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("STUDIO_PYTHON", "/runtime/python");
  vi.stubEnv("STUDIO_PIPER_VOICE", "/voice.onnx");
  mocks.media.mockResolvedValue({ ready: true, blocked: null, detail: null });
  mocks.run.mockResolvedValue({ stdout: "usage" });
  mocks.access.mockResolvedValue(undefined);
});

describe("narration readiness", () => {
  it.each(["ffmpeg", "ffprobe"])(
    "blocks when %s probe fails",
    async (engine) => {
      mocks.media.mockResolvedValue({
        ready: false,
        blocked: "engine_missing",
        detail: `${engine} unavailable`,
      });
      expect(await ttsStatus()).toMatchObject({
        ready: false,
        blocked: "engine_missing",
        detail: `${engine} unavailable`,
      });
      expect(mocks.run).not.toHaveBeenCalled();
    }
  );

  it("blocks when the configured Piper command fails", async () => {
    mocks.run.mockRejectedValue(new Error("not available"));
    expect(await ttsStatus()).toMatchObject({
      ready: false,
      blocked: "engine_missing",
    });
    expect(mocks.run).toHaveBeenCalledWith(
      "/runtime/python",
      ["-m", "piper", "--help"],
      expect.objectContaining({ timeout: 5000 })
    );
  });

  it("requires both voice files after successful probes", async () => {
    vi.stubEnv("STUDIO_PIPER_VOICE", "");
    expect(await ttsStatus()).toMatchObject({
      ready: false,
      blocked: "voice_not_configured",
    });
    vi.stubEnv("STUDIO_PIPER_VOICE", "/voice.onnx");
    mocks.access
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("missing config"));
    expect(await ttsStatus()).toMatchObject({
      ready: false,
      blocked: "voice_file_missing",
    });
    expect(mocks.access).toHaveBeenCalledWith("/voice.onnx.json");
  });

  it("reports ready only after the media, Piper, and voice checks succeed", async () => {
    expect(await ttsStatus()).toMatchObject({
      ready: true,
      engine: "piper",
      voice: "voice.onnx",
      license: expect.stringContaining("licences unverified"),
    });
    expect(mocks.media).toHaveBeenCalledOnce();
    expect(mocks.run).toHaveBeenCalledOnce();
    expect(mocks.access).toHaveBeenCalledTimes(2);
  });

  it("rechecks Piper instead of indefinitely caching a previous result", async () => {
    expect((await ttsStatus()).ready).toBe(true);
    mocks.run.mockRejectedValueOnce(new Error("removed"));
    expect(await ttsStatus()).toMatchObject({
      ready: false,
      blocked: "engine_missing",
    });
    mocks.run.mockResolvedValueOnce({ stdout: "usage" });
    expect((await ttsStatus()).ready).toBe(true);
  });
});
