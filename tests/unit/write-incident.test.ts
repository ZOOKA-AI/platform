import { expect, it, vi } from "vitest";

it("alerts once for a burst of wrapped read-only write failures without sending query contents", async () => {
  const alert = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", alert);
  vi.stubEnv("ALERT_WEBHOOK_URL", "https://alerts.example.test");
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  try {
    const { reportReadOnlyWrite } = await import("@/lib/db/write-incident");
    const error = new Error("private query", { cause: { code: "25006" } });
    expect(await reportReadOnlyWrite(new Error("unrelated"), "chat")).toBe(
      false
    );
    expect(await reportReadOnlyWrite(error, "chat")).toBe(true);
    expect(await reportReadOnlyWrite(error, "google_drive")).toBe(true);
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[0][1].body).toContain("25006");
    expect(alert.mock.calls[0][1].body).not.toContain("private query");
  } finally {
    log.mockRestore();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
});
