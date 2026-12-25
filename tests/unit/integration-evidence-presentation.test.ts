import { describe, expect, it } from "vitest";
import type { ConnectorState } from "../../lib/agent/connector-status";
import {
  integrationEvidence,
  OPERATION_PROOF_MAX_AGE_MS,
  READ_PROOF_MAX_AGE_MS,
} from "../../lib/integrations/evidence-presentation";

const now = Date.parse("2026-12-24T22:00:00Z");
const at = (age = 0) => new Date(now - age).toISOString();
const base = { catalogStatus: "available", stored: "connected", now } as const;
const verified = { state: "VERIFIED", checkedAt: at() } as const;

describe("integrationEvidence display only", () => {
  it("keeps saved separate from any proof", () => {
    expect(integrationEvidence(base)).toEqual({
      support: "AVAILABLE",
      connection: "SAVED",
      read: "UNPROVEN",
      operation: "NO_PROOF",
      checkedAt: null,
      operationAt: null,
    });
  });
  it("keeps experimental support separate from verified reading", () => {
    expect(
      integrationEvidence({ ...base, catalogStatus: "beta", probe: verified })
    ).toMatchObject({
      support: "EXPERIMENTAL",
      read: "VERIFIED",
      operation: "NO_PROOF",
    });
  });
  it("never claims current proof for unsupported catalogue entries", () => {
    expect(
      integrationEvidence({
        ...base,
        catalogStatus: "coming_soon",
        probe: verified,
        executedAt: at(),
      })
    ).toMatchObject({
      support: "UNAVAILABLE",
      read: "NO_READ_PATH",
      operation: "UNAVAILABLE",
    });
  });
  it("requires current verified read AND dated own operation for PROVEN", () => {
    expect(integrationEvidence({ ...base, probe: verified })).toMatchObject({
      read: "VERIFIED",
      operation: "NO_PROOF",
    });
    expect(integrationEvidence({ ...base, executedAt: at() })).toMatchObject({
      read: "UNPROVEN",
      operation: "PREVIOUS_SUCCESS",
    });
    expect(
      integrationEvidence({ ...base, probe: verified, executedAt: at() })
    ).toMatchObject({ read: "VERIFIED", operation: "PROVEN" });
  });
  it("does not promote stale read or stale operation", () => {
    expect(
      integrationEvidence({
        ...base,
        probe: { ...verified, checkedAt: at(READ_PROOF_MAX_AGE_MS + 1) },
        executedAt: at(),
      })
    ).toMatchObject({ read: "STALE", operation: "PREVIOUS_SUCCESS" });
    expect(
      integrationEvidence({
        ...base,
        probe: verified,
        executedAt: at(OPERATION_PROOF_MAX_AGE_MS + 1),
      })
    ).toMatchObject({ read: "VERIFIED", operation: "STALE" });
  });
  it("does not accept missing, invalid or future proof timestamps", () => {
    for (const checkedAt of [undefined, "not-a-date", at(-1)]) {
      expect(
        integrationEvidence({
          ...base,
          probe: { ...verified, checkedAt },
          executedAt: checkedAt,
        })
      ).toMatchObject({
        read: "UNPROVEN",
        operation: "NO_PROOF",
        checkedAt: null,
        operationAt: null,
      });
    }
  });
  it("rejects a green claim when stored data cannot be read", () => {
    expect(
      integrationEvidence({
        ...base,
        stored: "unavailable",
        probe: verified,
        executedAt: at(),
      })
    ).toMatchObject({
      connection: "UNAVAILABLE",
      read: "UNAVAILABLE",
      operation: "UNAVAILABLE",
    });
  });
  it("honors confirmed disconnect/reconnect/invalid stored states over old proof", () => {
    for (const [stored, expected] of [
      ["none", "NOT_CONNECTED"],
      ["needs_reconnect", "RECONNECT_REQUIRED"],
      ["invalid_credentials", "INVALID_CREDENTIAL"],
    ] as const) {
      expect(
        integrationEvidence({
          ...base,
          stored,
          probe: verified,
          executedAt: at(),
        })
      ).toMatchObject({
        connection: expected,
        read: expected,
        operation: "PREVIOUS_SUCCESS",
      });
    }
  });
  it("shows no read path distinctly", () => {
    expect(
      integrationEvidence({
        ...base,
        probe: { state: "PROVIDER_UNAVAILABLE", code: "no_probe" },
      })
    ).toMatchObject({ connection: "SAVED", read: "NO_READ_PATH" });
  });
  it("preserves saved state on transient failures and shows the failure", () => {
    for (const [state, read] of [
      ["PROVIDER_UNAVAILABLE", "UNAVAILABLE"],
      ["TOOL_EXECUTION_FAILED", "FAILED"],
      ["PERMISSION_DENIED", "PERMISSION_DENIED"],
    ] as const) {
      expect(
        integrationEvidence({
          ...base,
          probe: { state, checkedAt: at() },
          executedAt: at(),
        })
      ).toMatchObject({
        connection: "SAVED",
        read,
        operation: "PREVIOUS_SUCCESS",
      });
    }
  });
  it("shows current failed credential distinctly from historical success", () => {
    for (const [state, expected] of [
      ["AUTH_EXPIRED", "RECONNECT_REQUIRED"],
      ["INVALID_CREDENTIAL", "INVALID_CREDENTIAL"],
      ["NOT_CONNECTED", "NOT_CONNECTED"],
    ] as const satisfies ReadonlyArray<readonly [ConnectorState, string]>) {
      expect(
        integrationEvidence({
          ...base,
          probe: { state, checkedAt: at() },
          executedAt: at(),
        })
      ).toMatchObject({
        connection: expected,
        read: expected,
        operation: "PREVIOUS_SUCCESS",
      });
    }
  });
});
