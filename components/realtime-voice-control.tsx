"use client";

import { Mic, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { connectRealtimeMedia } from "@/lib/live/realtime-media";

const endpoint = "/api/live/realtime";

export function RealtimeVoiceControl({ lang }: { lang: "ar" | "en" }) {
  const arabic = lang === "ar";
  const speaker = useRef<HTMLAudioElement>(null);
  const active = useRef<AbortController | null>(null);
  const [available, setAvailable] = useState(false);
  const [state, setState] = useState<"idle" | "connecting" | "active" | "error">("idle");

  useEffect(() => {
    const probe = new AbortController();
    if (typeof window.RTCPeerConnection === "function" && typeof navigator.mediaDevices?.getUserMedia === "function") {
      fetch(endpoint, { cache: "no-store", signal: probe.signal })
        .then(async (response) => response.ok && (await response.json()).available === true)
        .then((ready) => {
          if (!probe.signal.aborted) setAvailable(ready);
        })
        .catch(() => {});
    }
    return () => {
      probe.abort();
      active.current?.abort();
    };
  }, []);

  async function start() {
    if (!speaker.current || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    const operationId = crypto.randomUUID();
    let offered = false;
    controller.signal.addEventListener("abort", () => {
      if (offered) {
        void fetch(endpoint, {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ operationId }),
          keepalive: true,
        }).catch(() => {});
      }
    }, { once: true });
    setState("connecting");
    try {
      await connectRealtimeMedia({
        speaker: speaker.current,
        signal: controller.signal,
        onConnectionEnded() {
          if (active.current !== controller) return;
          active.current = null;
          controller.abort();
          setState("error");
        },
        async exchangeOffer(offer, signal) {
          offered = true;
          const response = await fetch(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ operationId, offer }),
            signal,
          });
          if (!response.ok) throw new Error("Realtime connection refused.");
          return response.text();
        },
      });
      if (!controller.signal.aborted) setState("active");
    } catch {
      if (active.current !== controller) return;
      active.current = null;
      controller.abort();
      setState("error");
    }
  }

  function stop() {
    const controller = active.current;
    active.current = null;
    controller?.abort();
    setState("idle");
  }

  if (!available) return null;

  const inCall = state === "active" || state === "connecting";
  const label = inCall
    ? arabic ? "إنهاء المكالمة" : "End call"
    : arabic ? "تحدث مباشرة مع زوكا" : "Talk live with ZOOKA";

  return (
    <>
      <audio autoPlay ref={speaker} />
      <Button aria-label={label} title={label} onClick={inCall ? stop : start} size="icon" type="button" variant="ghost">
        {inCall ? <Square className="size-4" /> : <Mic className="size-4" />}
      </Button>
      {state === "error" && (
        <span className="sr-only" role="alert">
          {arabic ? "تعذر بدء المكالمة المباشرة" : "Unable to start the live call"}
        </span>
      )}
    </>
  );
}
