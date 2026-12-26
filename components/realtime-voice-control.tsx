"use client";

import { Mic, MicOff, Square } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  type VoiceAvailability,
  type VoiceSessionState,
  voiceControlPresentation,
} from "@/lib/chat/status-presentation";
import { connectRealtimeMedia } from "@/lib/live/realtime-media";

const endpoint = "/api/live/realtime";

export function RealtimeVoiceControl({ lang }: { lang: "ar" | "en" }) {
  const active = useRef<AbortController | null>(null);
  const statusId = useId();
  const [availability, setAvailability] =
    useState<VoiceAvailability>("checking");
  const [state, setState] = useState<VoiceSessionState>("idle");

  useEffect(() => {
    const probe = new AbortController();
    if (
      typeof window.RTCPeerConnection !== "function" ||
      typeof navigator.mediaDevices?.getUserMedia !== "function" ||
      typeof window.crypto?.randomUUID !== "function"
    ) {
      setAvailability("unsupported");
    } else {
      setAvailability("checking");
      fetch(endpoint, { cache: "no-store", signal: probe.signal })
        .then(async (response): Promise<VoiceAvailability> => {
          if (!response.ok) {
            return "unverified";
          }
          const body = await response.json();
          if (body?.available === true) {
            return "ready";
          }
          return body?.available === false ? "unavailable" : "unverified";
        })
        .then((result) => {
          if (!probe.signal.aborted) {
            setAvailability(result);
          }
        })
        .catch(() => {
          if (!probe.signal.aborted) {
            setAvailability("unverified");
          }
        });
    }
    return () => {
      probe.abort();
      const controller = active.current;
      active.current = null;
      controller?.abort();
    };
  }, []);

  async function start() {
    if (availability !== "ready" || active.current) {
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    const operationId = crypto.randomUUID();
    let offered = false;
    controller.signal.addEventListener(
      "abort",
      () => {
        if (offered) {
          fetch(endpoint, {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ operationId }),
            keepalive: true,
          }).catch(() => undefined);
        }
      },
      { once: true }
    );
    setState("connecting");
    try {
      // Live WebRTC playback belongs to this call, which clears srcObject on abort.
      const speaker = new Audio();
      speaker.autoplay = true;
      await connectRealtimeMedia({
        speaker,
        signal: controller.signal,
        onConnectivityChange(connected) {
          if (active.current === controller && !controller.signal.aborted) {
            setState(connected ? "active" : "connecting");
          }
        },
        onConnectionEnded() {
          if (active.current !== controller) {
            return;
          }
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
          if (!response.ok) {
            throw new Error("Realtime connection refused.");
          }
          return response.text();
        },
      });
    } catch {
      if (active.current !== controller) {
        return;
      }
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

  const presentation = voiceControlPresentation(availability, state, lang);
  const disabled = !presentation.inSession && !presentation.canStart;

  return (
    <div
      className="flex min-w-0 items-center gap-1"
      data-testid="realtime-voice-control"
      dir={lang === "ar" ? "rtl" : "ltr"}
    >
      <Button
        aria-describedby={statusId}
        aria-label={presentation.action}
        className="size-11 shrink-0 rounded-full p-0"
        disabled={disabled}
        onClick={presentation.inSession ? stop : start}
        size="icon"
        title={presentation.action}
        type="button"
        variant={presentation.inSession ? "destructive" : "ghost"}
      >
        {presentation.inSession ? (
          <Square aria-hidden="true" className="size-4" />
        ) : disabled ? (
          <MicOff aria-hidden="true" className="size-4" />
        ) : (
          <Mic aria-hidden="true" className="size-4" />
        )}
      </Button>
      <span
        aria-live="polite"
        className="text-muted-foreground min-w-0 flex-1 text-xs break-words"
        id={statusId}
        role="status"
      >
        {presentation.status}
      </span>
    </div>
  );
}
