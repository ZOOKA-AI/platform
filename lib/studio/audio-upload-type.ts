export const AUDIO_PROXY_LIMIT = 4 * 1024 * 1024;
export const AUDIO_ACCEPT = ".mp3,.wav,.m4a,audio/mpeg,audio/wav,audio/mp4";

const audioTypes = new Map([
  ["audio/mpeg", "audio/mpeg"],
  ["audio/mp3", "audio/mpeg"],
  ["audio/x-mpeg", "audio/mpeg"],
  ["audio/wav", "audio/wav"],
  ["audio/x-wav", "audio/wav"],
  ["audio/wave", "audio/wav"],
  ["audio/vnd.wave", "audio/wav"],
  ["audio/mp4", "audio/mp4"],
  ["audio/x-m4a", "audio/mp4"],
  ["audio/m4a", "audio/mp4"],
]);

export function studioAudioType(type: string, name = "") {
  const declared = type.toLowerCase().split(";")[0].trim();
  if (declared && declared !== "application/octet-stream") {
    return audioTypes.get(declared);
  }
  switch (name.toLowerCase().match(/\.(mp3|wav|m4a)$/)?.[1]) {
    case "mp3":
      return "audio/mpeg";
    case "wav":
      return "audio/wav";
    case "m4a":
      return "audio/mp4";
    default:
      return undefined;
  }
}
