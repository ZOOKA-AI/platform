import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { submitVideoJob } from "@/lib/media/video-provider";

const fetchMock = vi.fn<typeof fetch>();
const prompt = "  A quiet coastal scene.\nلقطة واسعة.  ".padEnd(1219, "x");
const imageUrl = "https://example.com/source.png";

beforeEach(() => {
  vi.stubEnv("FAL_KEY", "test-key");
  vi.stubEnv("FAL_VIDEO_MODEL", "");
  vi.stubEnv("FAL_VIDEO_I2V_MODEL", "");
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(
    new Response(
      JSON.stringify({
        request_id: "test-request",
        status_url:
          "https://queue.fal.run/minimax/h3-max-turbo/requests/test-request/status",
        response_url:
          "https://queue.fal.run/minimax/h3-max-turbo/requests/test-request",
      }),
      { status: 200, headers: { "content-type": "application/json" } }
    )
  );
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("fal video request contract", () => {
  it.each(["text", "image"] as const)(
    "sends documented H3 %s inputs without changing the prompt",
    async (mode) => {
      const model = `minimax/h3-max-turbo/${mode}-to-video`;
      await submitVideoJob({
        mode,
        prompt,
        seconds: 8,
        imageUrl: mode === "image" ? imageUrl : null,
      });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, request] = fetchMock.mock.calls[0];
      expect(url).toBe(`https://queue.fal.run/${model}`);
      expect(request?.method).toBe("POST");
      expect(JSON.parse(String(request?.body))).toEqual({
        prompt,
        duration: 8,
        resolution: "768P",
        prompt_expansion_mode: "balanced",
        ...(mode === "image" ? { image_url: imageUrl } : {}),
      });
    }
  );

  it.each(["text", "image"] as const)(
    "preserves the payload for a configured custom %s model",
    async (mode) => {
      const model = `custom/video/${mode}`;
      vi.stubEnv(
        mode === "image" ? "FAL_VIDEO_I2V_MODEL" : "FAL_VIDEO_MODEL",
        model
      );
      const result = await submitVideoJob({
        mode,
        prompt,
        seconds: 8,
        imageUrl: mode === "image" ? imageUrl : null,
      });

      expect(result.model).toBe(model);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, request] = fetchMock.mock.calls[0];
      expect(url).toBe(`https://queue.fal.run/${model}`);
      expect(JSON.parse(String(request?.body))).toEqual({
        prompt,
        duration: "8",
        ...(mode === "image" ? { image_url: imageUrl } : {}),
      });
    }
  );

  it("uses an explicit model instead of the configured model", async () => {
    vi.stubEnv("FAL_VIDEO_MODEL", "custom/configured-video");
    const result = await submitVideoJob({
      mode: "text",
      prompt,
      seconds: 5,
      model: "custom/explicit-video",
    });

    expect(result.model).toBe("custom/explicit-video");
    expect(fetchMock.mock.calls[0][0]).toBe(
      "https://queue.fal.run/custom/explicit-video"
    );
  });

  it("rejects image mode without an image before making a provider request", async () => {
    await expect(
      submitVideoJob({ mode: "image", prompt, seconds: 5 })
    ).rejects.toThrow("image-to-video needs an imageUrl");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
