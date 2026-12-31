import jsQR from "jsqr";
import QRCode from "qrcode";
import { describe, expect, test, vi } from "vitest";
import { boundedQrDimensions, stopQrCapture } from "@/lib/qr/capture";
import {
  PUBLIC_QR_LINKS,
  parseWorkspaceQr,
  QR_ORIGIN,
  resolveWorkspaceQrId,
  workspaceQrLink,
} from "@/lib/qr/workspace-links";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

function roundTrip(value: string) {
  const { modules } = QRCode.create(value, { errorCorrectionLevel: "M" });
  const border = 4;
  const scale = 5;
  const width = (modules.size + 2 * border) * scale;
  const pixels = new Uint8ClampedArray(width * width * 4).fill(255);
  for (let y = 0; y < modules.size; y += 1) {
    for (let x = 0; x < modules.size; x += 1) {
      if (!modules.get(y, x)) {
        continue;
      }
      for (let j = 0; j < scale; j += 1) {
        for (let i = 0; i < scale; i += 1) {
          const index =
            ((y + border) * scale + j) * width + (x + border) * scale + i;
          pixels[index * 4] = 0;
          pixels[index * 4 + 1] = 0;
          pixels[index * 4 + 2] = 0;
        }
      }
    }
  }
  return jsQR(pixels, width, width)?.data;
}

describe("workspace QR codes: navigation only", () => {
  test("opens only the exact agent or project route, no secret or workspace in the payload", () => {
    for (const kind of ["agent", "project"] as const) {
      const href = workspaceQrLink(kind, A);
      expect(href).not.toBeNull();
      const result = parseWorkspaceQr(href ?? "");
      expect(result?.kind).toBe(kind);
      expect(result?.external).toBe(false);
      expect(result?.href).toBe(`/workspace/${kind}s#${kind}-${A}`);
      expect(roundTrip(href ?? "")).toBe(href);
    }
    expect(workspaceQrLink("agent", "invalid")).toBeNull();
  });

  test("the active workspace must contain the entity: foreign QR fails closed", () => {
    expect(resolveWorkspaceQrId(`#agent-${A}`, "agent", [{ id: A }])).toBe(A);
    expect(
      resolveWorkspaceQrId(`#agent-${A}`, "agent", [{ id: B }])
    ).toBeNull();
    expect(
      resolveWorkspaceQrId(`#project-${B}`, "project", [{ id: A }])
    ).toBeNull();
    expect(
      resolveWorkspaceQrId(`#agent-${A}`, "project", [{ id: A }])
    ).toBeNull();
  });

  test("all five public brand links round-trip as navigation", () => {
    for (const entry of PUBLIC_QR_LINKS) {
      const href = QR_ORIGIN + entry.path;
      expect(parseWorkspaceQr(href)?.kind).toBe("public");
      expect(parseWorkspaceQr(href)?.href).toBe(entry.path);
      expect(roundTrip(href)).toBe(href);
    }
  });

  test("supported public external bot links round-trip without authorization", () => {
    const targets = [
      { kind: "telegram", href: "https://t.me/ExampleBot" },
      {
        kind: "discord",
        href: "https://discord.com/application-directory/111111111111111111",
      },
      { kind: "whatsapp", href: "https://wa.me/971500000000" },
    ];
    for (const target of targets) {
      expect(parseWorkspaceQr(target.href)).toEqual({
        ...target,
        display: target.href,
        external: true,
      });
      expect(roundTrip(target.href)).toBe(target.href);
    }
  });

  test("rejects untrusted schemes, credentials, query, invite and arbitrary targets", () => {
    for (const value of [
      "javascript:alert(1)",
      "data:text/html,test",
      "http://zooka-ai.com/social",
      "https://zooka-ai.com.evil.example/social",
      "https://example.com/social",
      "https://name:password@zooka-ai.com/social",
      "https://zooka-ai.com:443/social",
      "https://zooka-ai.com/social?token=redacted",
      "https://zooka-ai.com/social?",
      "https://zooka-ai.com/../social",
      "https://zooka-ai.com/%73ocial",
      `https://zooka-ai.com/workspace/agents#agent-${A}?secret=redacted`,
      "https://t.me/ExampleBot?start=redacted",
      "https://t.me/+invite",
      "https://discord.com/oauth2/authorize?client_id=123&permissions=8",
      "https://wa.me/971500000000?text=hello",
      "https://wa.me/abc",
      "https://zooka-ai.com/admin",
      "https://zooka-ai.com/api/agents/tasks",
      `https://zooka-ai.com/workspace/agents?agent=${A}`,
      "https://zooka-ai.com/so\ncial",
    ]) {
      expect(parseWorkspaceQr(value)).toBeNull();
    }
  });
});

describe("QR capture", () => {
  test("stops every track and never requests a microphone", () => {
    const a = { stop: vi.fn() };
    const b = { stop: vi.fn() };
    stopQrCapture({ getTracks: () => [a, b] } as unknown as MediaStream);
    expect(a.stop).toHaveBeenCalledOnce();
    expect(b.stop).toHaveBeenCalledOnce();
    expect(() => stopQrCapture(null)).not.toThrow();
  });

  test("bounds pixels and keeps aspect ratio", () => {
    expect(boundedQrDimensions(1920, 1080)).toEqual({
      width: 960,
      height: 540,
    });
    expect(boundedQrDimensions(480, 640)).toEqual({ width: 480, height: 640 });
    expect(boundedQrDimensions(0, 1080)).toBeNull();
    expect(boundedQrDimensions(Number.NaN, 10)).toBeNull();
  });
});
