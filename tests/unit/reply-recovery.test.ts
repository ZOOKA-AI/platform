import { describe, expect, it, vi } from "vitest";
import { placeRecoveredReply, pollSavedReply } from "@/lib/chat/reply-recovery";

const saved = (createdAt: string) => ({
  id: "a2",
  role: "assistant",
  parts: [{ type: "text", text: "done" }],
  metadata: { createdAt },
});
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

describe("an interrupted reply is recovered from the server, not re-requested", () => {
  it("polls until the saved reply appears and ignores an older one", async () => {
    const now = Date.parse("2026-12-12T10:00:00Z");
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(json({ message: null }))
      .mockResolvedValueOnce(json({ message: saved("2026-12-12T09:00:00Z") }))
      .mockResolvedValueOnce(json({ message: saved("2026-12-12T10:01:00Z") }));
    const found = await pollSavedReply({
      chatId: "c1",
      notBefore: now,
      signal: new AbortController().signal,
      fetchImpl: fetchImpl as never,
      sleep: async () => undefined,
      delays: [1, 1, 1, 1],
    });
    expect(found?.id).toBe("a2");
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(String(fetchImpl.mock.calls[0][0])).toBe(
      "/api/chat/c1/stream?recover=1"
    );
  });

  it("stops on a refusal and gives up after its bounded attempts", async () => {
    const refused = vi.fn().mockResolvedValue(json({}, 403));
    expect(
      await pollSavedReply({
        chatId: "c1",
        notBefore: 0,
        signal: new AbortController().signal,
        fetchImpl: refused as never,
        sleep: async () => undefined,
        delays: [1, 1],
      })
    ).toBeNull();
    expect(refused).toHaveBeenCalledTimes(1);
    const empty = vi.fn().mockResolvedValue(json({ message: null }));
    expect(
      await pollSavedReply({
        chatId: "c1",
        notBefore: 0,
        signal: new AbortController().signal,
        fetchImpl: empty as never,
        sleep: async () => undefined,
        delays: [1, 1, 1],
      })
    ).toBeNull();
    expect(empty).toHaveBeenCalledTimes(3);
  });

  it("replaces the partial reply after the last user message", () => {
    const current = [
      { id: "u1", role: "user" },
      { id: "a1", role: "assistant" },
      { id: "u2", role: "user" },
      { id: "partial", role: "assistant" },
    ];
    expect(
      placeRecoveredReply(current, { id: "a2", role: "assistant" }).map(
        (m) => m.id
      )
    ).toEqual(["u1", "a1", "u2", "a2"]);
  });
});
