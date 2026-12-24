import { beforeEach, describe, expect, it } from "vitest";

import {
  localMediaReadiness,
  probeLocalEngine,
  resetLocalEngineCache,
} from "@/lib/studio/local-engines";

const missing = () => Promise.reject(new Error("spawn ffmpeg ENOENT"));
const present = () => Promise.resolve({ stdout: "version", stderr: "" });

describe("local engine readiness", () => {
  beforeEach(() => {
    resetLocalEngineCache();
  });

  it("reports engine_missing when the binary is absent", async () => {
    const readiness = await localMediaReadiness({ runner: missing });
    expect(readiness.ready).toBe(false);
    expect(readiness.blocked).toBe("engine_missing");
    expect(readiness.detail).toContain("not installed");
  });

  it("reports ready when ffmpeg and ffprobe both answer", async () => {
    const readiness = await localMediaReadiness({ runner: present });
    expect(readiness.ready).toBe(true);
    expect(readiness.blocked).toBeNull();
  });

  it.each(["ffmpeg", "ffprobe"])(
    "blocks when only %s fails its probe",
    async (failed) => {
      const calls: string[] = [];
      const readiness = await localMediaReadiness({
        runner: async (command, args) => {
          calls.push(`${command} ${args.join(" ")}`);
          if (command === failed) {
            throw new Error("probe failed");
          }
        },
      });
      expect(readiness.ready).toBe(false);
      expect(readiness.detail).toContain(failed);
      expect(calls).toEqual(
        expect.arrayContaining([
          "ffmpeg -hide_banner -version",
          "ffprobe -hide_banner -version",
        ])
      );
    }
  );

  it("probes once and reuses the cached answer", async () => {
    let calls = 0;
    const counting = () => {
      calls += 1;
      return Promise.resolve({});
    };
    await probeLocalEngine("ffmpeg", { runner: counting });
    await probeLocalEngine("ffmpeg", { runner: counting });
    expect(calls).toBe(1);
  });

  it("distinguishes a failing binary from a missing one", async () => {
    const state = await probeLocalEngine("piper", {
      runner: () =>
        Promise.reject(new Error("command failed with exit code 2")),
    });
    expect(state.ready).toBe(false);
    expect(state.detail).toContain("probe failed");
  });

  it("names every missing engine in the detail", async () => {
    const readiness = await localMediaReadiness({ runner: missing });
    expect(readiness.detail).toContain("ffmpeg");
    expect(readiness.detail).toContain("ffprobe");
  });
});
