"use client";
import { Smartphone } from "lucide-react";
import { useEffect, useState } from "react";
import {
  createNativeScreenBridge,
  getNativePort,
  type NativePort,
} from "@/lib/live/native-bridge";

export function DeviceCheck({ lang }: { lang: "ar" | "en" }) {
  const [port, setPort] = useState<NativePort | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const native = getNativePort(
      window as unknown as { ZookaNative?: unknown }
    );
    if (!native?.addEventListener || !native.removeEventListener) {
      return;
    }
    const bridge = createNativeScreenBridge(native, (message) => {
      if (message.type === "hello") {
        setPort(message.deviceCheck === true ? native : null);
      }
    });
    try {
      bridge.hello();
    } catch {
      setPort(null);
    }
    return () => bridge.dispose();
  }, []);
  if (!port) {
    return null;
  }
  return (
    <button
      className="hover:bg-muted inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3 text-xs"
      onClick={() => {
        try {
          port.postMessage(JSON.stringify({ type: "task:device", lang }));
          setFailed(false);
        } catch {
          setFailed(true);
        }
      }}
      type="button"
    >
      <Smartphone size={15} />
      {failed
        ? lang === "ar"
          ? "تعذّر الاتصال بالهاتف"
          : "Phone unavailable"
        : lang === "ar"
          ? "فحص الهاتف محليًا"
          : "Check this phone locally"}
    </button>
  );
}
