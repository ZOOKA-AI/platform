import type { Attachment } from "@/lib/types";

/** A message written while a reply was still streaming. */
export interface QueuedMessage {
  id: string;
  text: string;
  attachments: Attachment[];
}

/**
 * Which queued message goes out now, if any. One message leaves at a time, only once the chat
 * is idle, and none while the user has held the queue by stopping a reply. A failed reply also
 * holds it (status "error"), so a retry comes first.
 */
export function takeNextQueued(
  status: "submitted" | "streaming" | "ready" | "error",
  queued: QueuedMessage[],
  paused: boolean
): { next: QueuedMessage; rest: QueuedMessage[] } | null {
  if (status !== "ready" || paused || queued.length === 0) {
    return null;
  }
  const [next, ...rest] = queued;
  return { next, rest };
}

/** The parts sent for a queued message: its images first, then its text. */
export function queuedMessageParts(message: QueuedMessage) {
  return [
    ...message.attachments.map((attachment) => ({
      type: "file" as const,
      url: attachment.url,
      name: attachment.name,
      mediaType: attachment.contentType,
    })),
    ...(message.text ? [{ type: "text" as const, text: message.text }] : []),
  ];
}
