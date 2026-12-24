import {
  AUDIO_PROXY_LIMIT,
  studioAudioType,
} from "@/lib/studio/audio-upload-type";

export async function uploadStudioFile(file: File): Promise<Response> {
  if (file.size > AUDIO_PROXY_LIMIT && studioAudioType(file.type, file.name)) {
    const grant = await fetch("/api/studio/assets", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: file.name,
        mimeType: file.type,
        bytes: file.size,
      }),
    });
    if (!grant.ok) {
      return grant;
    }
    const {
      id,
      pathname,
      clientToken,
      mimeType,
    }: { id: string; pathname: string; clientToken: string; mimeType: string } =
      await grant.json();
    const { put } = await import("@vercel/blob/client");
    await put(pathname, file, {
      access: "private",
      contentType: mimeType,
      token: clientToken,
    });
    return fetch(`/api/studio/assets/${id}`, { method: "POST" });
  }
  const form = new FormData();
  form.set("file", file);
  return fetch("/api/studio/assets", { method: "POST", body: form });
}
