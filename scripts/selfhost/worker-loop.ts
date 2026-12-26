/**
 * The worker process.
 *
 * Runs outside Next on purpose: background execution must not depend on an inbound
 * request, and a web container that is idle or scaled to zero must not stop work.
 *
 * Ownership of a task comes from the database, never from memory, because this process is
 * expected to run as several copies at once.
 */

import postgres from "postgres";
import { workerConfig } from "../../lib/platform/config";
import { selfhostDatabaseConnection } from "./database-connection";
import { candidateReader, executeWorkerTask } from "./execute-worker-task";

const config = workerConfig();
const log = (event: string, detail: Record<string, unknown> = {}) =>
  console.log(
    JSON.stringify({
      at: new Date().toISOString(),
      service: "worker",
      worker: config.worker.id,
      event,
      ...detail,
    })
  );

const { url, tls } = selfhostDatabaseConnection();
const sql = postgres(url, {
  ...tls,
  max: config.worker.concurrency + 1,
  onnotice: () => undefined,
});

let stopping = false;
const inFlight = new Set<Promise<void>>();

function installSignalHandlers() {
  const stop = (signal: string) => {
    if (stopping) {
      return;
    }
    stopping = true;
    log("shutdown_requested", { signal, inFlight: inFlight.size });
    const deadline = setTimeout(() => {
      log("shutdown_forced", { inFlight: inFlight.size });
      process.exit(1);
    }, config.worker.shutdownGraceMs);
    deadline.unref();
    Promise.allSettled([...inFlight]).then(async () => {
      await sql.end({ timeout: 5 }).catch(() => undefined);
      log("shutdown_complete");
      process.exit(0);
    });
  };
  process.on("SIGTERM", () => stop("SIGTERM"));
  process.on("SIGINT", () => stop("SIGINT"));
}

const candidates = candidateReader(sql, config.worker.tool);

const IDLE_BEAT_MS = 60_000;
let lastBeatAt = 0;

/**
 * While idle the worker writes no execution rows, so nothing would show that it is alive and the
 * chat would refuse to queue work for it. Once a minute it marks the identities it can run tasks as
 * seen, using the same eligibility rule as `execute` below. A failure here never stops the loop.
 */
async function idleBeat() {
  const now = Date.now();
  if (now - lastBeatAt < IDLE_BEAT_MS) {
    return;
  }
  lastBeatAt = now;
  try {
    await sql`
      update "AgentIdentity" a
         set "lastSeenAt" = now()
       where a.status = 'active'
         and a.scopes::jsonb ?& array['task:claim', 'task:report']
         and (a."allowedTools" is null or (
           jsonb_typeof(a."allowedTools"::jsonb) = 'array'
           and a."allowedTools"::jsonb ? ${config.worker.tool}
         ))`;
  } catch {
    log("idle_beat_failed", { error: "worker_operation_failed" });
  }
}

async function main() {
  installSignalHandlers();
  log("worker_started", {
    concurrency: config.worker.concurrency,
    pollMs: config.worker.pollIntervalMs,
  });

  while (!stopping) {
    const started = Date.now();
    try {
      await idleBeat();
      const slots = config.worker.concurrency - inFlight.size;
      if (slots > 0) {
        const batch = await candidates(slots);
        for (const task of batch) {
          if (stopping) {
            break;
          }
          const promise = executeWorkerTask(task, sql, config.worker.tool, log)
            .catch(() => {
              log("task_dispatch_failed", {
                taskId: task.id,
                error: "worker_operation_failed",
              });
            })
            .finally(() => inFlight.delete(promise));
          inFlight.add(promise);
        }
      }
    } catch {
      // A database blip must not end the process: the next poll retries, and the
      // scheduler repairs any lease this worker fails to finish.
      log("poll_failed", { error: "worker_operation_failed" });
    }

    const elapsed = Date.now() - started;
    await new Promise((resolve) =>
      setTimeout(resolve, Math.max(250, config.worker.pollIntervalMs - elapsed))
    );
  }
}

main();
