import {
  BufferSource,
  EncodedPacketSink,
  Input,
  type InputFormat,
  MP3,
  MP4,
  WAVE,
} from "mediabunny";

import { StudioError } from "@/lib/studio/errors";

const formats: Record<string, InputFormat> = {
  "audio/mpeg": MP3,
  "audio/mp4": MP4,
  "audio/wav": WAVE,
};

/** Inspect the original bytes on hosts without ffprobe; a filename is not evidence of audio. */
export async function audioDuration(
  bytes: Uint8Array,
  mimeType: string
): Promise<number> {
  const input = new Input({
    source: new BufferSource(bytes),
    formats: [formats[mimeType]],
  });
  let duration: number;
  try {
    const [track] = await input.getAudioTracks();
    if (
      !track ||
      !(await new EncodedPacketSink(track).getFirstPacket())?.data.byteLength
    ) {
      throw new StudioError("unreadable_media");
    }
    duration = await track.computeDuration();
  } catch {
    // Container parser errors may contain arbitrary file metadata; expose only the stable code.
    throw new StudioError("unreadable_media");
  } finally {
    input.dispose();
  }
  const milliseconds = Math.round(duration * 1000);
  if (
    !Number.isSafeInteger(milliseconds) ||
    milliseconds < 1 ||
    milliseconds > 99_999_999
  ) {
    throw new StudioError("unreadable_media");
  }
  return duration;
}
