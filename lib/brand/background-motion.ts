/** Separate browser-local setting; the existing background scene key stays untouched. */
export const BACKGROUND_STILL_ONLY_KEY = "zooka-bg-still-only";
export const BACKGROUND_STILL_ONLY_EVENT = "zooka-bg-still-only-change";

export function parseStillOnlyPreference(value: string | null): boolean {
  return value === "1";
}

export function readStillOnlyPreference(read: () => string | null): boolean {
  try {
    return parseStillOnlyPreference(read());
  } catch {
    return false;
  }
}

type ChangeListener = () => void;

interface ChangeSource {
  addEventListener?: (type: "change", listener: ChangeListener) => void;
  removeEventListener?: (type: "change", listener: ChangeListener) => void;
}

export type BackgroundMotionSource = ChangeSource & {
  matches: boolean;
  addListener?: (listener: ChangeListener) => void;
  removeListener?: (listener: ChangeListener) => void;
};

export type BackgroundConnection = ChangeSource & {
  saveData?: boolean;
  effectiveType?: string;
  /** Use only if the browser explicitly supplies this property. */
  metered?: boolean;
};

export function canPlayBackgroundMotion({
  stillOnly,
  reducedMotion,
  connection,
}: {
  stillOnly: boolean;
  reducedMotion: boolean;
  connection?: BackgroundConnection;
}): boolean {
  return (
    !stillOnly &&
    !reducedMotion &&
    connection?.saveData !== true &&
    connection?.metered !== true &&
    !["slow-2g", "2g", "3g"].includes(connection?.effectiveType ?? "")
  );
}

/** Reads live flags when supported; absence of the network API preserves the existing default. */
export function watchBackgroundMotion({
  motion,
  connection,
  stillOnly,
  onDecision,
}: {
  motion?: BackgroundMotionSource;
  connection?: BackgroundConnection;
  stillOnly: () => boolean;
  onDecision: (allowed: boolean) => void;
}): { refresh: () => void; stop: () => void } {
  let active = true;
  const refresh = () => {
    if (active) {
      onDecision(
        canPlayBackgroundMotion({
          stillOnly: stillOnly(),
          // Without a readable system motion preference, default to a still.
          reducedMotion: motion?.matches !== false,
          connection,
        })
      );
    }
  };

  const cleanup: Array<() => void> = [];
  if (motion?.addEventListener && motion.removeEventListener) {
    motion.addEventListener("change", refresh);
    cleanup.push(() => motion.removeEventListener?.("change", refresh));
  } else if (motion?.addListener && motion.removeListener) {
    motion.addListener(refresh);
    cleanup.push(() => motion.removeListener?.(refresh));
  }
  if (connection?.addEventListener && connection.removeEventListener) {
    connection.addEventListener("change", refresh);
    cleanup.push(() => connection.removeEventListener?.("change", refresh));
  }

  refresh();
  return {
    refresh,
    stop() {
      active = false;
      for (const remove of cleanup) {
        remove();
      }
    },
  };
}
