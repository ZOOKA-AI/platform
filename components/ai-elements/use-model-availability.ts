"use client";

import { useEffect, useState } from "react";

/**
 * Which model ids this deployment cannot call, from the same endpoint the picker uses.
 *
 * Shared so a second surface cannot drift from the picker: the home task templates hid a
 * dead model from the list but still tried to run it. One fetch, one answer, both places.
 */
export function useModelAvailability() {
  const [unavailable, setUnavailable] = useState<ReadonlySet<string>>(new Set());
  const [ready, setReady] = useState(false);
  const [fallbackId, setFallbackId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/models/availability")
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { unavailable?: unknown; fallback?: unknown } | null) => {
        if (!cancelled && Array.isArray(body?.unavailable)) {
          setReady(true);
          setUnavailable(
            new Set(
              body.unavailable.filter((id): id is string => typeof id === "string")
            )
          );
        }
        if (!cancelled && typeof body?.fallback === "string") {
          setFallbackId(body.fallback);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  return { unavailable, fallbackId, ready };
}
