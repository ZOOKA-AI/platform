"use client";

import { useEffect, useRef, useState } from "react";

/** User-supplied WebVTT stays in this tab. A new asset must use a new key. */
export function MediaPreview({
  kind: Player,
  label,
  src,
  className,
  onError,
  playsInline,
}: {
  kind: "audio" | "video";
  label: string;
  src: string;
  className?: string;
  onError?: () => void;
  playsInline?: boolean;
}) {
  const [captions, setCaptions] = useState<File | null>(null);
  const [source, setSource] = useState<string>();
  const [cue, setCue] = useState("");
  const [error, setError] = useState(false);
  const trackRef = useRef<HTMLTrackElement>(null);

  useEffect(() => {
    setCue("");
    setError(false);
    if (!captions) {
      setSource(undefined);
      return;
    }
    const url = URL.createObjectURL(
      captions.slice(0, captions.size, "text/vtt")
    );
    setSource(url);
    return () => URL.revokeObjectURL(url);
  }, [captions]);

  useEffect(() => {
    const track = trackRef.current?.track;
    if (!(source && track)) {
      return;
    }
    // Audio players have no video surface to paint the cues on.
    if (Player === "video") {
      track.mode = "showing";
      return;
    }
    track.mode = "hidden";
    const update = () => {
      setCue(
        Array.from(
          track.activeCues ?? [],
          (item) => (item as VTTCue).getCueAsHTML().textContent
        ).join("\n")
      );
    };
    update();
    track.addEventListener("cuechange", update);
    return () => track.removeEventListener("cuechange", update);
  }, [Player, source]);

  return (
    <>
      <Player
        aria-label={label}
        className={className}
        controls
        onError={onError}
        playsInline={playsInline}
        preload={Player === "audio" ? "metadata" : undefined}
        src={src}
      >
        {source && (
          <track
            default
            key={source}
            kind="captions"
            label={captions?.name}
            onError={(event) => {
              event.stopPropagation();
              setError(true);
            }}
            ref={trackRef}
            src={source}
          />
        )}
      </Player>
      {cue && (
        <p className="whitespace-pre-line" dir="auto">
          {cue}
        </p>
      )}
      <details className="text-xs">
        <summary className="cursor-pointer">نص متزامن محلي (VTT)</summary>
        <input
          accept=".vtt,text/vtt"
          aria-label={`ملف نص متزامن لـ ${label}`}
          className="max-w-full"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            if (file) {
              setCaptions(file);
            }
          }}
          type="file"
        />
        {error && <span role="alert">تعذّرت قراءة ملف النص المتزامن.</span>}
      </details>
    </>
  );
}
