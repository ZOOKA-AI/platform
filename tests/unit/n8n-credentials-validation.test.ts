import { expect, test, vi } from "vitest";
import { validateN8nCredentials } from "@/lib/integrations/n8n/server";
import { guardedFetch } from "@/lib/studio/outbound-guard";

vi.mock("@/lib/studio/outbound-guard", () => ({ guardedFetch: vi.fn() }));

test.each(["{}", "null", '{"data":{}}', "<html>Login</html>"])(
  "rejects an invalid workflow response before credential replacement: %s",
  async (body) => {
    vi.mocked(guardedFetch).mockResolvedValueOnce(new Response(body));
    expect(
      await validateN8nCredentials("https://example.test", "fixture")
    ).toEqual({
      ok: false,
      error: "bad_response",
    });
  }
);

test.each([[], [{ id: "workflow-1" }]].map((data) => ({ data })))(
  "accepts a workflow list including an empty instance",
  async ({ data }) => {
    vi.mocked(guardedFetch).mockResolvedValueOnce(Response.json({ data }));
    expect(
      await validateN8nCredentials("https://example.test", "fixture")
    ).toEqual({
      ok: true,
      workflowCount: data.length,
    });
  }
);
