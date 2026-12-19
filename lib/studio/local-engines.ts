import { execFile } from "node:child_process";
import { promisify } from "node:util";

/**
 * Do the local engines exist on this runtime?
 *
 * The studio edits and renders with real binaries, so "configured" and "usable" are different facts.
 * A deployment can carry every setting and still have no `ffmpeg` on disk, and reporting `ready: true`
 * in that case advertises an action that fails on click. Every readiness answer about a local engine
 * therefore comes from running the binary once and reading its exit code, cached briefly so a page
 * render does not fork a process per provider card.
 */

const run = promisify(execFile);

export type LocalEngineId = "ffmpeg" | "ffprobe" | "piper";

export interface LocalEngineState {
  id: LocalEngineId;
  ready: boolean;
  /** Why it is not ready, in the words the panel shows. Null when ready. */
  detail: string | null;
}

export interface LocalEngineOptions {
  /** Injected for tests: the real probe must not fork a process there. */
  runner?: LocalEngineRunner;
  /** Injected for tests: keeps the cache deterministic. */
  now?: number;
  /** Bypass the cache and probe again. */
  fresh?: boolean;
}

export type LocalEngineRunner = (
  command: string,
  args: string[]
) => Promise<unknown>;

const CACHE_TTL_MS = 5 * 60 * 1000;

const cache = new Map<LocalEngineId, { state: LocalEngineState; at: number }>();

const PROBE_ARGS: Record<LocalEngineId, string[]> = {
  ffmpeg: ["-hide_banner", "-version"],
  ffprobe: ["-hide_banner", "-version"],
  piper: ["--help"],
};

const defaultRunner: LocalEngineRunner = async (command, args) =>
  run(command, args, { timeout: 5000, maxBuffer: 1024 * 1024 });

/** One engine, from a real invocation rather than from configuration. */
export async function probeLocalEngine(
  id: LocalEngineId,
  options: LocalEngineOptions = {}
): Promise<LocalEngineState> {
  const now = options.now ?? Date.now();
  if (!options.fresh) {
    const hit = cache.get(id);
    if (hit && now - hit.at < CACHE_TTL_MS) {
      return hit.state;
    }
  }

  const runner = options.runner ?? defaultRunner;
  let state: LocalEngineState;
  try {
    await runner(id, PROBE_ARGS[id]);
    state = { id, ready: true, detail: null };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const missing = /ENOENT|not found/i.test(message);
    state = {
      id,
      ready: false,
      detail: missing
        ? `${id} is not installed on this runtime`
        : `${id} probe failed: ${message.slice(0, 200)}`,
    };
  }

  cache.set(id, { state, at: now });
  return state;
}

export function resetLocalEngineCache(): void {
  cache.clear();
}

/**
 * Editing and rendering need ffmpeg and ffprobe together; narration additionally needs piper, which is
 * checked where narration is offered so a missing voice model does not hide working editing.
 */
export async function localMediaReadiness(
  options: LocalEngineOptions = {}
): Promise<{ ready: boolean; blocked: string | null; detail: string | null }> {
  const [ffmpeg, ffprobe] = await Promise.all([
    probeLocalEngine("ffmpeg", options),
    probeLocalEngine("ffprobe", options),
  ]);
  if (ffmpeg.ready && ffprobe.ready) {
    return { ready: true, blocked: null, detail: null };
  }

  const reasons = [ffmpeg, ffprobe]
    .filter((state) => !state.ready)
    .map((state) => state.detail);
  return {
    ready: false,
    blocked: "engine_missing",
    detail: reasons.filter(Boolean).join("; ") || null,
  };
}
