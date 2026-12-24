import { put } from "@vercel/blob/client";
import { afterEach, expect, test, vi } from "vitest";

import { uploadStudioFile } from "@/lib/studio/upload-file";
import { studioTestWav } from "../support/studio-audio";

vi.mock("@vercel/blob/client", () => ({ put: vi.fn() }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

test("small audio uses the existing multipart endpoint", async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({}));
  vi.stubGlobal("fetch", fetcher);
  const file = new File([new Uint8Array(studioTestWav())], "track.wav", {
    type: "audio/x-wav",
  });
  await uploadStudioFile(file);
  const [url, init] = fetcher.mock.calls[0];
  expect(url).toBe("/api/studio/assets");
  const body = init?.body;
  expect(body).toBeInstanceOf(FormData);
  expect(body instanceof FormData && body.get("file")).toBe(file);
  expect(put).not.toHaveBeenCalled();
});

test("large audio sends only metadata to the app and finalises only after private upload", async () => {
  const file = new File(
    [new Uint8Array(studioTestWav(5 * 1024 * 1024))],
    "large.WAV"
  );
  const grant = {
    id: crypto.randomUUID(),
    pathname: "test/studio-media/track.wav",
    clientToken: crypto.randomUUID(),
    mimeType: "audio/wav",
  };
  const final = Response.json({ asset: { id: grant.id, status: "ready" } });
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(grant))
    .mockResolvedValueOnce(final);
  vi.stubGlobal("fetch", fetcher);
  expect(await uploadStudioFile(file)).toBe(final);
  expect(fetcher.mock.calls[0]).toEqual([
    "/api/studio/assets",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: file.name, mimeType: "", bytes: file.size }),
    },
  ]);
  expect(put).toHaveBeenCalledWith(grant.pathname, file, {
    access: "private",
    contentType: grant.mimeType,
    token: grant.clientToken,
  });
  expect(fetcher.mock.calls[1]).toEqual([
    `/api/studio/assets/${grant.id}`,
    { method: "POST" },
  ]);

  fetcher.mockClear().mockResolvedValueOnce(Response.json(grant));
  vi.mocked(put).mockRejectedValueOnce(new Error("connection lost"));
  await expect(uploadStudioFile(file)).rejects.toThrow("connection lost");
  expect(fetcher).toHaveBeenCalledTimes(1);
});
