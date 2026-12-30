import { Writable } from "node:stream";
import { renderToPipeableStream } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import AdminOverviewPage from "@/app/(chat)/admin/page";
import {
  type CommandCenter,
  getCommandCenter,
} from "@/lib/admin/command-center";
import { getCommandOverview } from "@/lib/admin/overview";
import { adminPageContext } from "@/lib/admin/page-guard";

vi.mock("@/lib/admin/overview", () => ({ getCommandOverview: vi.fn() }));
vi.mock("@/lib/admin/command-center", () => ({ getCommandCenter: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/admin/page-guard", () => ({
  adminPageContext: vi.fn(),
  AdminDenied: () => "Access denied",
}));

const admin = {
  lang: "en",
  organizationId: "workspace-1",
  platformRole: "admin",
  role: "member",
  userId: "user-1",
} as const;

function overview(label: string) {
  return {
    metrics: [
      {
        key: label,
        labelEn: label,
        labelAr: label,
        state: "ok" as const,
        value: 5,
        source: "test",
      },
    ],
    tables: [],
  };
}

function center(label: string): CommandCenter {
  return {
    generatedAt: "2026-12-02T15:00:00.000Z",
    role: "admin",
    kpis: [
      {
        key: label,
        labelAr: label,
        labelEn: label,
        value: 5,
        previous: 4,
        deltaPct: 25,
        state: "ok",
        source: "test",
        reason: null,
        series: [],
      },
    ],
    services: [],
    users: {
      total: 5,
      real: 3,
      guests: 1,
      internal: 1,
      newReal7d: 1,
      active7d: 2,
      plans: [],
      reason: null,
    },
    approvals: { pending: 0, items: [], reason: null },
    audit: { items: [], reason: null },
    revenue: { state: "unavailable", reason: "no source" },
    cost: { state: "unavailable", reason: "no source" },
  };
}

async function streamOverview() {
  const page = await AdminOverviewPage();
  let html = "";
  const output = new Writable({
    write(chunk, _encoding, callback) {
      html += chunk.toString();
      callback();
    },
  });
  const finished = new Promise<string>((resolve, reject) => {
    output.on("finish", () => resolve(html));
    output.on("error", reject);
  });
  const stream = renderToPipeableStream(page, {
    onShellReady: () => stream.pipe(output),
    onShellError: (error) => output.destroy(error as Error),
  });
  return { finished, html: () => html, abort: stream.abort };
}

describe("admin overview rendering", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.resetAllMocks();
  });

  it("streams workspace data before a stuck platform aggregate times out", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    vi.mocked(adminPageContext).mockResolvedValue(admin);
    vi.mocked(getCommandCenter).mockReturnValue(new Promise(() => undefined));
    vi.mocked(getCommandOverview).mockResolvedValue(
      overview("Workspace members")
    );

    const stream = await streamOverview();
    try {
      await vi.waitFor(() =>
        expect(stream.html()).toContain("Workspace members")
      );
      expect(stream.html()).toContain("Loading");
      expect(stream.html()).not.toContain("unavailable right now");
      await vi.advanceTimersByTimeAsync(10_000);
      expect(await stream.finished).toContain("unavailable right now");
      expect(stream.html()).toContain('href="/admin"');
      expect(getCommandOverview).toHaveBeenCalledWith(
        admin.organizationId,
        admin.userId
      );
    } finally {
      stream.abort();
    }
  });

  it("renders platform data and a retry state when the workspace aggregate rejects", async () => {
    vi.mocked(adminPageContext).mockResolvedValue(admin);
    vi.mocked(getCommandCenter).mockResolvedValue(center("Total users"));
    vi.mocked(getCommandOverview).mockRejectedValue(
      new Error("internal database error")
    );

    const { finished } = await streamOverview();
    const html = await finished;
    expect(html).toContain("Total users");
    expect(html).toContain("unavailable right now");
    expect(html).not.toContain("internal database error");
    expect(getCommandCenter).toHaveBeenCalledWith(admin.platformRole, admin);
  });

  it("does not start either aggregate when access is denied", async () => {
    vi.mocked(adminPageContext).mockResolvedValue(null);

    const { finished } = await streamOverview();
    expect(await finished).toContain("Access denied");
    expect(getCommandCenter).not.toHaveBeenCalled();
    expect(getCommandOverview).not.toHaveBeenCalled();
  });
});
