import "server-only";

import { internalBudgetConnection } from "@/lib/db/internal-budget-client";
import {
  claimInternalExecutionDispatch,
  reserveInternalExecution,
} from "@/lib/saas/internal-execution-budget";
import {
  closeCapturedRealtimeCall,
  realtimeDeadlineSupervisor,
} from "./realtime-deadline-worker";
import { createRealtimeCall } from "./realtime-provider";
import {
  openRealtimeSideband,
  type RealtimeSideband,
} from "./realtime-sideband";

interface BudgetInput {
  operationId: string;
  reservedMicros: number;
  maxDurationMs: number;
}

interface CallSupervisor {
  /** Persist an obligation to reconcile provider creation, even if no call ID arrives. */
  register: (operationId: string, deadlineMs: number) => Promise<void>;
  /** Store the provider ID for the durable worker to hang up by the deadline. */
  attach: (operationId: string, callId: string) => Promise<void>;
}

interface Dependencies {
  connect?: typeof internalBudgetConnection;
  fetcher?: typeof fetch;
  now?: () => number;
  openSideband?: typeof openRealtimeSideband;
}

export async function openInternalRealtimeCall(
  input: BudgetInput & { offer: string; apiKey: string },
  supervisor?: CallSupervisor,
  {
    connect = internalBudgetConnection,
    fetcher = fetch,
    now = Date.now,
    openSideband = openRealtimeSideband,
  }: Dependencies = {}
) {
  let deadlineMs = 0;
  let activeSupervisor: CallSupervisor;
  const tracking: { callId?: string; sideband?: RealtimeSideband } = {};

  try {
    const answer = await createRealtimeCall(
      input.offer,
      input.apiKey,
      {
        async admit() {
          const sql = await connect();
          if (
            (await reserveInternalExecution(sql, {
              ...input,
              service: "live",
            })) !== "reserved"
          ) {
            return false;
          }
          const claim = await claimInternalExecutionDispatch(sql, {
            operationId: input.operationId,
            service: "live",
          });
          if (!claim) {
            return false;
          }
          deadlineMs = claim.deadlineMs;
          activeSupervisor = supervisor ?? realtimeDeadlineSupervisor(sql);
          await activeSupervisor.register(input.operationId, deadlineMs);
          return now() < deadlineMs;
        },
        async recordCall(callId) {
          await activeSupervisor.attach(input.operationId, callId);
          const remainingMs = deadlineMs - now();
          if (remainingMs <= 0) {
            throw new Error("Realtime call deadline passed.");
          }
          tracking.sideband = await openSideband(
            callId,
            input.apiKey,
            remainingMs
          );
          tracking.callId = callId;
          if (!tracking.sideband.isOpen() || now() >= deadlineMs) {
            throw new Error("Realtime sideband unavailable before signaling.");
          }
        },
      },
      (url, options) => {
        // Cleanup hangup needs its own request window, even after the admission deadline.
        const isHangup = String(url).endsWith("/hangup");
        const timeoutMs = isHangup
          ? 5000
          : Math.min(10_000, deadlineMs - now());
        if (timeoutMs <= 0) {
          throw new Error("Realtime call deadline passed.");
        }
        return fetcher(url, {
          ...options,
          signal: AbortSignal.timeout(timeoutMs),
        });
      }
    );
    if (
      !tracking.callId ||
      !tracking.sideband?.isOpen() ||
      now() >= deadlineMs
    ) {
      // The durable deadline remains responsible for closure if signaling is interrupted.
      throw new Error("Realtime sideband unavailable before signaling.");
    }
    const call = {
      callId: tracking.callId,
      operationId: input.operationId,
      sideband: tracking.sideband,
    };
    const close = async () =>
      closeCapturedRealtimeCall(await connect(), call, input.apiKey, fetcher);
    let ending: ReturnType<typeof close> | undefined;
    const handle = {
      answer,
      callId: call.callId,
      close() {
        ending ??= close().catch((error: unknown) => {
          ending = undefined;
          throw error;
        });
        return ending;
      },
    };
    // A call cannot continue unmetered after its provider connection is lost.
    // The durable deadline worker remains the fallback if the hangup fails.
    call.sideband.result
      .then(() => {
        if (!ending) {
          return handle.close();
        }
      })
      .catch(() => {
        console.error("Realtime hangup after metering disconnect failed.");
      });
    return handle;
  } catch (error) {
    tracking.sideband?.close();
    throw error;
  }
}
