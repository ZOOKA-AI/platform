"use client";

import { useEffect, useMemo, useState } from "react";

interface AvailabilityResponse {
  unavailable?: unknown;
  coolingDown?: unknown;
  accessDenied?: unknown;
  fallback?: unknown;
  needsCredit?: unknown;
  unitsByPlan?: unknown;
}

function ids(value: unknown): ReadonlySet<string> {
  return new Set(
    Array.isArray(value)
      ? value.filter((id): id is string => typeof id === "string")
      : []
  );
}

function parseUnits(
  value: unknown
): Readonly<Record<string, Readonly<Record<string, number>>>> {
  if (!value || typeof value !== "object") {
    return {};
  }
  return Object.fromEntries(
    Object.entries(value).map(([plan, units]) => [
      plan,
      Object.fromEntries(
        Object.entries(
          units && typeof units === "object"
            ? (units as Record<string, unknown>)
            : {}
        ).filter(
          (entry): entry is [string, number] =>
            Number.isSafeInteger(entry[1]) && (entry[1] as number) > 0
        )
      ),
    ])
  );
}

/** Share one availability snapshot between the picker and task templates. */
export function useModelAvailability() {
  const [config, setConfig] = useState<AvailabilityResponse | null>(null);
  const [health, setHealth] = useState<AvailabilityResponse | null>(null);
  const [revision, setRevision] = useState({ healthOnly: false });
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch(
      revision.healthOnly
        ? "/api/models/availability?health=1"
        : "/api/models/availability"
    )
      .then((response) => (response.ok ? response.json() : null))
      .then((body: AvailabilityResponse | null) => {
        if (cancelled) {
          return;
        }
        if (!revision.healthOnly) {
          if (!Array.isArray(body?.unavailable)) {
            setFailed(true);
            return;
          }
          setConfig(body);
        }
        if (
          Array.isArray(body?.coolingDown) &&
          Array.isArray(body.accessDenied)
        ) {
          setHealth(body);
        }
      })
      .catch(() => {
        if (!cancelled && !revision.healthOnly) {
          setFailed(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [revision]);

  return useMemo(() => {
    const ready = config !== null;
    function refreshHealth() {
      if (ready || failed) {
        setFailed(false);
        setRevision({ healthOnly: ready });
      }
    }
    const coolingDown = ids(health?.coolingDown);
    const accessDenied = ids(health?.accessDenied);
    return {
      unavailable: new Set([
        ...ids(config?.unavailable),
        ...coolingDown,
        ...accessDenied,
      ]),
      fallbackId: typeof config?.fallback === "string" ? config.fallback : null,
      ready,
      failed,
      needsCredit: ids(config?.needsCredit),
      unitsByPlan: parseUnits(config?.unitsByPlan),
      coolingDown,
      accessDenied,
      refreshHealth,
    };
  }, [config, health, failed]);
}
