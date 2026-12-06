import { describe, expect, it } from "vitest";
import { hidesPublicHeader } from "@/lib/site-nav";

describe("shared public header", () => {
  it.each([
    "/",
    "/support",
    "/social",
    "/developer",
    "/tv",
    "/explore",
    "/platform-readiness",
  ])("does not duplicate the page's own header on %s", (path) =>
    expect(hidesPublicHeader(path)).toBe(true)
  );

  it.each(["/privacy", "/terms", "/refund", "/contact", "/workspace-tools"])(
    "keeps the public header on %s",
    (path) => expect(hidesPublicHeader(path)).toBe(false)
  );

  it("leaves workspace descendants to the signed-in shell", () => {
    expect(hidesPublicHeader("/workspace/settings")).toBe(true);
  });
});
